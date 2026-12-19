import type { PriceBreak } from '@keyforge/bom-engine';
import type { Currency } from '@keyforge/core-model';
import { convertMoneyPair } from '../currency.js';
import type {
  ProviderExecutionContext,
  QuoteRequest,
  StockStatus,
  SupplierPricingProvider,
  SupplierQuote,
} from '../types.js';

interface DigiKeyTokenResponseRaw {
  access_token?: string;
  expires_in?: number;
}

interface DigiKeyPriceTierRaw {
  BreakQuantity?: number;
  UnitPrice?: number;
}

interface DigiKeyVariationRaw {
  DigiKeyProductNumber?: string;
  QuantityAvailableforPackageType?: number;
  StandardPricing?: DigiKeyPriceTierRaw[];
}

interface DigiKeyProductDetailsRaw {
  Product?: {
    Description?: { ProductDescription?: string };
    QuantityAvailable?: number;
    ManufacturerLeadWeeks?: string | number;
    ProductUrl?: string;
    UnitPrice?: number;
    SearchLocaleUsed?: { Currency?: string };
    ProductVariations?: DigiKeyVariationRaw[];
  };
}

function classifyDigiKeyStock(qty: number | undefined, requestedQty: number): StockStatus {
  if (qty === undefined) return 'unknown';
  if (qty <= 0) return 'out_of_stock';
  if (qty < Math.max(15, requestedQty)) return 'low_stock';
  return 'in_stock';
}

export function parseDigiKeyProductPayload(
  payload: unknown,
  req: QuoteRequest,
  eurToUsdRate: number,
  fetchedAt: string,
): SupplierQuote | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as DigiKeyProductDetailsRaw;
  const product = raw.Product;
  if (!product) return null;

  const currencyRaw = product.SearchLocaleUsed?.Currency?.toUpperCase();
  const currency: Currency = currencyRaw === 'USD' ? 'USD' : 'EUR';
  const variation = product.ProductVariations?.[0];
  const rawQty = variation?.QuantityAvailableforPackageType ?? product.QuantityAvailable;
  const stockQty =
    typeof rawQty === 'number' && Number.isFinite(rawQty)
      ? Math.max(0, Math.floor(rawQty))
      : undefined;

  const priceBreaks: PriceBreak[] = [];
  const tiers = variation?.StandardPricing ?? [];
  for (const tier of tiers) {
    if (
      typeof tier.BreakQuantity === 'number' &&
      tier.BreakQuantity > 0 &&
      typeof tier.UnitPrice === 'number' &&
      Number.isFinite(tier.UnitPrice) &&
      tier.UnitPrice >= 0
    ) {
      const pair = convertMoneyPair(tier.UnitPrice, currency, eurToUsdRate);
      priceBreaks.push({
        minQty: Math.floor(tier.BreakQuantity),
        unitPriceEur: pair.eur,
        unitPriceUsd: pair.usd,
      });
    }
  }

  if (priceBreaks.length === 0 && typeof product.UnitPrice === 'number' && product.UnitPrice >= 0) {
    const pair = convertMoneyPair(product.UnitPrice, currency, eurToUsdRate);
    priceBreaks.push({ minQty: 1, unitPriceEur: pair.eur, unitPriceUsd: pair.usd });
  }

  priceBreaks.sort((a, b) => a.minQty - b.minQty);
  const base = priceBreaks[0];
  if (!base) return null;

  let leadTimeDays: number | undefined;
  if (product.ManufacturerLeadWeeks !== undefined) {
    const weeksNum = Number.parseFloat(String(product.ManufacturerLeadWeeks));
    if (Number.isFinite(weeksNum) && weeksNum > 0) {
      leadTimeDays = Math.round(weeksNum * 7);
    }
  }

  return {
    partKey: req.partKey,
    supplierId: 'digikey',
    sku: variation?.DigiKeyProductNumber?.trim() || req.digikey || req.sku,
    stockStatus: classifyDigiKeyStock(stockQty, req.quantity),
    ...(stockQty !== undefined ? { stockQty } : {}),
    currency,
    unitPriceEur: base.unitPriceEur,
    unitPriceUsd: base.unitPriceUsd,
    priceBreaks,
    productUrl:
      typeof product.ProductUrl === 'string' && product.ProductUrl.startsWith('https://')
        ? product.ProductUrl
        : req.productUrl,
    freshness: 'live',
    fetchedAt,
    providerName: 'DigiKey API v4',
    ...(leadTimeDays !== undefined ? { leadTimeDays } : {}),
  };
}

export class DigiKeyPricingProvider implements SupplierPricingProvider {
  readonly id = 'digikey';
  readonly label = 'DigiKey Product Info API v4';
  readonly supportedSuppliers = ['digikey'] as const;
  readonly requiresApiKey = true;
  readonly browserCorsCompatible = false;

  private tokenCache: { token: string; clientId: string; expiresAtMs: number } | null = null;

  clearTokenCache(): void {
    this.tokenCache = null;
  }

  private async fetchAccessToken(
    clientId: string,
    clientSecret: string,
    context: ProviderExecutionContext,
  ): Promise<string | null> {
    const nowMs = context.now().getTime();
    if (
      this.tokenCache &&
      this.tokenCache.clientId === clientId &&
      this.tokenCache.expiresAtMs > nowMs + 15_000
    ) {
      return this.tokenCache.token;
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }).toString();

    const res = await context.httpFetch('https://api.digikey.com/v1/oauth2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
      signal: context.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as DigiKeyTokenResponseRaw;
    if (!json.access_token) return null;
    const ttlMs = (json.expires_in ?? 600) * 1000;
    this.tokenCache = {
      token: json.access_token,
      clientId,
      expiresAtMs: nowMs + ttlMs,
    };
    return json.access_token;
  }

  async fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]> {
    const clientId = context.credentials.digikeyClientId?.trim();
    const clientSecret = context.credentials.digikeyClientSecret?.trim();
    if (!clientId || !clientSecret) return [];

    const eligible = requests.filter((req) => req.supplierId === 'digikey');
    if (eligible.length === 0) return [];

    let accessToken: string | null = null;
    try {
      accessToken = await this.fetchAccessToken(clientId, clientSecret, context);
    } catch {
      return [];
    }
    if (!accessToken) return [];

    const quotes: SupplierQuote[] = [];
    for (const req of eligible) {
      const partNumber = req.digikey?.trim() || req.sku.trim() || req.mpn?.trim();
      if (!partNumber) continue;

      const url = `https://api.digikey.com/products/v4/search/${encodeURIComponent(partNumber)}/productdetails`;
      try {
        const res = await context.httpFetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'X-DIGIKEY-Client-Id': clientId,
            'X-DIGIKEY-Locale-Site': 'FR',
            'X-DIGIKEY-Locale-Language': 'en',
            'X-DIGIKEY-Locale-Currency': 'EUR',
            Accept: 'application/json',
          },
          signal: context.signal,
        });
        if (!res.ok) continue;
        const json: unknown = await res.json();
        const quote = parseDigiKeyProductPayload(
          json,
          req,
          context.eurToUsdRate,
          context.now().toISOString(),
        );
        if (quote) {
          quotes.push(quote);
        }
      } catch {
        // Degrade cleanly on individual DigiKey query failure.
      }
    }

    return quotes;
  }
}

export const digikeyPricingProvider = new DigiKeyPricingProvider();
