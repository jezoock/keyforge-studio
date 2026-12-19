import type { SupplierPricingProvider } from '../types.js';
import { digikeyPricingProvider } from './digikey-provider.js';
import { lcscPricingProvider } from './lcsc-provider.js';
import { mouserPricingProvider } from './mouser-provider.js';
import { nexarOctopartPricingProvider } from './nexar-octopart-provider.js';
import { shopifyStorefrontProvider } from './shopify-storefront-provider.js';
import { snapshotFallbackProvider } from './snapshot-fallback-provider.js';
import { tmePricingProvider } from './tme-provider.js';

export * from './digikey-provider.js';
export * from './lcsc-provider.js';
export * from './mouser-provider.js';
export * from './nexar-octopart-provider.js';
export * from './shopify-storefront-provider.js';
export * from './snapshot-fallback-provider.js';
export * from './tme-provider.js';

export const DEFAULT_PRICING_PROVIDERS: readonly SupplierPricingProvider[] = [
  lcscPricingProvider,
  shopifyStorefrontProvider,
  mouserPricingProvider,
  digikeyPricingProvider,
  tmePricingProvider,
  nexarOctopartPricingProvider,
  snapshotFallbackProvider,
];
