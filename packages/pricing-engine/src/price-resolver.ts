import {
  type BomCalculationResult,
  type BomCategorySummary,
  type BomLineItem,
  type BomSupplierSummary,
  getCatalogPart,
  getSupplierMeta,
  type SupplierId,
} from '@keyforge/bom-engine';
import type { BomCategory, Currency, SourcingStrategy } from '@keyforge/core-model';
import { getPlatformBridge, type PlatformRuntime } from '@keyforge/platform';
import {
  convertEurToUsd,
  DEFAULT_EUR_TO_USD_RATE,
  normalizeExchangeRate,
  resolvePriceForQuantity,
  roundMoney,
  roundUnitPrice,
} from './currency.js';
import { DEFAULT_PRICING_PROVIDERS } from './providers/index.js';
import {
  createEstimatedQuoteFromRequest,
  snapshotFallbackProvider,
} from './providers/snapshot-fallback-provider.js';
import type {
  FreshnessSummary,
  HttpFetchFn,
  PriceFreshness,
  PricingSnapshotFile,
  ProviderErrorSummary,
  ProviderExecutionContext,
  QuoteRequest,
  ResolvedBomLine,
  ResolvedBomResult,
  StockStatus,
  StockSummary,
  SupplierApiCredentials,
  SupplierPricingProvider,
  SupplierQuote,
} from './types.js';

export const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_CONCURRENCY = 4;

const CATEGORY_ORDER: readonly BomCategory[] = [
  'controller',
  'switches',
  'diodes',
  'stabilizers',
  'keycaps',
  'peripherals',
  'power',
  'sbc',
  'pcb',
  'plate',
  'case',
  'fasteners',
  'other',
];

const CATEGORY_RANK = new Map<BomCategory, number>(CATEGORY_ORDER.map((cat, idx) => [cat, idx]));

interface CacheEntry {
  quote: SupplierQuote;
  cachedAtMs: number;
  expiresAtMs: number;
  fromLiveProvider: boolean;
}

export interface PriceCacheStats {
  entries: number;
  liveEntries: number;
  snapshotEntries: number;
  estimatedEntries: number;
  ttlMs: number;
}

export interface ResolveBomOptions {
  providers?: readonly SupplierPricingProvider[];
  credentials?: SupplierApiCredentials;
  eurToUsdRate?: number;
  ttlMs?: number;
  forceRefresh?: boolean;
  concurrency?: number;
  runtime?: PlatformRuntime;
  httpFetch?: HttpFetchFn;
  snapshotData?: PricingSnapshotFile;
  snapshotUrl?: string;
  allowNonCorsInBrowser?: boolean;
  strategy?: SourcingStrategy;
  now?: () => Date;
  signal?: AbortSignal;
}

function makeCacheKey(partKey: string, supplierId: SupplierId): string {
  return `${partKey}::${supplierId}`;
}

export function isStockAvailable(status: StockStatus): boolean {
  return status === 'in_stock' || status === 'low_stock';
}

export function getStockRank(status: StockStatus): number {
  switch (status) {
    case 'in_stock':
      return 0;
    case 'low_stock':
      return 1;
    case 'unknown':
      return 2;
    case 'backorder':
      return 3;
    case 'out_of_stock':
      return 4;
  }
}

export function computeSummariesAndTotals(
  activeItems: readonly ResolvedBomLine[],
  currency: Currency,
  includeShippingEstimate: boolean,
  eurToUsdRate: number,
): {
  categorySummaries: BomCategorySummary[];
  supplierSummaries: BomSupplierSummary[];
  freshnessSummary: FreshnessSummary;
  stockSummary: StockSummary;
  totals: ResolvedBomResult['totals'];
  uniqueSuppliers: number;
} {
  const rate = normalizeExchangeRate(eurToUsdRate);
  const categoryMap = new Map<BomCategory, BomCategorySummary>();
  const supplierMap = new Map<string, BomSupplierSummary>();

  let liveCount = 0;
  let snapshotCount = 0;
  let estimatedCount = 0;
  let latestFetchedAt = '';

  let inStockCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let backorderCount = 0;
  let unknownCount = 0;

  for (const item of activeItems) {
    if (item.freshness === 'live') liveCount += 1;
    else if (item.freshness === 'snapshot') snapshotCount += 1;
    else estimatedCount += 1;

    if (item.fetchedAt > latestFetchedAt) {
      latestFetchedAt = item.fetchedAt;
    }

    switch (item.stockStatus) {
      case 'in_stock':
        inStockCount += 1;
        break;
      case 'low_stock':
        lowStockCount += 1;
        break;
      case 'out_of_stock':
        outOfStockCount += 1;
        break;
      case 'backorder':
        backorderCount += 1;
        break;
      default:
        unknownCount += 1;
        break;
    }

    const existingCat = categoryMap.get(item.category);
    if (existingCat) {
      existingCat.itemCount += 1;
      existingCat.totalUnits += item.orderQty;
      existingCat.subtotalEur = roundMoney(existingCat.subtotalEur + item.lineTotalEur);
      existingCat.subtotalUsd = roundMoney(existingCat.subtotalUsd + item.lineTotalUsd);
      existingCat.subtotal = currency === 'EUR' ? existingCat.subtotalEur : existingCat.subtotalUsd;
    } else {
      categoryMap.set(item.category, {
        category: item.category,
        itemCount: 1,
        totalUnits: item.orderQty,
        subtotalEur: item.lineTotalEur,
        subtotalUsd: item.lineTotalUsd,
        subtotal: currency === 'EUR' ? item.lineTotalEur : item.lineTotalUsd,
      });
    }

    if (item.orderQty <= 0) continue;
    const supKey = item.selectedSupplierId ?? `custom:${item.selectedSupplier}`;
    const meta = item.selectedSupplierId ? getSupplierMeta(item.selectedSupplierId) : undefined;
    const existingSup = supplierMap.get(supKey);
    if (existingSup) {
      existingSup.itemCount += 1;
      existingSup.totalUnits += item.orderQty;
      existingSup.subtotalEur = roundMoney(existingSup.subtotalEur + item.lineTotalEur);
      existingSup.subtotalUsd = roundMoney(existingSup.subtotalUsd + item.lineTotalUsd);
    } else {
      supplierMap.set(supKey, {
        ...(item.selectedSupplierId ? { supplierId: item.selectedSupplierId } : {}),
        supplierName: meta?.name ?? item.selectedSupplier,
        itemCount: 1,
        totalUnits: item.orderQty,
        subtotalEur: item.lineTotalEur,
        subtotalUsd: item.lineTotalUsd,
        estimatedShippingEur: 0,
        estimatedShippingUsd: 0,
        freeShippingApplied: false,
        supportsShopifyCart: meta?.supportsShopifyCart ?? false,
        ...(meta?.shopifyDomain ? { shopifyDomain: meta.shopifyDomain } : {}),
      });
    }
  }

  let estimatedShippingEur = 0;
  for (const summary of supplierMap.values()) {
    if (!includeShippingEstimate || !summary.supplierId || summary.subtotalEur <= 0) {
      summary.estimatedShippingEur = 0;
      summary.estimatedShippingUsd = 0;
      summary.freeShippingApplied = false;
      continue;
    }
    const meta = getSupplierMeta(summary.supplierId);
    const free =
      meta.freeShippingThresholdEur !== undefined &&
      summary.subtotalEur >= meta.freeShippingThresholdEur;
    summary.freeShippingApplied = free;
    summary.estimatedShippingEur = free ? 0 : meta.estimatedShippingEur;
    summary.estimatedShippingUsd = roundMoney(summary.estimatedShippingEur * rate);
    estimatedShippingEur = roundMoney(estimatedShippingEur + summary.estimatedShippingEur);
  }

  const categorySummaries = [...categoryMap.values()].sort(
    (a, b) => (CATEGORY_RANK.get(a.category) ?? 99) - (CATEGORY_RANK.get(b.category) ?? 99),
  );
  const supplierSummaries = [...supplierMap.values()].sort((a, b) =>
    a.supplierName.localeCompare(b.supplierName),
  );

  const partsSubtotalEur = roundMoney(activeItems.reduce((sum, i) => sum + i.lineTotalEur, 0));
  const partsSubtotalUsd = roundMoney(activeItems.reduce((sum, i) => sum + i.lineTotalUsd, 0));
  const estimatedShippingUsd = roundMoney(estimatedShippingEur * rate);
  const grandTotalEur = roundMoney(partsSubtotalEur + estimatedShippingEur);
  const grandTotalUsd = roundMoney(partsSubtotalUsd + estimatedShippingUsd);

  const overallFreshness: PriceFreshness =
    liveCount > 0 && liveCount >= snapshotCount && liveCount >= estimatedCount
      ? 'live'
      : snapshotCount > 0
        ? 'snapshot'
        : 'estimated';

  return {
    categorySummaries,
    supplierSummaries,
    freshnessSummary: {
      liveCount,
      snapshotCount,
      estimatedCount,
      overallFreshness,
      lastUpdatedAt: latestFetchedAt || new Date().toISOString(),
    },
    stockSummary: {
      inStockCount,
      lowStockCount,
      outOfStockCount,
      backorderCount,
      unknownCount,
    },
    totals: {
      partsSubtotalEur,
      partsSubtotalUsd,
      estimatedShippingEur,
      estimatedShippingUsd,
      grandTotalEur,
      grandTotalUsd,
      partsSubtotal: currency === 'EUR' ? partsSubtotalEur : partsSubtotalUsd,
      estimatedShipping: currency === 'EUR' ? estimatedShippingEur : estimatedShippingUsd,
      grandTotal: currency === 'EUR' ? grandTotalEur : grandTotalUsd,
    },
    uniqueSuppliers: supplierSummaries.length,
  };
}

function hasCredentialsForProvider(
  provider: SupplierPricingProvider,
  credentials: SupplierApiCredentials,
): boolean {
  if (!provider.requiresApiKey) return true;
  switch (provider.id) {
    case 'mouser':
      return Boolean(credentials.mouserApiKey?.trim());
    case 'digikey':
      return Boolean(
        credentials.digikeyClientId?.trim() && credentials.digikeyClientSecret?.trim(),
      );
    case 'tme':
      return Boolean(credentials.tmeToken?.trim() && credentials.tmeSecret?.trim());
    case 'nexar-octopart':
      return Boolean(credentials.nexarClientId?.trim() && credentials.nexarClientSecret?.trim());
    default:
      return true;
  }
}

function buildQuoteRequests(line: BomLineItem): QuoteRequest[] {
  const catalogPart = getCatalogPart(line.partKey);
  const requests: QuoteRequest[] = [];
  const seen = new Set<SupplierId>();

  for (const listing of line.availableListings) {
    if (seen.has(listing.supplier)) continue;
    seen.add(listing.supplier);
    requests.push({
      partKey: line.partKey,
      supplierId: listing.supplier,
      sku: listing.sku,
      quantity: Math.max(1, line.orderQty),
      ...((line.mpn ?? catalogPart?.mpn) ? { mpn: line.mpn ?? catalogPart?.mpn } : {}),
      ...((line.lcsc ?? catalogPart?.lcsc) ? { lcsc: line.lcsc ?? catalogPart?.lcsc } : {}),
      ...(catalogPart?.mouser ? { mouser: catalogPart.mouser } : {}),
      ...(catalogPart?.digikey ? { digikey: catalogPart.digikey } : {}),
      ...(catalogPart?.tme ? { tme: catalogPart.tme } : {}),
      ...(listing.shopifyHandle ? { shopifyHandle: listing.shopifyHandle } : {}),
      ...(listing.shopifyVariantId ? { shopifyVariantId: listing.shopifyVariantId } : {}),
      productUrl: listing.productUrl,
      fallbackListing: listing,
    });
  }

  if (line.selectedSupplierId && !seen.has(line.selectedSupplierId)) {
    requests.push({
      partKey: line.partKey,
      supplierId: line.selectedSupplierId,
      sku: line.sku,
      quantity: Math.max(1, line.orderQty),
      ...(line.mpn ? { mpn: line.mpn } : {}),
      ...(line.lcsc ? { lcsc: line.lcsc } : {}),
      productUrl: line.productUrl,
    });
  }

  return requests;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const maxWorkers = Math.max(1, Math.min(limit, items.length));
  let index = 0;

  const workers = Array.from({ length: maxWorkers }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      if (current !== undefined) {
        await worker(current);
      }
    }
  });

  await Promise.all(workers);
}

export function applyQuoteToLine(
  line: BomLineItem,
  selectedQuote: SupplierQuote | undefined,
  offers: SupplierQuote[],
  currency: Currency,
  eurToUsdRate: number,
): ResolvedBomLine {
  const rate = normalizeExchangeRate(eurToUsdRate);

  if (!selectedQuote || line.custom) {
    const unitPriceEur = roundUnitPrice(line.unitPriceEur);
    const unitPriceUsd = roundUnitPrice(line.unitPriceUsd || convertEurToUsd(unitPriceEur, rate));
    const lineTotalEur = roundMoney(unitPriceEur * line.orderQty);
    const lineTotalUsd = roundMoney(unitPriceUsd * line.orderQty);
    return {
      ...line,
      unitPriceEur,
      unitPriceUsd,
      lineTotalEur,
      lineTotalUsd,
      currency,
      unitPrice: currency === 'EUR' ? unitPriceEur : unitPriceUsd,
      lineTotal: currency === 'EUR' ? lineTotalEur : lineTotalUsd,
      stockStatus: selectedQuote?.stockStatus ?? 'unknown',
      ...(selectedQuote?.stockQty !== undefined ? { stockQty: selectedQuote.stockQty } : {}),
      freshness: selectedQuote?.freshness ?? 'estimated',
      fetchedAt: selectedQuote?.fetchedAt ?? new Date().toISOString(),
      providerName: selectedQuote?.providerName ?? (line.custom ? 'Custom Line' : 'Catalog'),
      ...(selectedQuote?.leadTimeDays !== undefined
        ? { leadTimeDays: selectedQuote.leadTimeDays }
        : {}),
      ...(selectedQuote?.shopifyVariantId
        ? { shopifyVariantId: selectedQuote.shopifyVariantId }
        : {}),
      offers,
      ...(selectedQuote ? { selectedQuote } : {}),
    };
  }

  const meta = getSupplierMeta(selectedQuote.supplierId);
  const priced = resolvePriceForQuantity(
    selectedQuote.unitPriceEur,
    selectedQuote.unitPriceUsd,
    selectedQuote.priceBreaks,
    line.orderQty,
  );
  const lineTotalEur = roundMoney(priced.unitPriceEur * line.orderQty);
  const lineTotalUsd = roundMoney(priced.unitPriceUsd * line.orderQty);

  return {
    ...line,
    selectedSupplierId: selectedQuote.supplierId,
    selectedSupplier: meta.name,
    sku: selectedQuote.sku || line.sku,
    productUrl: selectedQuote.productUrl || line.productUrl,
    unitPriceEur: priced.unitPriceEur,
    unitPriceUsd: priced.unitPriceUsd,
    lineTotalEur,
    lineTotalUsd,
    currency,
    unitPrice: currency === 'EUR' ? priced.unitPriceEur : priced.unitPriceUsd,
    lineTotal: currency === 'EUR' ? lineTotalEur : lineTotalUsd,
    stockStatus: selectedQuote.stockStatus,
    ...(selectedQuote.stockQty !== undefined ? { stockQty: selectedQuote.stockQty } : {}),
    freshness: selectedQuote.freshness,
    fetchedAt: selectedQuote.fetchedAt,
    providerName: selectedQuote.providerName,
    ...(selectedQuote.leadTimeDays !== undefined
      ? { leadTimeDays: selectedQuote.leadTimeDays }
      : {}),
    ...(selectedQuote.shopifyVariantId ? { shopifyVariantId: selectedQuote.shopifyVariantId } : {}),
    ...(priced.appliedPriceBreak ? { appliedPriceBreak: priced.appliedPriceBreak } : {}),
    offers,
    selectedQuote,
  };
}

export class PriceResolver {
  private cache = new Map<string, CacheEntry>();
  private defaultTtlMs: number;

  constructor(ttlMs: number = DEFAULT_CACHE_TTL_MS) {
    this.defaultTtlMs = ttlMs;
  }

  clearCache(): void {
    this.cache.clear();
  }

  getCacheStats(): PriceCacheStats {
    let liveEntries = 0;
    let snapshotEntries = 0;
    let estimatedEntries = 0;
    for (const entry of this.cache.values()) {
      if (entry.quote.freshness === 'live') liveEntries += 1;
      else if (entry.quote.freshness === 'snapshot') snapshotEntries += 1;
      else estimatedEntries += 1;
    }
    return {
      entries: this.cache.size,
      liveEntries,
      snapshotEntries,
      estimatedEntries,
      ttlMs: this.defaultTtlMs,
    };
  }

  async resolveBomPricing(
    bom: BomCalculationResult,
    options: ResolveBomOptions = {},
  ): Promise<ResolvedBomResult> {
    const bridge = getPlatformBridge();
    const runtime: PlatformRuntime = options.runtime ?? bridge.runtime;
    const httpFetch: HttpFetchFn =
      options.httpFetch ??
      (runtime === 'tauri' && bridge.pricingHttpFetch
        ? (url, init) => bridge.pricingHttpFetch?.(url, init) ?? bridge.httpFetch(url, init)
        : (url, init) => bridge.httpFetch(url, init));
    const now = options.now ?? (() => new Date());
    const nowMs = now().getTime();
    const ttlMs = options.ttlMs ?? this.defaultTtlMs;
    const eurToUsdRate = normalizeExchangeRate(options.eurToUsdRate ?? DEFAULT_EUR_TO_USD_RATE);
    const credentials = options.credentials ?? {};
    const providers = options.providers ?? DEFAULT_PRICING_PROVIDERS;
    const forceRefresh = options.forceRefresh ?? false;
    const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    const strategy: SourcingStrategy = options.strategy ?? 'lowest-unit-cost';

    const allLines = [...bom.items, ...bom.excludedItems];
    const requestMap = new Map<string, QuoteRequest>();

    for (const line of allLines) {
      for (const req of buildQuoteRequests(line)) {
        const key = makeCacheKey(req.partKey, req.supplierId);
        if (!requestMap.has(key)) {
          requestMap.set(key, req);
        }
      }
    }

    const activeProviders = providers.filter((provider) => {
      if (provider.id === 'snapshot-fallback') return false;
      if (!hasCredentialsForProvider(provider, credentials)) return false;
      if (runtime === 'web' && !options.allowNonCorsInBrowser && !provider.browserCorsCompatible) {
        return false;
      }
      return true;
    });

    const fallbackProviders = providers.filter((p) => p.id === 'snapshot-fallback');
    const resolvedFallbackProvider = fallbackProviders[0] ?? snapshotFallbackProvider;

    const liveQuotesByKey = new Map<string, SupplierQuote>();
    const pendingRequests: QuoteRequest[] = [];
    let cacheHitCount = 0;
    let cacheMissCount = 0;

    for (const [key, req] of requestMap.entries()) {
      const cached = this.cache.get(key);
      const canServeFromCache =
        !forceRefresh &&
        cached !== undefined &&
        cached.expiresAtMs > nowMs &&
        (cached.fromLiveProvider ||
          !activeProviders.some((p) => p.supportedSuppliers.includes(req.supplierId)));

      if (canServeFromCache && cached) {
        liveQuotesByKey.set(key, cached.quote);
        cacheHitCount += 1;
      } else {
        pendingRequests.push(req);
        cacheMissCount += 1;
      }
    }

    const providerErrors: ProviderErrorSummary[] = [];
    const context: ProviderExecutionContext = {
      httpFetch,
      credentials,
      eurToUsdRate,
      runtime,
      now,
      ...(options.snapshotData ? { snapshotData: options.snapshotData } : {}),
      ...(options.snapshotUrl ? { snapshotUrl: options.snapshotUrl } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    };

    // 1. Run eligible live providers in parallel with bounded concurrency.
    if (pendingRequests.length > 0 && activeProviders.length > 0) {
      await runWithConcurrency(activeProviders, concurrency, async (provider) => {
        const supported = new Set<SupplierId>(provider.supportedSuppliers);
        const matchingReqs = pendingRequests.filter((req) => supported.has(req.supplierId));
        if (matchingReqs.length === 0) return;

        try {
          const quotes = await provider.fetchQuotes(matchingReqs, context);
          for (const quote of quotes) {
            const key = makeCacheKey(quote.partKey, quote.supplierId);
            const existing = liveQuotesByKey.get(key);
            // Prefer fresh 'live' quotes over non-live quotes.
            if (!existing || (quote.freshness === 'live' && existing.freshness !== 'live')) {
              liveQuotesByKey.set(key, quote);
              this.cache.set(key, {
                quote,
                cachedAtMs: nowMs,
                expiresAtMs: nowMs + ttlMs,
                fromLiveProvider: quote.freshness === 'live',
              });
            }
          }
        } catch (err) {
          providerErrors.push({
            providerId: provider.id,
            providerLabel: provider.label,
            message: err instanceof Error ? err.message : String(err),
            partKeys: [...new Set(matchingReqs.map((r) => r.partKey))],
          });
        }
      });
    }

    // 2. Fill all remaining misses via snapshot -> catalog estimated fallback.
    const stillMissing = pendingRequests.filter(
      (req) => !liveQuotesByKey.has(makeCacheKey(req.partKey, req.supplierId)),
    );
    if (stillMissing.length > 0) {
      try {
        const fallbackQuotes = await resolvedFallbackProvider.fetchQuotes(stillMissing, context);
        for (const quote of fallbackQuotes) {
          const key = makeCacheKey(quote.partKey, quote.supplierId);
          if (!liveQuotesByKey.has(key)) {
            liveQuotesByKey.set(key, quote);
            this.cache.set(key, {
              quote,
              cachedAtMs: nowMs,
              expiresAtMs: nowMs + ttlMs,
              fromLiveProvider: false,
            });
          }
        }
      } catch (err) {
        providerErrors.push({
          providerId: resolvedFallbackProvider.id,
          providerLabel: resolvedFallbackProvider.label,
          message: err instanceof Error ? err.message : String(err),
        });
      }

      // Guarantee every request has an estimated quote even if custom snapshot provider threw.
      const fallbackNowIso = now().toISOString();
      for (const req of stillMissing) {
        const key = makeCacheKey(req.partKey, req.supplierId);
        if (!liveQuotesByKey.has(key)) {
          const estimated = createEstimatedQuoteFromRequest(req, eurToUsdRate, fallbackNowIso);
          liveQuotesByKey.set(key, estimated);
        }
      }
    }

    const resolveLine = (line: BomLineItem): ResolvedBomLine => {
      const offers: SupplierQuote[] = [];
      const seenSuppliers = new Set<SupplierId>();
      for (const listing of line.availableListings) {
        if (seenSuppliers.has(listing.supplier)) continue;
        seenSuppliers.add(listing.supplier);
        const quote = liveQuotesByKey.get(makeCacheKey(line.partKey, listing.supplier));
        if (quote) offers.push(quote);
      }
      if (line.selectedSupplierId && !seenSuppliers.has(line.selectedSupplierId)) {
        const q = liveQuotesByKey.get(makeCacheKey(line.partKey, line.selectedSupplierId));
        if (q) offers.push(q);
      }

      const selectedQuote = line.selectedSupplierId
        ? offers.find((o) => o.supplierId === line.selectedSupplierId)
        : offers[0];

      return applyQuoteToLine(line, selectedQuote, offers, bom.currency, eurToUsdRate);
    };

    const resolvedActive = bom.items.map(resolveLine);
    const resolvedExcluded = bom.excludedItems.map(resolveLine);
    const summaries = computeSummariesAndTotals(
      resolvedActive,
      bom.currency,
      bom.includeShippingEstimate,
      eurToUsdRate,
    );

    const snapshotGeneratedAt = options.snapshotData?.generatedAt;

    return {
      ...bom,
      items: resolvedActive,
      excludedItems: resolvedExcluded,
      categorySummaries: summaries.categorySummaries,
      supplierSummaries: summaries.supplierSummaries,
      stats: {
        ...bom.stats,
        uniqueSuppliers: summaries.uniqueSuppliers,
      },
      totals: summaries.totals,
      strategy,
      eurToUsdRate,
      freshnessSummary: {
        ...summaries.freshnessSummary,
        ...(snapshotGeneratedAt ? { snapshotGeneratedAt } : {}),
      },
      stockSummary: summaries.stockSummary,
      providerErrors,
      cacheHitCount,
      cacheMissCount,
    };
  }
}

const defaultPriceResolver = new PriceResolver(DEFAULT_CACHE_TTL_MS);

export function resolveBomPricing(
  bom: BomCalculationResult,
  options?: ResolveBomOptions,
): Promise<ResolvedBomResult> {
  return defaultPriceResolver.resolveBomPricing(bom, options);
}

export function clearPriceCache(): void {
  defaultPriceResolver.clearCache();
}

export function getPriceCacheStats(): PriceCacheStats {
  return defaultPriceResolver.getCacheStats();
}
