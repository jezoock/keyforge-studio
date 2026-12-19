import type { PriceBreak, SupplierId } from '@keyforge/bom-engine';
import type { Currency } from '@keyforge/core-model';
import { convertMoneyPair } from '../currency.js';
import type {
  ProviderExecutionContext,
  QuoteRequest,
  StockStatus,
  SupplierPricingProvider,
  SupplierQuote,
} from '../types.js';

interface NexarTokenResponseRaw {
  access_token?: string;
  expires_in?: number;
}

interface NexarPriceRaw {
  quantity?: number;
  convertedPrice?: number;
  convertedCurrency?: string;
  price?: number;
  currency?: string;
}

interface NexarOfferRaw {
  sku?: string;
  clickUrl?: string;
  inventoryLevel?: number;
  leadTime?: number;
  prices?: NexarPriceRaw[];
}

interface NexarSellerRaw {
  company?: { name?: string };
  offers?: NexarOfferRaw[];
}

interface NexarGraphQlResponseRaw {
  data?: {
    supSearchMpn?: {
      results?: Array<{
        part?: {
          mpn?: string;
          sellers?: NexarSellerRaw[];
        };
      }>;
    };
  };
}

const NEXAR_SUPPORTED_SUPPLIERS: readonly SupplierId[] = [
  'lcsc',
  'mouser',
  'digikey',
  'tme',
] as const;

const SELLER_TO_SUPPLIER_MAP: ReadonlyArray<{ pattern: RegExp; supplierId: SupplierId }> = [
  { pattern: /\bmouser\b/i, supplierId: 'mouser' },
  { pattern: /\bdigi-?key\b/i, supplierId: 'digikey' },
  { pattern: /\blcsc\b/i, supplierId: 'lcsc' },
  { pattern: /\btme\b/i, supplierId: 'tme' },
];

const NEXAR_MPN_QUERY = `
query KeyForgePartSearch($q: String!) {
  supSearchMpn(q: $q, limit: 1, country: "FR", currency: "EUR") {
    results {
      part {
        mpn
        sellers(authorizedOnly: true) {
          company { name }
          offers {
            sku
            clickUrl
            inventoryLevel
            prices {
              quantity
              price
              currency
              convertedPrice
              convertedCurrency
            }
          }
        }
      }
    }
  }
}`;

function mapSellerToSupplier(name: string | undefined): SupplierId | null {
  if (!name) return null;
  for (const entry of SELLER_TO_SUPPLIER_MAP) {
    if (entry.pattern.test(name)) {
      return entry.supplierId;
    }
  }
  return null;
}

function classifyNexarStock(qty: number | undefined, requestedQty: number): StockStatus {
  if (qty === undefined) return 'unknown';
  if (qty <= 0) return 'out_of_stock';
  if (qty < Math.max(15, requestedQty)) return 'low_stock';
  return 'in_stock';
}

export function parseNexarGraphQlResponse(
  payload: unknown,
  partKey: string,
  requestedQty: number,
  eurToUsdRate: number,
  fetchedAt: string,
): SupplierQuote[] {
  if (!payload || typeof payload !== 'object') return [];
  const raw = payload as NexarGraphQlResponseRaw;
  const part = raw.data?.supSearchMpn?.results?.[0]?.part;
  if (!part || !Array.isArray(part.sellers)) return [];

  const quotes: SupplierQuote[] = [];
  const seenSuppliers = new Set<SupplierId>();

  for (const seller of part.sellers) {
    const supplierId = mapSellerToSupplier(seller.company?.name);
    if (!supplierId || seenSuppliers.has(supplierId)) continue;
    const offer = seller.offers?.[0];
    if (!offer) continue;

    const priceBreaks: PriceBreak[] = [];
    let currency: Currency = 'EUR';
    for (const p of offer.prices ?? []) {
      const qty = typeof p.quantity === 'number' && p.quantity > 0 ? Math.floor(p.quantity) : 0;
      const val = p.convertedPrice ?? p.price;
      const currStr = (p.convertedCurrency ?? p.currency ?? 'EUR').toUpperCase();
      if (qty <= 0 || typeof val !== 'number' || !Number.isFinite(val) || val < 0) continue;
      currency = currStr === 'USD' ? 'USD' : 'EUR';
      const pair = convertMoneyPair(val, currency, eurToUsdRate);
      priceBreaks.push({
        minQty: qty,
        unitPriceEur: pair.eur,
        unitPriceUsd: pair.usd,
      });
    }

    priceBreaks.sort((a, b) => a.minQty - b.minQty);
    const base = priceBreaks[0];
    if (!base) continue;

    const stockQty =
      typeof offer.inventoryLevel === 'number' && Number.isFinite(offer.inventoryLevel)
        ? Math.max(0, Math.floor(offer.inventoryLevel))
        : undefined;

    seenSuppliers.add(supplierId);
    quotes.push({
      partKey,
      supplierId,
      sku: offer.sku?.trim() || part.mpn || partKey,
      stockStatus: classifyNexarStock(stockQty, requestedQty),
      ...(stockQty !== undefined ? { stockQty } : {}),
      currency,
      unitPriceEur: base.unitPriceEur,
      unitPriceUsd: base.unitPriceUsd,
      priceBreaks,
      productUrl:
        typeof offer.clickUrl === 'string' && offer.clickUrl.startsWith('https://')
          ? offer.clickUrl
          : '',
      freshness: 'live',
      fetchedAt,
      providerName: 'Nexar / Octopart GraphQL',
    });
  }

  return quotes;
}

export class NexarOctopartPricingProvider implements SupplierPricingProvider {
  readonly id = 'nexar-octopart';
  readonly label = 'Nexar / Octopart GraphQL';
  readonly supportedSuppliers = NEXAR_SUPPORTED_SUPPLIERS;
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
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }).toString();

    const res = await context.httpFetch('https://identity.nexar.com/connect/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
      signal: context.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as NexarTokenResponseRaw;
    if (!json.access_token) return null;
    const ttlMs = (json.expires_in ?? 3600) * 1000;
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
    const clientId = context.credentials.nexarClientId?.trim();
    const clientSecret = context.credentials.nexarClientSecret?.trim();
    if (!clientId || !clientSecret) return [];

    // Deduplicate GraphQL searches by partKey + MPN.
    const uniqueParts = new Map<string, { partKey: string; mpn: string; qty: number }>();
    for (const req of requests) {
      const mpn = req.mpn?.trim();
      if (!mpn) continue;
      if (!uniqueParts.has(req.partKey)) {
        uniqueParts.set(req.partKey, { partKey: req.partKey, mpn, qty: req.quantity });
      }
    }
    if (uniqueParts.size === 0) return [];

    let accessToken: string | null = null;
    try {
      accessToken = await this.fetchAccessToken(clientId, clientSecret, context);
    } catch {
      return [];
    }
    if (!accessToken) return [];

    const quotes: SupplierQuote[] = [];
    for (const entry of uniqueParts.values()) {
      try {
        const res = await context.httpFetch('https://api.nexar.com/graphql', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            query: NEXAR_MPN_QUERY,
            variables: { q: entry.mpn },
          }),
          signal: context.signal,
        });
        if (!res.ok) continue;
        const json: unknown = await res.json();
        quotes.push(
          ...parseNexarGraphQlResponse(
            json,
            entry.partKey,
            entry.qty,
            context.eurToUsdRate,
            context.now().toISOString(),
          ),
        );
      } catch {
        // Degrade cleanly on individual GraphQL failures.
      }
    }

    return quotes;
  }
}

export const nexarOctopartPricingProvider = new NexarOctopartPricingProvider();
