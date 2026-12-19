import type { BomCategory, Currency } from '@keyforge/core-model';

export type SupplierId =
  | 'lcsc'
  | 'mouser'
  | 'digikey'
  | 'tme'
  | 'jlcpcb'
  | 'splitkb'
  | 'keygem'
  | 'keycapsss'
  | '42keebs'
  | 'oblotzky'
  | 'kubii'
  | 'thepihut'
  | 'pimoroni'
  | 'gotronic';

export type SupplierKind = 'electronics' | 'keyboard-shop' | 'sbc-maker' | 'fab';

export type SupplierRegion = 'EU' | 'FR' | 'UK' | 'CN' | 'US' | 'Global';

export interface SupplierMeta {
  id: SupplierId;
  name: string;
  kind: SupplierKind;
  region: SupplierRegion;
  baseUrl: string;
  currency: Currency;
  supportsShopifyCart: boolean;
  shopifyDomain?: string;
  estimatedShippingEur: number;
  freeShippingThresholdEur?: number;
  notes?: string;
}

export interface PriceBreak {
  minQty: number;
  unitPriceEur: number;
  unitPriceUsd: number;
}

export interface SupplierSkuListing {
  supplier: SupplierId;
  sku: string;
  productUrl: string;
  shopifyHandle?: string;
  shopifyVariantId?: string;
  packSize: number;
  minOrderQty: number;
  estimatedUnitPriceEur: number;
  estimatedUnitPriceUsd: number;
  priceBreaks?: readonly PriceBreak[];
  availabilityHint?: 'widely-stocked' | 'specialty' | 'seasonal';
}

export type PartUnit = 'pcs' | 'set' | 'pack' | 'board' | 'strip';

export interface CatalogPart {
  partKey: string;
  category: BomCategory;
  name: string;
  description: string;
  manufacturer?: string;
  mpn?: string;
  lcsc?: string;
  mouser?: string;
  digikey?: string;
  tme?: string;
  footprint?: string;
  unit: PartUnit;
  applySpareMargin: boolean;
  smtAssemblyEligible: boolean;
  listings: readonly SupplierSkuListing[];
  tags?: readonly string[];
}

export interface BomLineItem {
  partKey: string;
  category: BomCategory;
  name: string;
  description: string;
  manufacturer?: string;
  mpn?: string;
  lcsc?: string;
  footprint?: string;
  unit: PartUnit;
  designators: string[];
  requiredQty: number;
  spareQty: number;
  orderQty: number;
  packSize: number;
  packsToOrder: number;
  selectedSupplier: string;
  selectedSupplierId?: SupplierId;
  sku: string;
  productUrl: string;
  unitPriceEur: number;
  unitPriceUsd: number;
  lineTotalEur: number;
  lineTotalUsd: number;
  currency: Currency;
  unitPrice: number;
  lineTotal: number;
  smtAssemblyEligible: boolean;
  excluded: boolean;
  overridden: boolean;
  custom: boolean;
  overrideId?: string;
  notes: string;
  availableListings: readonly SupplierSkuListing[];
}

export interface KeycapWidthSummary {
  widthU: number;
  label: string;
  quantity: number;
  stabilized: boolean;
  notes?: string;
}

export interface BomCategorySummary {
  category: BomCategory;
  itemCount: number;
  totalUnits: number;
  subtotalEur: number;
  subtotalUsd: number;
  subtotal: number;
}

export interface BomSupplierSummary {
  supplierId?: SupplierId;
  supplierName: string;
  itemCount: number;
  totalUnits: number;
  subtotalEur: number;
  subtotalUsd: number;
  estimatedShippingEur: number;
  estimatedShippingUsd: number;
  freeShippingApplied: boolean;
  supportsShopifyCart: boolean;
  shopifyDomain?: string;
}

export type BomWarningSeverity = 'info' | 'warning' | 'error';

export interface BomWarning {
  code: string;
  severity: BomWarningSeverity;
  message: string;
  partKey?: string;
}

export interface BomCalculationOptions {
  includeOptionalFab?: boolean;
  spareMarginPercent?: number;
  pcbQuantity?: number;
  currency?: Currency;
  includeShippingEstimate?: boolean;
  preferredSuppliers?: readonly string[];
}

export interface BomCalculationResult {
  projectId: string;
  projectSlug: string;
  projectName: string;
  currency: Currency;
  spareMarginPercent: number;
  pcbQuantity: number;
  includeOptionalFab: boolean;
  includeShippingEstimate: boolean;
  items: BomLineItem[];
  excludedItems: BomLineItem[];
  categorySummaries: BomCategorySummary[];
  supplierSummaries: BomSupplierSummary[];
  keycapBreakdown: KeycapWidthSummary[];
  warnings: BomWarning[];
  stats: {
    totalLineItems: number;
    activeLineItems: number;
    excludedLineItems: number;
    totalRequiredUnits: number;
    totalOrderUnits: number;
    switchCount: number;
    diodeCount: number;
    stabilizerCount: number;
    smtEligibleLineItems: number;
    uniqueSuppliers: number;
  };
  totals: {
    partsSubtotalEur: number;
    partsSubtotalUsd: number;
    estimatedShippingEur: number;
    estimatedShippingUsd: number;
    grandTotalEur: number;
    grandTotalUsd: number;
    partsSubtotal: number;
    estimatedShipping: number;
    grandTotal: number;
  };
}
