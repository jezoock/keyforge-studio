import type {
  BomCalculationResult,
  BomCategorySummary,
  BomLineItem,
  BomSupplierSummary,
  PriceBreak,
  SupplierId,
  SupplierSkuListing,
} from '@keyforge/bom-engine';
import type { Currency, SourcingStrategy } from '@keyforge/core-model';
import type { PlatformRuntime } from '@keyforge/platform';

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock' | 'backorder' | 'unknown';

export type PriceFreshness = 'live' | 'snapshot' | 'estimated';

export interface SupplierApiCredentials {
  mouserApiKey?: string;
  digikeyClientId?: string;
  digikeyClientSecret?: string;
  tmeToken?: string;
  tmeSecret?: string;
  nexarClientId?: string;
  nexarClientSecret?: string;
}

export interface SupplierQuote {
  partKey: string;
  supplierId: SupplierId;
  sku: string;
  stockStatus: StockStatus;
  stockQty?: number;
  currency: Currency;
  unitPriceEur: number;
  unitPriceUsd: number;
  priceBreaks: readonly PriceBreak[];
  productUrl: string;
  shopifyVariantId?: string;
  freshness: PriceFreshness;
  fetchedAt: string;
  providerName: string;
  leadTimeDays?: number;
  error?: string;
}

export interface PricingSnapshotFile {
  schemaVersion: 1;
  generatedAt: string;
  eurToUsdRate: number;
  quotes: Record<string, Record<string, SupplierQuote>>;
}

export interface QuoteRequest {
  partKey: string;
  supplierId: SupplierId;
  sku: string;
  quantity: number;
  mpn?: string;
  lcsc?: string;
  mouser?: string;
  digikey?: string;
  tme?: string;
  shopifyHandle?: string;
  shopifyVariantId?: string;
  productUrl: string;
  fallbackListing?: SupplierSkuListing;
}

export type HttpFetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface ProviderExecutionContext {
  httpFetch: HttpFetchFn;
  credentials: SupplierApiCredentials;
  eurToUsdRate: number;
  runtime: PlatformRuntime;
  now: () => Date;
  snapshotData?: PricingSnapshotFile;
  snapshotUrl?: string;
  signal?: AbortSignal;
}

export interface SupplierPricingProvider {
  readonly id: string;
  readonly label: string;
  readonly supportedSuppliers: readonly SupplierId[];
  readonly requiresApiKey: boolean;
  readonly browserCorsCompatible: boolean;
  fetchQuotes(
    requests: readonly QuoteRequest[],
    context: ProviderExecutionContext,
  ): Promise<SupplierQuote[]>;
}

export interface ProviderErrorSummary {
  providerId: string;
  providerLabel: string;
  message: string;
  partKeys?: string[];
}

export interface FreshnessSummary {
  liveCount: number;
  snapshotCount: number;
  estimatedCount: number;
  overallFreshness: PriceFreshness;
  lastUpdatedAt: string;
  snapshotGeneratedAt?: string;
}

export interface StockSummary {
  inStockCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  backorderCount: number;
  unknownCount: number;
}

export interface ResolvedBomLine extends BomLineItem {
  stockStatus: StockStatus;
  stockQty?: number;
  freshness: PriceFreshness;
  fetchedAt: string;
  providerName: string;
  leadTimeDays?: number;
  shopifyVariantId?: string;
  appliedPriceBreak?: PriceBreak;
  offers: SupplierQuote[];
  selectedQuote?: SupplierQuote;
}

export interface ResolvedBomResult extends Omit<BomCalculationResult, 'items' | 'excludedItems'> {
  items: ResolvedBomLine[];
  excludedItems: ResolvedBomLine[];
  strategy: SourcingStrategy;
  eurToUsdRate: number;
  freshnessSummary: FreshnessSummary;
  stockSummary: StockSummary;
  providerErrors: ProviderErrorSummary[];
  cacheHitCount: number;
  cacheMissCount: number;
}

export interface StrategyLineAssignment {
  partKey: string;
  supplierId?: SupplierId;
  supplierName: string;
  sku: string;
  unitPriceEur: number;
  unitPriceUsd: number;
  lineTotalEur: number;
  lineTotalUsd: number;
  stockStatus: StockStatus;
  freshness: PriceFreshness;
  overridden: boolean;
}

export interface StrategyEvaluation {
  strategy: SourcingStrategy;
  label: string;
  description: string;
  partsSubtotalEur: number;
  partsSubtotalUsd: number;
  shippingEur: number;
  shippingUsd: number;
  totalEur: number;
  totalUsd: number;
  vendorCount: number;
  inStockLineCount: number;
  outOfStockLineCount: number;
  assignments: StrategyLineAssignment[];
  supplierSummaries: BomSupplierSummary[];
  categorySummaries: BomCategorySummary[];
}

export interface SourcingOptimizationReport {
  lowestCostPlan: StrategyEvaluation;
  minSuppliersPlan: StrategyEvaluation;
  recommendedStrategy: SourcingStrategy;
  estimatedSavingsEur: number;
  estimatedSavingsUsd: number;
  vendorReduction: number;
  includeShipping: boolean;
}

export interface OrderCartLine {
  partKey: string;
  name: string;
  sku: string;
  quantity: number;
  unitPriceEur: number;
  unitPriceUsd: number;
  lineTotalEur: number;
  lineTotalUsd: number;
  productUrl: string;
  shopifyVariantId?: string;
  customerRef?: string;
}

export type SupplierCartActionKind = 'shopify-cart-url' | 'csv-import' | 'shopping-list';

export interface SupplierCartAction {
  supplierId?: SupplierId;
  supplierName: string;
  kind: SupplierCartActionKind;
  actionLabel: string;
  itemCount: number;
  totalUnits: number;
  subtotalEur: number;
  subtotalUsd: number;
  url?: string;
  csvFilename?: string;
  csvContent?: string;
  csvMimeType?: string;
  shoppingListText?: string;
  missingVariantCount?: number;
  warnings: string[];
  lines: OrderCartLine[];
}

export interface OrderDraftResult {
  supported: boolean;
  supplierId: SupplierId;
  draftId?: string;
  checkoutUrl?: string;
  message: string;
}

export interface SupplierOrderAdapter {
  readonly supplierId: SupplierId;
  readonly adapterKind: SupplierCartActionKind;
  readonly supportsDirectDraftApi: boolean;
  buildCartAction(lines: readonly OrderCartLine[], currency: Currency): SupplierCartAction;
  /**
   * Phase 2 contract for authenticated server/desktop draft cart or order API submission.
   */
  submitOrderDraft?(
    lines: readonly OrderCartLine[],
    credentials: SupplierApiCredentials,
  ): Promise<OrderDraftResult>;
}
