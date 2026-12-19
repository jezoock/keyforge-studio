use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;

pub const KEYRING_SERVICE_NAME: &str = "keyforge-studio";
pub const MAX_SECRET_KEY_LEN: usize = 128;
pub const MAX_REQUEST_BODY_BYTES: usize = 256 * 1024;
pub const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
pub const REQUEST_TIMEOUT_SECS: u64 = 12;

pub const ALLOWED_PRICING_HOSTS: &[&str] = &[
    "wmsc.lcsc.com",
    "www.lcsc.com",
    "api.mouser.com",
    "api.digikey.com",
    "api.tme.eu",
    "api.nexar.com",
    "identity.nexar.com",
    "splitkb.com",
    "keygem.com",
    "keycapsss.com",
    "42keebs.eu",
    "oblotzky.industries",
    "shop.pimoroni.com",
    "thepihut.com",
    "www.kubii.com",
    "www.gotronic.fr",
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingHttpRequest {
    pub url: String,
    #[serde(default = "default_method")]
    pub method: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
}

fn default_method() -> String {
    "GET".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingHttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
}

pub fn validate_pricing_url(raw_url: &str) -> Result<Url, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("Pricing URL must not be empty.".to_string());
    }

    let parsed = Url::parse(trimmed).map_err(|err| format!("Invalid pricing URL: {err}"))?;

    if parsed.scheme() != "https" {
        return Err(format!(
            "Disallowed URL scheme \"{}\": only https:// is permitted.",
            parsed.scheme()
        ));
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Pricing URLs must not contain embedded credentials.".to_string());
    }

    if let Some(port) = parsed.port() {
        if port != 443 {
            return Err(format!(
                "Disallowed port {port}: only standard HTTPS port 443 is permitted."
            ));
        }
    }

    let host_str = match parsed.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return Err("Pricing URL is missing a hostname.".to_string()),
    };

    if host_str == "localhost" || host_str.ends_with(".localhost") {
        return Err("Localhost URLs are not permitted.".to_string());
    }

    // Reject raw IPv4 and IPv6 literals outright to prevent SSRF to loopback/private/metadata ranges.
    let unbracketed = host_str
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(&host_str);
    if unbracketed.parse::<std::net::IpAddr>().is_ok() {
        return Err(format!(
            "IP literal host \"{host_str}\" is not permitted."
        ));
    }

    if !ALLOWED_PRICING_HOSTS.contains(&host_str.as_str()) {
        return Err(format!(
            "Host \"{host_str}\" is not in the pricing supplier allowlist."
        ));
    }

    Ok(parsed)
}

pub fn validate_http_method(raw_method: &str) -> Result<Method, String> {
    let normalized = raw_method.trim().to_ascii_uppercase();
    match normalized.as_str() {
        "GET" => Ok(Method::GET),
        "POST" => Ok(Method::POST),
        other => Err(format!(
            "Unsupported HTTP method \"{other}\": only GET and POST are allowed."
        )),
    }
}

pub fn validate_secret_key(raw_key: &str) -> Result<&str, String> {
    let key = raw_key.trim();
    if key.is_empty() {
        return Err("Secret key must not be empty.".to_string());
    }
    if key.len() > MAX_SECRET_KEY_LEN {
        return Err(format!(
            "Secret key exceeds maximum length of {MAX_SECRET_KEY_LEN} characters."
        ));
    }
    if !key
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' || ch == ':')
    {
        return Err(
            "Secret key may only contain ASCII letters, digits, underscores, dashes, and colons."
                .to_string(),
        );
    }
    Ok(key)
}

fn build_request_headers(raw_headers: &HashMap<String, String>) -> Result<HeaderMap, String> {
    let mut header_map = HeaderMap::new();
    for (name, value) in raw_headers {
        let trimmed_name = name.trim();
        let lower_name = trimmed_name.to_ascii_lowercase();
        // Prevent overriding Host or Content-Length.
        if lower_name == "host" || lower_name == "content-length" {
            continue;
        }
        let header_name = HeaderName::from_bytes(trimmed_name.as_bytes())
            .map_err(|err| format!("Invalid header name \"{trimmed_name}\": {err}"))?;
        let header_value = HeaderValue::from_str(value.trim())
            .map_err(|err| format!("Invalid header value for \"{trimmed_name}\": {err}"))?;
        header_map.insert(header_name, header_value);
    }
    Ok(header_map)
}

pub async fn execute_pricing_http_request(
    req: PricingHttpRequest,
) -> Result<PricingHttpResponse, String> {
    let url = validate_pricing_url(&req.url)?;
    let method = validate_http_method(&req.method)?;
    let headers = build_request_headers(&req.headers)?;

    if let Some(ref body) = req.body {
        if body.len() > MAX_REQUEST_BODY_BYTES {
            return Err(format!(
                "Request body exceeds maximum size of {MAX_REQUEST_BODY_BYTES} bytes."
            ));
        }
    }

    let redirect_policy = Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 {
            return attempt.error("Too many redirects.");
        }
        match validate_pricing_url(attempt.url().as_str()) {
            Ok(_) => attempt.follow(),
            Err(err) => attempt.error(err),
        }
    });

    let client = Client::builder()
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .user_agent("KeyForge-Studio/0.1")
        .redirect(redirect_policy)
        .build()
        .map_err(|err| format!("Failed to initialize HTTP client: {err}"))?;

    let mut builder = client.request(method, url).headers(headers);
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let mut response = builder
        .send()
        .await
        .map_err(|err| format!("Pricing HTTP request failed: {err}"))?;

    let status = response.status().as_u16();
    let mut response_headers = HashMap::new();
    for (name, val) in response.headers().iter() {
        if let Ok(text) = val.to_str() {
            response_headers.insert(name.as_str().to_string(), text.to_string());
        }
    }

    let mut collected = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| format!("Failed reading response body: {err}"))?
    {
        if collected.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err(format!(
                "Response body exceeded maximum allowed size of {MAX_RESPONSE_BYTES} bytes."
            ));
        }
        collected.extend_from_slice(&chunk);
    }

    let body = String::from_utf8_lossy(&collected).into_owned();
    Ok(PricingHttpResponse {
        status,
        headers: response_headers,
        body,
    })
}

pub fn store_secret(key: &str, value: &str) -> Result<(), String> {
    let valid_key = validate_secret_key(key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE_NAME, valid_key)
        .map_err(|err| format!("OS keyring unavailable: {err}"))?;
    entry
        .set_password(value)
        .map_err(|err| format!("Failed to store secret \"{valid_key}\": {err}"))
}

pub fn get_secret(key: &str) -> Result<Option<String>, String> {
    let valid_key = validate_secret_key(key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE_NAME, valid_key)
        .map_err(|err| format!("OS keyring unavailable: {err}"))?;
    match entry.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(format!("Failed to read secret \"{valid_key}\": {err}")),
    }
}

pub fn delete_secret(key: &str) -> Result<(), String> {
    let valid_key = validate_secret_key(key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE_NAME, valid_key)
        .map_err(|err| format!("OS keyring unavailable: {err}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(err) => Err(format!("Failed to delete secret \"{valid_key}\": {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_all_supplier_https_urls() {
        let valid_urls = [
            "https://wmsc.lcsc.com/ftps/wm/product/detail?productCode=C81598",
            "https://www.lcsc.com/product-detail/C81598.html",
            "https://api.mouser.com/api/v1/search/partnumber?apiKey=test",
            "https://api.digikey.com/v1/oauth2/token",
            "https://api.tme.eu/Products/GetPricesAndStocks.json",
            "https://api.nexar.com/graphql",
            "https://identity.nexar.com/connect/token",
            "https://splitkb.com/products/nice-nano.json",
            "https://keygem.com/products/gateron.json",
            "https://keycapsss.com/products/encoder.json",
            "https://42keebs.eu/products/pro-micro.json",
            "https://oblotzky.industries/products/keycaps.json",
            "https://shop.pimoroni.com/products/trackball.json",
            "https://thepihut.com/products/xiao.json",
            "https://www.kubii.com/",
            "https://www.gotronic.fr/",
        ];

        for raw in valid_urls {
            assert!(
                validate_pricing_url(raw).is_ok(),
                "expected URL to be allowed: {raw}"
            );
        }
    }

    #[test]
    fn rejects_non_https_and_ssrf_targets() {
        let blocked_urls = [
            "",
            "http://wmsc.lcsc.com/ftps/wm/product/detail?productCode=C81598",
            "file:///etc/passwd",
            "ftp://splitkb.com/data",
            "https://localhost/secret",
            "https://127.0.0.1/api",
            "https://169.254.169.254/latest/meta-data/",
            "https://10.0.0.1/internal",
            "https://192.168.1.1/router",
            "https://[::1]/secret",
            "https://evil.example.com/phish",
            "https://splitkb.com.evil.example.com/products/a.json",
            "https://user:pass@splitkb.com/products/a.json",
            "https://splitkb.com:8443/products/a.json",
        ];

        for raw in blocked_urls {
            assert!(
                validate_pricing_url(raw).is_err(),
                "expected URL to be rejected: {raw}"
            );
        }
    }

    #[test]
    fn validates_http_methods() {
        assert_eq!(validate_http_method("get").unwrap(), Method::GET);
        assert_eq!(validate_http_method("POST").unwrap(), Method::POST);
        assert!(validate_http_method("DELETE").is_err());
        assert!(validate_http_method("PUT").is_err());
        assert!(validate_http_method("PATCH").is_err());
    }

    #[test]
    fn validates_secret_keys() {
        assert_eq!(validate_secret_key("mouser_api_key").unwrap(), "mouser_api_key");
        assert_eq!(
            validate_secret_key("pricing:digikey-client-id").unwrap(),
            "pricing:digikey-client-id"
        );
        assert!(validate_secret_key("").is_err());
        assert!(validate_secret_key("   ").is_err());
        assert!(validate_secret_key("bad key with spaces").is_err());
        assert!(validate_secret_key("bad/slash").is_err());
        assert!(validate_secret_key("bad$symbol").is_err());
        let too_long = "a".repeat(MAX_SECRET_KEY_LEN + 1);
        assert!(validate_secret_key(&too_long).is_err());
    }

    #[test]
    fn builds_safe_request_headers_and_strips_host() {
        let mut raw = HashMap::new();
        raw.insert("Host".to_string(), "evil.example.com".to_string());
        raw.insert("Content-Length".to_string(), "9999".to_string());
        raw.insert("Accept".to_string(), "application/json".to_string());
        let built = build_request_headers(&raw).expect("valid headers");
        assert!(built.get("host").is_none());
        assert!(built.get("content-length").is_none());
        assert_eq!(built.get("accept").unwrap(), "application/json");
    }
}
