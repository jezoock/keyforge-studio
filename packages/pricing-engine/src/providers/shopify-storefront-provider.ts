import { getSupplierMeta, type SupplierId } from '@keyforge/bom-engine';
import type { Currency } from '@keyforge/core-model';
import { convertMoneyPair } from '../currency.js';
import type {
  ProviderExecutionContext,
  QuoteRequest,
  StockStatus,
  SupplierPricingProvider,
  SupplierQuote,
} from '../types.js';

export const SHOPIFY_SUPPLIER_IDS: readonly SupplierId[] = [
  'splitkb',
  'keygem',
  'keycapsss',
  '42keebs',
  'oblotzky',
  'pimoroni',
  'thepihut',
] as const;

interface ShopifyVariantRaw {
  id?: number | string;
  title?: string;
  sku?: string;
  price?: number | string;
  available?: boolean;
  inventory_quantity?: number;
}

interface ShopifyProductRaw {
  handle?: string;
  title?: string;
  url?: string;
  variants?: ShopifyVariantRaw[];
}

interface ShopifyProductResponseRaw {
  product?: ShopifyProductRaw;
}

interface ShopifySuggestProductRaw {
  handle?: string;
  title?: string;
  url?: string;
  price?: string | number;
  price_min?: string | number;
  available?: boolean;
  id?: number | string;
}

interface ShopifySuggestResponseRaw {
  resources?: {
    results?: {
      products?: ShopifySuggestProductRaw[];
    };
  };
}

function parseShopifyPrice(value: unknown, fromCentsHeuristic = false): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (fromCentsHeuristic && Number.isInteger(value) && value >= 100) {
      return value / 100;
    }
    return value;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[^0-9.,]/g, '');
    if (!cleaned) return undefined;
    // Handle comma-decimal strings such as "24,95" when no dot exists.
    const normalized =
      cleaned.includes(',') && !cleaned.includes('.')
        ? cleaned.replace(',', '.')
        : cleaned.replace(/,/g, '');
    const parsed = Number.parseFloat(normalized);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function pickMatchingVariant(
  variants: readonly ShopifyVariantRaw[],
  req: QuoteRequest,
): ShopifyVariantRaw | undefined {
  if (variants.length === 0) return undefined;

  if (req.shopifyVariantId) {
    const exactId = variants.find((v) => String(v.id ?? '') === req.shopifyVariantId);
    if (exactId) return exactId;
  }

  const normalizedSku = req.sku.trim().toLowerCase();
  if (normalizedSku) {
    const exactSku = variants.find((v) => (v.sku ?? '').trim().toLowerCase() === normalizedSku);
    if (exactSku) return exactSku;
  }

  const availableFirst = variants.find((v) => v.available !== false);
  return availableFirst ?? variants[0];
}

function determineStockStatus(
  available: boolean | undefined,
  inventoryQty: number | undefined,
): StockStatus {
  if (typeof inventoryQty === 'number' && Number.isFinite(inventoryQty)) {
    if (inventoryQty <= 0) return 'out_of_stock';
    if (inventoryQty <= 10) return 'low_stock';
    return 'in_stock';
  }
  if (available === true) return 'in_stock';
  if (available === false) return 'out_of_stock';
  return 'unknown';
}

export function parseShopifyProductJson(
  payload: unknown,
  req: QuoteRequest,
  eurToUsdRate: number,
  fetchedAt: string,
  currencyOverride?: Currency,
): SupplierQuote | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as ShopifyProductResponseRaw;
  const product = raw.product;
  if (!product || !Array.isArray(product.variants)) return null;

  const variant = pickMatchingVariant(product.variants, req);
  if (!variant) return null;

  const parsedPrice = parseShopifyPrice(variant.price, false);
  if (parsedPrice === undefined || parsedPrice < 0) return null;

  const supplierMeta = getSupplierMeta(req.supplierId);
  const currency: Currency = currencyOverride ?? supplierMeta.currency;
  const pair = convertMoneyPair(parsedPrice, currency, eurToUsdRate);
  const domain = supplierMeta.shopifyDomain ?? supplierMeta.baseUrl.replace(/^https?:\/\//, '');
  const handle = product.handle ?? req.shopifyHandle;
  const variantIdStr = variant.id !== undefined ? String(variant.id) : req.shopifyVariantId;
  const productUrl = handle
    ? `https://${domain}/products/${encodeURIComponent(handle)}`
    : req.productUrl;

  const inventoryQty =
    typeof variant.inventory_quantity === 'number' && Number.isFinite(variant.inventory_quantity)
      ? Math.max(0, Math.floor(variant.inventory_quantity))
      : undefined;

  return {
    partKey: req.partKey,
    supplierId: req.supplierId,
    sku: variant.sku?.trim() || req.sku,
    stockStatus: determineStockStatus(variant.available, inventoryQty),
    ...(inventoryQty !== undefined ? { stockQty: inventoryQty } : {}),
    currency,
    unitPriceEur: pair.eur,
    unitPriceUsd: pair.usd,
    priceBreaks: [{ minQty: 1, unitPriceEur: pair.eur, unitPriceUsd: pair.usd }],
    productUrl,
    ...(variantIdStr ? { shopifyVariantId: variantIdStr } : {}),
    freshness: 'live',
    fetchedAt,
    providerName: `Shopify (${supplierMeta.name})`,
  };
}

function extractSuggestHandle(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as ShopifySuggestResponseRaw;
  const products = raw.resources?.results?.products;
  if (!Array.isArray(products) || products.length === 0) return null;
  const first = products[0];
  if (!first) return null;
  if (typeof first.handle === 'string' && first.handle.trim().length > 0) {
    return first.handle.trim();
  }
  if (typeof first.url === 'string') {
    const match = /\/products\/([^/?#]+)/.exec(first.url);
    if (match?.[1]) {
      return decodeURIComponent(match[1]);
    }
  }
  return null;
}

export class ShopifyStorefrontProvider implements SupplierPricingProvider {
  readonly id = 'shopify-storefront';
  readonly label = 'Shopify Storefront API';
  readonly supportedSuppliers = SHOPIFY_SUPPLIER_IDS;
  readonly requiresApiKey = false;
  readonly browserCorsCompatible = false;

  async fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]> {
    const quotes: SupplierQuote[] = [];
    const supported = new Set<SupplierId>(SHOPIFY_SUPPLIER_IDS);

    for (const req of requests) {
      if (!supported.has(req.supplierId)) continue;
      const meta = getSupplierMeta(req.supplierId);
      const domain = meta.shopifyDomain;
      if (!domain) continue;

      let handle = req.shopifyHandle?.trim() || null;

      try {
        // Attempt direct product handle JSON first when known.
        if (handle) {
          const directUrl = `https://${domain}/products/${encodeURIComponent(handle)}.json`;
          const res = await context.httpFetch(directUrl, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: context.signal,
          });
          if (res.ok) {
            const json: unknown = await res.json();
            const parsed = parseShopifyProductJson(
              json,
              req,
              context.eurToUsdRate,
              context.now().toISOString(),
            );
            if (parsed) {
              quotes.push(parsed);
              continue;
            }
          }
          handle = null;
        }

        // Fall back to Shopify predictive search to discover handle by SKU or MPN.
        const searchTerm = req.mpn?.trim() || req.sku.trim();
        if (!searchTerm) continue;

        const suggestUrl = `https://${domain}/search/suggest.json?q=${encodeURIComponent(searchTerm)}&resources[type]=product&resources[limit]=3`;
        const suggestRes = await context.httpFetch(suggestUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: context.signal,
        });
        if (!suggestRes.ok) continue;
        const suggestJson: unknown = await suggestRes.json();
        const discoveredHandle = extractSuggestHandle(suggestJson);
        if (!discoveredHandle) continue;

        const productRes = await context.httpFetch(
          `https://${domain}/products/${encodeURIComponent(discoveredHandle)}.json`,
          {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: context.signal,
          },
        );
        if (!productRes.ok) continue;
        const productJson: unknown = await productRes.json();
        const parsed = parseShopifyProductJson(
          productJson,
          { ...req, shopifyHandle: discoveredHandle },
          context.eurToUsdRate,
          context.now().toISOString(),
        );
        if (parsed) {
          quotes.push(parsed);
        }
      } catch {
        // Storefront lookup failures degrade gracefully to snapshot/estimated quotes.
      }
    }

    return quotes;
  }
}

export const shopifyStorefrontProvider = new ShopifyStorefrontProvider();
