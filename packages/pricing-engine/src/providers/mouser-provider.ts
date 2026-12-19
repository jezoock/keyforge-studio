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

interface MouserPriceBreakRaw {
  Quantity?: number;
  Price?: string;
  Currency?: string;
}

interface MouserPartRaw {
  MouserPartNumber?: string;
  ManufacturerPartNumber?: string;
  AvailabilityInStock?: string | number | null;
  Availability?: string;
  LeadTime?: string;
  ProductDetailUrl?: string;
  PriceBreaks?: MouserPriceBreakRaw[];
}

interface MouserSearchResponseRaw {
  Errors?: Array<{ Message?: string }>;
  SearchResults?: {
    NumberOfResult?: number;
    Parts?: MouserPartRaw[];
  };
}

function parseMouserPrice(raw: string | undefined): { value?: number; currency?: Currency } {
  if (!raw) return {};
  const trimmed = raw.trim();
  let currency: Currency | undefined;
  if (trimmed.includes('€') || trimmed.toUpperCase().includes('EUR')) {
    currency = 'EUR';
  } else if (trimmed.includes('$') || trimmed.toUpperCase().includes('USD')) {
    currency = 'USD';
  }
  const numericOnly = trimmed.replace(/[^0-9.,]/g, '');
  if (!numericOnly) return { currency };
  const normalized =
    numericOnly.includes(',') && !numericOnly.includes('.')
      ? numericOnly.replace(',', '.')
      : numericOnly.replace(/,/g, '');
  const parsed = Number.parseFloat(normalized);
  return {
    ...(Number.isFinite(parsed) ? { value: parsed } : {}),
    ...(currency ? { currency } : {}),
  };
}

function parseMouserStockQty(part: MouserPartRaw): number | undefined {
  const candidates = [part.AvailabilityInStock, part.Availability];
  for (const cand of candidates) {
    if (typeof cand === 'number' && Number.isFinite(cand)) {
      return Math.max(0, Math.floor(cand));
    }
    if (typeof cand === 'string') {
      const match = /(\d[\d,\s]*)/.exec(cand);
      if (match?.[1]) {
        const cleaned = match[1].replace(/[,\s]/g, '');
        const parsed = Number.parseInt(cleaned, 10);
        if (Number.isFinite(parsed)) {
          return Math.max(0, parsed);
        }
      }
    }
  }
  return undefined;
}

function parseLeadTimeDays(leadTime: string | undefined): number | undefined {
  if (!leadTime) return undefined;
  const weeks = /(\d+)\s*week/i.exec(leadTime);
  if (weeks?.[1]) return Number.parseInt(weeks[1], 10) * 7;
  const days = /(\d+)\s*day/i.exec(leadTime);
  if (days?.[1]) return Number.parseInt(days[1], 10);
  return undefined;
}

export function parseMouserResponse(
  payload: unknown,
  req: QuoteRequest,
  eurToUsdRate: number,
  fetchedAt: string,
): SupplierQuote | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as MouserSearchResponseRaw;
  const parts = raw.SearchResults?.Parts;
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const part = parts[0];
  if (!part) return null;

  const stockQty = parseMouserStockQty(part);
  const availText = (part.Availability ?? '').toLowerCase();
  let stockStatus: StockStatus = 'unknown';
  if (stockQty !== undefined) {
    stockStatus =
      stockQty <= 0
        ? availText.includes('order')
          ? 'backorder'
          : 'out_of_stock'
        : stockQty < Math.max(15, req.quantity)
          ? 'low_stock'
          : 'in_stock';
  } else if (availText.includes('in stock')) {
    stockStatus = 'in_stock';
  } else if (availText.includes('backorder') || availText.includes('on order')) {
    stockStatus = 'backorder';
  } else if (availText.includes('none') || availText.includes('out of stock')) {
    stockStatus = 'out_of_stock';
  }

  let detectedCurrency: Currency = 'EUR';
  const priceBreaks: PriceBreak[] = [];

  if (Array.isArray(part.PriceBreaks)) {
    for (const pb of part.PriceBreaks) {
      if (typeof pb.Quantity !== 'number' || pb.Quantity <= 0) continue;
      const parsed = parseMouserPrice(pb.Price);
      if (parsed.value === undefined) continue;
      const pbCurrency: Currency =
        pb.Currency?.toUpperCase() === 'USD'
          ? 'USD'
          : pb.Currency?.toUpperCase() === 'EUR'
            ? 'EUR'
            : (parsed.currency ?? 'EUR');
      detectedCurrency = pbCurrency;
      const pair = convertMoneyPair(parsed.value, pbCurrency, eurToUsdRate);
      priceBreaks.push({
        minQty: Math.floor(pb.Quantity),
        unitPriceEur: pair.eur,
        unitPriceUsd: pair.usd,
      });
    }
  }

  priceBreaks.sort((a, b) => a.minQty - b.minQty);
  if (priceBreaks.length === 0) return null;

  const base = priceBreaks[0];
  if (!base) return null;

  const leadTimeDays = parseLeadTimeDays(part.LeadTime);

  return {
    partKey: req.partKey,
    supplierId: 'mouser',
    sku: part.MouserPartNumber?.trim() || req.mouser || req.sku,
    stockStatus,
    ...(stockQty !== undefined ? { stockQty } : {}),
    currency: detectedCurrency,
    unitPriceEur: base.unitPriceEur,
    unitPriceUsd: base.unitPriceUsd,
    priceBreaks,
    productUrl:
      typeof part.ProductDetailUrl === 'string' && part.ProductDetailUrl.startsWith('https://')
        ? part.ProductDetailUrl
        : req.productUrl,
    freshness: 'live',
    fetchedAt,
    providerName: 'Mouser Search API v1',
    ...(leadTimeDays !== undefined ? { leadTimeDays } : {}),
  };
}

export class MouserPricingProvider implements SupplierPricingProvider {
  readonly id = 'mouser';
  readonly label = 'Mouser Search API v1';
  readonly supportedSuppliers = ['mouser'] as const;
  readonly requiresApiKey = true;
  readonly browserCorsCompatible = false;

  async fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]> {
    const apiKey = context.credentials.mouserApiKey?.trim();
    if (!apiKey) return [];

    const quotes: SupplierQuote[] = [];
    const eligible = requests.filter((req) => req.supplierId === 'mouser');

    for (const req of eligible) {
      const partNumber = req.mouser?.trim() || req.sku.trim() || req.mpn?.trim();
      if (!partNumber) continue;

      const url = `https://api.mouser.com/api/v1/search/partnumber?apiKey=${encodeURIComponent(apiKey)}`;
      try {
        const res = await context.httpFetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            SearchByPartRequest: {
              mouserPartNumber: partNumber,
              partSearchOptions: 'Exact',
            },
          }),
          signal: context.signal,
        });
        if (!res.ok) continue;
        const json: unknown = await res.json();
        const quote = parseMouserResponse(
          json,
          req,
          context.eurToUsdRate,
          context.now().toISOString(),
        );
        if (quote) {
          quotes.push(quote);
        }
      } catch {
        // Degrade cleanly on individual Mouser query failure.
      }
    }

    return quotes;
  }
}

export const mouserPricingProvider = new MouserPricingProvider();
