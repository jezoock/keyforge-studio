import type { BomCategory } from '@keyforge/core-model';
import type { CatalogPart, SupplierId } from '../types.js';
import { ELECTRONICS_CATALOG } from './electronics.js';
import { HARDWARE_CATALOG } from './hardware.js';
import { PERIPHERALS_CATALOG } from './peripherals.js';
import { POWER_CATALOG } from './power.js';
import { SBC_CATALOG } from './sbc.js';

export * from './electronics.js';
export * from './hardware.js';
export * from './peripherals.js';
export * from './power.js';
export * from './sbc.js';
export * from './suppliers.js';

export const PART_CATALOG: readonly CatalogPart[] = [
  ...ELECTRONICS_CATALOG,
  ...POWER_CATALOG,
  ...PERIPHERALS_CATALOG,
  ...SBC_CATALOG,
  ...HARDWARE_CATALOG,
];

const PART_CATALOG_MAP = new Map<string, CatalogPart>(
  PART_CATALOG.map((part) => [part.partKey, part]),
);

export function getCatalogPart(partKey: string): CatalogPart | undefined {
  return PART_CATALOG_MAP.get(partKey);
}

export function listCatalogParts(category?: BomCategory): readonly CatalogPart[] {
  if (!category) {
    return PART_CATALOG;
  }
  return PART_CATALOG.filter((part) => part.category === category);
}

export function findCatalogPartsBySupplier(supplierId: SupplierId): readonly CatalogPart[] {
  return PART_CATALOG.filter((part) =>
    part.listings.some((listing) => listing.supplier === supplierId),
  );
}

export function searchCatalogParts(query: string): readonly CatalogPart[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return PART_CATALOG;
  }
  return PART_CATALOG.filter((part) => {
    if (part.partKey.toLowerCase().includes(normalized)) return true;
    if (part.name.toLowerCase().includes(normalized)) return true;
    if (part.description.toLowerCase().includes(normalized)) return true;
    if (part.mpn?.toLowerCase().includes(normalized)) return true;
    if (part.lcsc?.toLowerCase().includes(normalized)) return true;
    if (part.mouser?.toLowerCase().includes(normalized)) return true;
    if (part.digikey?.toLowerCase().includes(normalized)) return true;
    if (part.tme?.toLowerCase().includes(normalized)) return true;
    if (part.tags?.some((tag) => tag.toLowerCase().includes(normalized))) return true;
    return false;
  });
}
