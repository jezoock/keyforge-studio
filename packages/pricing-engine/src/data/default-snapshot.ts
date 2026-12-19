import { PART_CATALOG, type SupplierSkuListing } from '@keyforge/bom-engine';
import { DEFAULT_EUR_TO_USD_RATE, roundUnitPrice } from '../currency.js';
import type { PricingSnapshotFile, StockStatus, SupplierQuote } from '../types.js';

export const DEFAULT_SNAPSHOT_TIMESTAMP = '2026-12-01T00:00:00.000Z';

function inferBaselineStock(listing: SupplierSkuListing): {
  status: StockStatus;
  qty: number;
  leadTimeDays: number;
} {
  switch (listing.availabilityHint) {
    case 'specialty':
      return { status: 'low_stock', qty: 18, leadTimeDays: 5 };
    case 'seasonal':
      return { status: 'backorder', qty: 0, leadTimeDays: 14 };
    default:
      return { status: 'in_stock', qty: 250, leadTimeDays: 3 };
  }
}

export function buildBaselineSnapshot(
  generatedAt: string = DEFAULT_SNAPSHOT_TIMESTAMP,
  eurToUsdRate: number = DEFAULT_EUR_TO_USD_RATE,
): PricingSnapshotFile {
  const quotes: Record<string, Record<string, SupplierQuote>> = {};

  for (const part of PART_CATALOG) {
    const bySupplier: Record<string, SupplierQuote> = {};
    for (const listing of part.listings) {
      const stock = inferBaselineStock(listing);
      const unitPriceEur = roundUnitPrice(listing.estimatedUnitPriceEur);
      const unitPriceUsd = roundUnitPrice(
        listing.estimatedUnitPriceUsd || unitPriceEur * eurToUsdRate,
      );
      const priceBreaks =
        listing.priceBreaks && listing.priceBreaks.length > 0
          ? listing.priceBreaks.map((pb) => ({
              minQty: pb.minQty,
              unitPriceEur: roundUnitPrice(pb.unitPriceEur),
              unitPriceUsd: roundUnitPrice(pb.unitPriceUsd),
            }))
          : [{ minQty: 1, unitPriceEur, unitPriceUsd }];

      bySupplier[listing.supplier] = {
        partKey: part.partKey,
        supplierId: listing.supplier,
        sku: listing.sku,
        stockStatus: stock.status,
        stockQty: stock.qty,
        currency: listing.supplier === 'lcsc' || listing.supplier === 'jlcpcb' ? 'USD' : 'EUR',
        unitPriceEur,
        unitPriceUsd,
        priceBreaks,
        productUrl: listing.productUrl,
        ...(listing.shopifyVariantId ? { shopifyVariantId: listing.shopifyVariantId } : {}),
        freshness: 'snapshot',
        fetchedAt: generatedAt,
        providerName: 'KeyForge Baseline Snapshot',
        leadTimeDays: stock.leadTimeDays,
      };
    }
    quotes[part.partKey] = bySupplier;
  }

  return {
    schemaVersion: 1,
    generatedAt,
    eurToUsdRate,
    quotes,
  };
}

let cachedDefaultSnapshot: PricingSnapshotFile | null = null;

export function getDefaultPricingSnapshot(): PricingSnapshotFile {
  if (!cachedDefaultSnapshot) {
    cachedDefaultSnapshot = buildBaselineSnapshot();
  }
  return cachedDefaultSnapshot;
}
