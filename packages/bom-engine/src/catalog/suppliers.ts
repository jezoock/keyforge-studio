import type { SupplierId, SupplierKind, SupplierMeta } from '../types.js';

export const SUPPLIER_DIRECTORY: readonly SupplierMeta[] = [
  {
    id: 'lcsc',
    name: 'LCSC Electronics',
    kind: 'electronics',
    region: 'CN',
    baseUrl: 'https://www.lcsc.com',
    currency: 'USD',
    supportsShopifyCart: false,
    estimatedShippingEur: 12.0,
    notes: 'Direct component distributor paired with JLCPCB SMT assembly stock.',
  },
  {
    id: 'mouser',
    name: 'Mouser Electronics',
    kind: 'electronics',
    region: 'Global',
    baseUrl: 'https://www.mouser.com',
    currency: 'EUR',
    supportsShopifyCart: false,
    estimatedShippingEur: 20.0,
    freeShippingThresholdEur: 50.0,
    notes: 'Authorized global distributor with DDP EU shipping and free delivery above €50.',
  },
  {
    id: 'digikey',
    name: 'DigiKey Electronics',
    kind: 'electronics',
    region: 'Global',
    baseUrl: 'https://www.digikey.com',
    currency: 'EUR',
    supportsShopifyCart: false,
    estimatedShippingEur: 18.0,
    freeShippingThresholdEur: 50.0,
    notes: 'Global electronics catalog with fast express delivery and EU customs clearance.',
  },
  {
    id: 'tme',
    name: 'TME Electronic Components',
    kind: 'electronics',
    region: 'EU',
    baseUrl: 'https://www.tme.eu',
    currency: 'EUR',
    supportsShopifyCart: false,
    estimatedShippingEur: 8.9,
    notes:
      'Polish/EU distributor with fast intra-EU parcel shipping and broad passive/fastener stock.',
  },
  {
    id: 'jlcpcb',
    name: 'JLCPCB / JLC3DP',
    kind: 'fab',
    region: 'CN',
    baseUrl: 'https://jlcpcb.com',
    currency: 'USD',
    supportsShopifyCart: false,
    estimatedShippingEur: 14.0,
    notes: 'Custom PCB fabrication, SMT assembly, CNC aluminum, and SLA/MJF 3D printing.',
  },
  {
    id: 'splitkb',
    name: 'splitkb.com',
    kind: 'keyboard-shop',
    region: 'EU',
    baseUrl: 'https://splitkb.com',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: 'splitkb.com',
    estimatedShippingEur: 7.5,
    freeShippingThresholdEur: 150.0,
    notes: 'Netherlands-based ergonomic & custom keyboard shop (Nice!Nano, TPS43, Cirque, Choc).',
  },
  {
    id: 'keygem',
    name: 'KEYGEM',
    kind: 'keyboard-shop',
    region: 'EU',
    baseUrl: 'https://keygem.com',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: 'keygem.com',
    estimatedShippingEur: 6.9,
    freeShippingThresholdEur: 150.0,
    notes: 'German custom mechanical keyboard storefront (switches, stabilizers, keycaps, foams).',
  },
  {
    id: 'keycapsss',
    name: 'Keycapsss',
    kind: 'keyboard-shop',
    region: 'EU',
    baseUrl: 'https://keycapsss.com',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: 'keycapsss.com',
    estimatedShippingEur: 6.5,
    notes: 'German DIY keyboard builder shop (Pro Micro, encoders, OLEDs, Mill-Max, diodes).',
  },
  {
    id: '42keebs',
    name: '42.keebs',
    kind: 'keyboard-shop',
    region: 'EU',
    baseUrl: 'https://42keebs.eu',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: '42keebs.eu',
    estimatedShippingEur: 7.0,
    notes:
      'Czech/EU mechanical keyboard DIY supplier (controllers, hotswap sockets, diodes, stabs).',
  },
  {
    id: 'oblotzky',
    name: 'Oblotzky Industries',
    kind: 'keyboard-shop',
    region: 'EU',
    baseUrl: 'https://oblotzky.industries',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: 'oblotzky.industries',
    estimatedShippingEur: 7.5,
    notes: 'German enthusiast keyboard vendor (PBT/ABS keycap sets, switches, stabilizers).',
  },
  {
    id: 'kubii',
    name: 'Kubii',
    kind: 'sbc-maker',
    region: 'FR',
    baseUrl: 'https://www.kubii.com',
    currency: 'EUR',
    supportsShopifyCart: false,
    estimatedShippingEur: 6.9,
    freeShippingThresholdEur: 80.0,
    notes: 'Official French Raspberry Pi approved reseller (boards, PSUs, cooling, microSD).',
  },
  {
    id: 'thepihut',
    name: 'The Pi Hut',
    kind: 'sbc-maker',
    region: 'UK',
    baseUrl: 'https://thepihut.com',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: 'thepihut.com',
    estimatedShippingEur: 8.5,
    notes: 'UK maker and Raspberry Pi store with IOSS EU VAT collection.',
  },
  {
    id: 'pimoroni',
    name: 'Pimoroni',
    kind: 'sbc-maker',
    region: 'UK',
    baseUrl: 'https://shop.pimoroni.com',
    currency: 'EUR',
    supportsShopifyCart: true,
    shopifyDomain: 'shop.pimoroni.com',
    estimatedShippingEur: 8.5,
    notes:
      'Manufacturer of Pimoroni I2C Trackball, Raspberry Pi accessories, and Tiny/Pico boards.',
  },
  {
    id: 'gotronic',
    name: 'Go Tronic',
    kind: 'sbc-maker',
    region: 'FR',
    baseUrl: 'https://www.gotronic.fr',
    currency: 'EUR',
    supportsShopifyCart: false,
    estimatedShippingEur: 6.5,
    freeShippingThresholdEur: 90.0,
    notes:
      'French robotics & electronics supplier (LiPo cells, TP4056, sensors, M2/M2.5/M3 hardware).',
  },
] as const;

const SUPPLIER_MAP = new Map<SupplierId, SupplierMeta>(
  SUPPLIER_DIRECTORY.map((supplier) => [supplier.id, supplier]),
);

export function getSupplierMeta(id: SupplierId): SupplierMeta {
  const meta = SUPPLIER_MAP.get(id);
  if (!meta) {
    throw new Error(`Unknown supplier id: "${id}"`);
  }
  return meta;
}

export function listSuppliers(kind?: SupplierKind): readonly SupplierMeta[] {
  if (!kind) {
    return SUPPLIER_DIRECTORY;
  }
  return SUPPLIER_DIRECTORY.filter((supplier) => supplier.kind === kind);
}

export function resolveSupplierByQuery(query: string): SupplierMeta | undefined {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return undefined;
  const byId = SUPPLIER_MAP.get(normalized as SupplierId);
  if (byId) return byId;
  return SUPPLIER_DIRECTORY.find(
    (s) =>
      s.id.toLowerCase() === normalized ||
      s.name.toLowerCase() === normalized ||
      s.name.toLowerCase().includes(normalized) ||
      normalized.includes(s.id.toLowerCase()),
  );
}
