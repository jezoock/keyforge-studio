pub mod local_tools;
pub mod pricing_http;

use local_tools::{
    exec_autorouter, exec_kicad_drc, exec_kicad_erc, exec_kicad_gerbers, LocalToolExecResult,
};
use pricing_http::{
    delete_secret, execute_pricing_http_request, get_secret, store_secret, PricingHttpRequest,
    PricingHttpResponse,
};
use serde::Serialize;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub runtime: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalToolsStatus {
    pub kicad_cli: Option<String>,
    pub freerouting: Option<String>,
    pub fastroute: Option<String>,
}

fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(metadata) = std::fs::metadata(path) {
            return (metadata.permissions().mode() & 0o111) != 0;
        }
        false
    }

    #[cfg(not(unix))]
    {
        true
    }
}

fn candidate_names(binary_name: &str) -> Vec<String> {
    #[cfg(windows)]
    {
        vec![
            binary_name.to_string(),
            format!("{binary_name}.exe"),
            format!("{binary_name}.cmd"),
            format!("{binary_name}.bat"),
        ]
    }

    #[cfg(not(windows))]
    {
        vec![binary_name.to_string()]
    }
}

pub fn find_executable_in_paths(binary_name: &str, paths: &[PathBuf]) -> Option<String> {
    let names = candidate_names(binary_name);
    for dir in paths {
        for name in &names {
            let candidate = dir.join(name);
            if is_executable_file(&candidate) {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
    }
    None
}

pub fn detect_local_tools_in_path(path_var: Option<&OsStr>) -> LocalToolsStatus {
    let paths: Vec<PathBuf> = path_var.map(std::env::split_paths).into_iter().flatten().collect();
    LocalToolsStatus {
        kicad_cli: find_executable_in_paths("kicad-cli", &paths),
        freerouting: find_executable_in_paths("freerouting", &paths),
        fastroute: find_executable_in_paths("fastroute", &paths),
    }
}

pub mod commands {
    use super::*;

    #[tauri::command]
    pub fn get_app_info() -> AppInfo {
        AppInfo {
            name: "KeyForge Studio".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            runtime: "tauri".to_string(),
        }
    }

    #[tauri::command]
    pub fn detect_local_tools() -> LocalToolsStatus {
        detect_local_tools_in_path(std::env::var_os("PATH").as_deref())
    }

    #[tauri::command]
    pub fn run_local_kicad_erc(
        schematic_path: String,
        output_json_path: String,
    ) -> LocalToolExecResult {
        let tools = detect_local_tools_in_path(std::env::var_os("PATH").as_deref());
        let Some(kicad_cli) = tools.kicad_cli else {
            return LocalToolExecResult::failure(
                "kicad-cli",
                "kicad-cli was not found in PATH.",
            );
        };
        exec_kicad_erc(Path::new(&kicad_cli), &schematic_path, &output_json_path)
    }

    #[tauri::command]
    pub fn run_local_kicad_drc(pcb_path: String, output_json_path: String) -> LocalToolExecResult {
        let tools = detect_local_tools_in_path(std::env::var_os("PATH").as_deref());
        let Some(kicad_cli) = tools.kicad_cli else {
            return LocalToolExecResult::failure(
                "kicad-cli",
                "kicad-cli was not found in PATH.",
            );
        };
        exec_kicad_drc(Path::new(&kicad_cli), &pcb_path, &output_json_path)
    }

    #[tauri::command]
    pub fn run_local_kicad_gerbers(pcb_path: String, output_dir: String) -> LocalToolExecResult {
        let tools = detect_local_tools_in_path(std::env::var_os("PATH").as_deref());
        let Some(kicad_cli) = tools.kicad_cli else {
            return LocalToolExecResult::failure(
                "kicad-cli",
                "kicad-cli was not found in PATH.",
            );
        };
        exec_kicad_gerbers(Path::new(&kicad_cli), &pcb_path, &output_dir)
    }

    #[tauri::command]
    pub fn run_local_autorouter(
        engine: String,
        dsn_path: String,
        ses_path: String,
    ) -> LocalToolExecResult {
        let tools = detect_local_tools_in_path(std::env::var_os("PATH").as_deref());
        let bin = match engine.as_str() {
            "fastroute" => tools.fastroute,
            "freerouting" => tools.freerouting,
            other => {
                return LocalToolExecResult::failure(
                    other,
                    format!(
                        "Unsupported autorouter engine \"{other}\". Expected \"fastroute\" or \"freerouting\"."
                    ),
                );
            }
        };
        let Some(bin_path) = bin else {
            return LocalToolExecResult::failure(
                engine.clone(),
                format!("{engine} was not found in PATH."),
            );
        };
        exec_autorouter(&engine, Path::new(&bin_path), &dsn_path, &ses_path)
    }

    #[tauri::command]
    pub async fn pricing_http_request(
        request: PricingHttpRequest,
    ) -> Result<PricingHttpResponse, String> {
        execute_pricing_http_request(request).await
    }

    #[tauri::command]
    pub fn keyring_get_secret(key: String) -> Result<Option<String>, String> {
        get_secret(&key)
    }

    #[tauri::command]
    pub fn keyring_set_secret(key: String, value: String) -> Result<(), String> {
        store_secret(&key, &value)
    }

    #[tauri::command]
    pub fn keyring_delete_secret(key: String) -> Result<(), String> {
        delete_secret(&key)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::detect_local_tools,
            commands::run_local_kicad_erc,
            commands::run_local_kicad_drc,
            commands::run_local_kicad_gerbers,
            commands::run_local_autorouter,
            commands::pricing_http_request,
            commands::keyring_get_secret,
            commands::keyring_set_secret,
            commands::keyring_delete_secret
        ])
        .run(tauri::generate_context!())
        .expect("error while running KeyForge Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self, File};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock before unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("keyforge_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("failed to create temp dir");
        dir
    }

    #[cfg(unix)]
    fn make_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = fs::metadata(path).expect("metadata").permissions();
        perms.set_mode(0o755);
        fs::set_permissions(path, perms).expect("set_permissions");
    }

    #[test]
    fn get_app_info_returns_expected_metadata() {
        let info = commands::get_app_info();
        assert_eq!(info.name, "KeyForge Studio");
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(info.runtime, "tauri");
    }

    #[test]
    fn detect_local_tools_returns_none_when_path_is_empty() {
        let status = detect_local_tools_in_path(None);
        assert_eq!(
            status,
            LocalToolsStatus {
                kicad_cli: None,
                freerouting: None,
                fastroute: None,
            }
        );
    }

    #[test]
    fn find_executable_detects_executables_and_ignores_directories() {
        let dir = make_temp_dir("tools_scan");

        let kicad_path = dir.join("kicad-cli");
        File::create(&kicad_path).expect("create kicad-cli");
        #[cfg(unix)]
        make_executable(&kicad_path);

        let non_exec = dir.join("freerouting");
        File::create(&non_exec).expect("create freerouting");

        let dir_named_fastroute = dir.join("fastroute");
        fs::create_dir_all(&dir_named_fastroute).expect("create fastroute dir");

        let joined = std::env::join_paths([&dir]).expect("join paths");
        let status = detect_local_tools_in_path(Some(joined.as_os_str()));

        assert_eq!(
            status.kicad_cli.as_deref(),
            Some(kicad_path.to_string_lossy().as_ref())
        );
        #[cfg(unix)]
        assert_eq!(status.freerouting, None);
        assert_eq!(status.fastroute, None);

        fs::remove_dir_all(&dir).ok();
    }
}
