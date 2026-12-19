import type { PriceBreak } from '@keyforge/bom-engine';
import { convertUsdToEur, roundUnitPrice } from '../currency.js';
import type {
  ProviderExecutionContext,
  QuoteRequest,
  StockStatus,
  SupplierPricingProvider,
  SupplierQuote,
} from '../types.js';

interface LcscPriceTierRaw {
  ladder?: number | string;
  usdPrice?: number | string;
  currencyPrice?: number | string;
}

interface LcscDetailResultRaw {
  productCode?: string;
  stockNumber?: number | string;
  stock?: number | string;
  productIntroEn?: string;
  productPriceList?: LcscPriceTierRaw[];
  productDetailUrl?: string;
  leadTime?: number | string;
}

interface LcscApiResponseRaw {
  code?: number;
  result?: LcscDetailResultRaw | null;
}

const LCSC_CODE_RE = /^C\d+$/i;

function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[$,\s]/g, '');
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function classifyLcscStock(stockQty: number | undefined, requestedQty: number): StockStatus {
  if (stockQty === undefined) return 'unknown';
  if (stockQty <= 0) return 'out_of_stock';
  const lowThreshold = Math.max(25, requestedQty);
  if (stockQty < lowThreshold) return 'low_stock';
  return 'in_stock';
}

export function extractLcscProductCode(req: QuoteRequest): string | null {
  const candidates = [req.lcsc, req.sku];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim().toUpperCase();
    if (LCSC_CODE_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

export function parseLcscProductPayload(
  payload: unknown,
  req: QuoteRequest,
  productCode: string,
  eurToUsdRate: number,
  fetchedAt: string,
): SupplierQuote | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as LcscApiResponseRaw;
  const result = raw.result;
  if (!result || typeof result !== 'object') return null;

  const stockRaw = parseFiniteNumber(result.stockNumber ?? result.stock);
  const stockQty = stockRaw !== undefined ? Math.max(0, Math.floor(stockRaw)) : undefined;

  const priceBreaks: PriceBreak[] = [];
  if (Array.isArray(result.productPriceList)) {
    for (const tier of result.productPriceList) {
      const minQty = parseFiniteNumber(tier.ladder);
      const usdPrice = parseFiniteNumber(tier.usdPrice ?? tier.currencyPrice);
      if (minQty !== undefined && minQty > 0 && usdPrice !== undefined && usdPrice >= 0) {
        const roundedUsd = roundUnitPrice(usdPrice);
        priceBreaks.push({
          minQty: Math.floor(minQty),
          unitPriceUsd: roundedUsd,
          unitPriceEur: convertUsdToEur(roundedUsd, eurToUsdRate),
        });
      }
    }
  }

  priceBreaks.sort((a, b) => a.minQty - b.minQty);

  const fallbackUsd = req.fallbackListing?.estimatedUnitPriceUsd ?? 0;
  const baseBreak = priceBreaks[0];
  const unitPriceUsd = baseBreak ? baseBreak.unitPriceUsd : roundUnitPrice(fallbackUsd);
  const unitPriceEur = baseBreak
    ? baseBreak.unitPriceEur
    : convertUsdToEur(unitPriceUsd, eurToUsdRate);

  const leadTimeParsed = parseFiniteNumber(result.leadTime);
  const productUrl =
    typeof result.productDetailUrl === 'string' && result.productDetailUrl.startsWith('https://')
      ? result.productDetailUrl
      : req.productUrl || `https://www.lcsc.com/product-detail/${productCode}.html`;

  return {
    partKey: req.partKey,
    supplierId: 'lcsc',
    sku: result.productCode?.trim() || productCode,
    stockStatus: classifyLcscStock(stockQty, req.quantity),
    ...(stockQty !== undefined ? { stockQty } : {}),
    currency: 'USD',
    unitPriceEur,
    unitPriceUsd,
    priceBreaks: priceBreaks.length > 0 ? priceBreaks : [{ minQty: 1, unitPriceEur, unitPriceUsd }],
    productUrl,
    freshness: 'live',
    fetchedAt,
    providerName: 'LCSC Live API',
    ...(leadTimeParsed !== undefined
      ? { leadTimeDays: Math.max(1, Math.round(leadTimeParsed)) }
      : {}),
  };
}

export class LcscPricingProvider implements SupplierPricingProvider {
  readonly id = 'lcsc';
  readonly label = 'LCSC Live API';
  readonly supportedSuppliers = ['lcsc'] as const;
  readonly requiresApiKey = false;
  readonly browserCorsCompatible = false;

  async fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]> {
    const quotes: SupplierQuote[] = [];
    const eligible = requests.filter((req) => req.supplierId === 'lcsc');

    for (const req of eligible) {
      const code = extractLcscProductCode(req);
      if (!code) continue;

      const url = `https://wmsc.lcsc.com/ftps/wm/product/detail?productCode=${encodeURIComponent(code)}`;
      try {
        const res = await context.httpFetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: context.signal,
        });
        if (!res.ok) continue;
        const json: unknown = await res.json();
        const quote = parseLcscProductPayload(
          json,
          req,
          code,
          context.eurToUsdRate,
          context.now().toISOString(),
        );
        if (quote) {
          quotes.push(quote);
        }
      } catch {
        // Individual LCSC fetch failures degrade cleanly to snapshot/estimated fallback.
      }
    }

    return quotes;
  }
}

export const lcscPricingProvider = new LcscPricingProvider();
