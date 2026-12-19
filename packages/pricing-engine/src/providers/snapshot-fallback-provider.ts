import { getSupplierMeta, SUPPLIER_DIRECTORY } from '@keyforge/bom-engine';
import { convertEurToUsd, roundUnitPrice } from '../currency.js';
import { getDefaultPricingSnapshot } from '../data/default-snapshot.js';
import type {
  PricingSnapshotFile,
  ProviderExecutionContext,
  QuoteRequest,
  SupplierPricingProvider,
  SupplierQuote,
} from '../types.js';

const ALL_SUPPLIER_IDS = SUPPLIER_DIRECTORY.map((s) => s.id);

export function isValidPricingSnapshot(value: unknown): value is PricingSnapshotFile {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PricingSnapshotFile>;
  return (
    candidate.schemaVersion === 1 &&
    typeof candidate.generatedAt === 'string' &&
    typeof candidate.quotes === 'object' &&
    candidate.quotes !== null
  );
}

export function createEstimatedQuoteFromRequest(
  req: QuoteRequest,
  eurToUsdRate: number,
  fetchedAt: string,
): SupplierQuote {
  const listing = req.fallbackListing;
  const meta = getSupplierMeta(req.supplierId);
  const unitPriceEur = roundUnitPrice(listing?.estimatedUnitPriceEur ?? 0);
  const unitPriceUsd = roundUnitPrice(
    listing?.estimatedUnitPriceUsd ?? convertEurToUsd(unitPriceEur, eurToUsdRate),
  );
  const priceBreaks =
    listing?.priceBreaks && listing.priceBreaks.length > 0
      ? listing.priceBreaks.map((pb) => ({
          minQty: pb.minQty,
          unitPriceEur: roundUnitPrice(pb.unitPriceEur),
          unitPriceUsd: roundUnitPrice(pb.unitPriceUsd),
        }))
      : [{ minQty: 1, unitPriceEur, unitPriceUsd }];

  return {
    partKey: req.partKey,
    supplierId: req.supplierId,
    sku: listing?.sku ?? req.sku,
    stockStatus:
      listing?.availabilityHint === 'seasonal'
        ? 'backorder'
        : listing?.availabilityHint === 'specialty'
          ? 'low_stock'
          : 'in_stock',
    currency: meta.currency,
    unitPriceEur,
    unitPriceUsd,
    priceBreaks,
    productUrl: listing?.productUrl ?? req.productUrl,
    ...(listing?.shopifyVariantId ? { shopifyVariantId: listing.shopifyVariantId } : {}),
    freshness: 'estimated',
    fetchedAt,
    providerName: 'KeyForge Catalog Estimate',
  };
}

export class SnapshotFallbackProvider implements SupplierPricingProvider {
  readonly id = 'snapshot-fallback';
  readonly label = 'Snapshot & Catalog Fallback';
  readonly supportedSuppliers = ALL_SUPPLIER_IDS;
  readonly requiresApiKey = false;
  readonly browserCorsCompatible = true;

  private loadedRemoteSnapshots = new Map<string, PricingSnapshotFile>();

  clearSnapshotCache(): void {
    this.loadedRemoteSnapshots.clear();
  }

  private async resolveSnapshot(context: ProviderExecutionContext): Promise<PricingSnapshotFile> {
    if (context.snapshotData && isValidPricingSnapshot(context.snapshotData)) {
      return context.snapshotData;
    }

    if (context.snapshotUrl) {
      const cached = this.loadedRemoteSnapshots.get(context.snapshotUrl);
      if (cached) return cached;

      try {
        const res = await context.httpFetch(context.snapshotUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: context.signal,
        });
        if (res.ok) {
          const json: unknown = await res.json();
          if (isValidPricingSnapshot(json)) {
            this.loadedRemoteSnapshots.set(context.snapshotUrl, json);
            return json;
          }
        }
      } catch {
        // Fall through cleanly to bundled baseline snapshot.
      }
    }

    return getDefaultPricingSnapshot();
  }

  async fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]> {
    const snapshot = await this.resolveSnapshot(context);
    const nowIso = context.now().toISOString();
    const quotes: SupplierQuote[] = [];

    for (const req of requests) {
      const snapEntry = snapshot.quotes[req.partKey]?.[req.supplierId];
      if (snapEntry) {
        quotes.push({
          ...snapEntry,
          partKey: req.partKey,
          supplierId: req.supplierId,
          freshness: snapEntry.freshness === 'live' ? 'snapshot' : snapEntry.freshness,
          fetchedAt: snapEntry.fetchedAt || snapshot.generatedAt,
          providerName: snapEntry.providerName || 'Weekly Price Snapshot',
          ...(!snapEntry.shopifyVariantId && req.shopifyVariantId
            ? { shopifyVariantId: req.shopifyVariantId }
            : {}),
        });
      } else {
        quotes.push(createEstimatedQuoteFromRequest(req, context.eurToUsdRate, nowIso));
      }
    }

    return quotes;
  }
}

export const snapshotFallbackProvider = new SnapshotFallbackProvider();
