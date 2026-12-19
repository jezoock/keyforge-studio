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

interface TmePriceItemRaw {
  Amount?: number;
  PriceValue?: number;
  PriceType?: string;
}

interface TmeProductRaw {
  Symbol?: string;
  Amount?: number;
  Unit?: string;
  PriceList?: TmePriceItemRaw[];
  PriceType?: string;
}

interface TmeApiResponseRaw {
  Status?: string;
  Data?: {
    Currency?: string;
    Language?: string;
    ProductList?: TmeProductRaw[];
  };
}

function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return globalThis.btoa(binary);
}

export async function buildTmeSignatureBaseString(
  url: string,
  params: Record<string, string>,
): Promise<{ canonicalQuery: string; baseString: string }> {
  const sortedKeys = Object.keys(params).sort((a, b) => a.localeCompare(b));
  const canonicalQuery = sortedKeys
    .map((key) => `${rfc3986Encode(key)}=${rfc3986Encode(params[key] ?? '')}`)
    .join('&');
  const baseString = `POST&${rfc3986Encode(url)}&${rfc3986Encode(canonicalQuery)}`;
  return { canonicalQuery, baseString };
}

export async function signTmeRequest(
  url: string,
  params: Record<string, string>,
  secret: string,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto API is unavailable for TME HMAC-SHA1 signing.');
  }

  const { baseString } = await buildTmeSignatureBaseString(url, params);
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const cryptoKey = await subtle.importKey('raw', keyData, { name: 'HMAC', hash: 'SHA-1' }, false, [
    'sign',
  ]);
  const signatureBuffer = await subtle.sign('HMAC', cryptoKey, encoder.encode(baseString));
  return bytesToBase64(new Uint8Array(signatureBuffer));
}

function classifyTmeStock(qty: number | undefined, requestedQty: number): StockStatus {
  if (qty === undefined) return 'unknown';
  if (qty <= 0) return 'out_of_stock';
  if (qty < Math.max(15, requestedQty)) return 'low_stock';
  return 'in_stock';
}

export function parseTmePricesAndStocks(
  payload: unknown,
  requests: readonly QuoteRequest[],
  eurToUsdRate: number,
  fetchedAt: string,
): SupplierQuote[] {
  if (!payload || typeof payload !== 'object') return [];
  const raw = payload as TmeApiResponseRaw;
  const products = raw.Data?.ProductList;
  if (!Array.isArray(products) || products.length === 0) return [];

  const currency: Currency = raw.Data?.Currency?.toUpperCase() === 'USD' ? 'USD' : 'EUR';
  const reqBySymbol = new Map<string, QuoteRequest[]>();
  for (const req of requests) {
    const symbol = (req.tme ?? req.sku).trim().toUpperCase();
    if (!symbol) continue;
    const list = reqBySymbol.get(symbol) ?? [];
    list.push(req);
    reqBySymbol.set(symbol, list);
  }

  const quotes: SupplierQuote[] = [];
  for (const product of products) {
    const sym = (product.Symbol ?? '').trim().toUpperCase();
    const matchedReqs = reqBySymbol.get(sym);
    if (!matchedReqs || matchedReqs.length === 0) continue;

    const stockQty =
      typeof product.Amount === 'number' && Number.isFinite(product.Amount)
        ? Math.max(0, Math.floor(product.Amount))
        : undefined;

    const priceBreaks: PriceBreak[] = [];
    if (Array.isArray(product.PriceList)) {
      for (const tier of product.PriceList) {
        if (
          typeof tier.Amount === 'number' &&
          tier.Amount > 0 &&
          typeof tier.PriceValue === 'number' &&
          Number.isFinite(tier.PriceValue) &&
          tier.PriceValue >= 0
        ) {
          const pair = convertMoneyPair(tier.PriceValue, currency, eurToUsdRate);
          priceBreaks.push({
            minQty: Math.floor(tier.Amount),
            unitPriceEur: pair.eur,
            unitPriceUsd: pair.usd,
          });
        }
      }
    }

    priceBreaks.sort((a, b) => a.minQty - b.minQty);
    const base = priceBreaks[0];
    if (!base) continue;

    for (const req of matchedReqs) {
      quotes.push({
        partKey: req.partKey,
        supplierId: 'tme',
        sku: product.Symbol?.trim() || req.tme || req.sku,
        stockStatus: classifyTmeStock(stockQty, req.quantity),
        ...(stockQty !== undefined ? { stockQty } : {}),
        currency,
        unitPriceEur: base.unitPriceEur,
        unitPriceUsd: base.unitPriceUsd,
        priceBreaks,
        productUrl: req.productUrl || `https://www.tme.eu/en/details/${encodeURIComponent(sym)}/`,
        freshness: 'live',
        fetchedAt,
        providerName: 'TME API',
      });
    }
  }

  return quotes;
}

export class TmePricingProvider implements SupplierPricingProvider {
  readonly id = 'tme';
  readonly label = 'TME API';
  readonly supportedSuppliers = ['tme'] as const;
  readonly requiresApiKey = true;
  readonly browserCorsCompatible = false;

  async fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]> {
    const token = context.credentials.tmeToken?.trim();
    const secret = context.credentials.tmeSecret?.trim();
    if (!token || !secret) return [];

    const eligible = requests.filter(
      (req) => req.supplierId === 'tme' && (req.tme?.trim() || req.sku.trim()).length > 0,
    );
    if (eligible.length === 0) return [];

    const endpoint = 'https://api.tme.eu/Products/GetPricesAndStocks.json';
    const symbols = [...new Set(eligible.map((req) => (req.tme ?? req.sku).trim()))];

    // TME accepts SymbolList[0], SymbolList[1], ... (max 50 per request).
    const quotes: SupplierQuote[] = [];
    for (let i = 0; i < symbols.length; i += 50) {
      const batch = symbols.slice(i, i + 50);
      const params: Record<string, string> = {
        Token: token,
        Country: 'FR',
        Language: 'EN',
        Currency: 'EUR',
      };
      batch.forEach((sym, idx) => {
        params[`SymbolList[${idx}]`] = sym;
      });

      try {
        const signature = await signTmeRequest(endpoint, params, secret);
        const signedParams: Record<string, string> = { ...params, ApiSignature: signature };
        const formBody = Object.keys(signedParams)
          .sort((a, b) => a.localeCompare(b))
          .map((key) => `${rfc3986Encode(key)}=${rfc3986Encode(signedParams[key] ?? '')}`)
          .join('&');

        const res = await context.httpFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: formBody,
          signal: context.signal,
        });
        if (!res.ok) continue;
        const json: unknown = await res.json();
        quotes.push(
          ...parseTmePricesAndStocks(
            json,
            eligible,
            context.eurToUsdRate,
            context.now().toISOString(),
          ),
        );
      } catch {
        // Degrade cleanly on TME network/signing errors.
      }
    }

    return quotes;
  }
}

export const tmePricingProvider = new TmePricingProvider();
