import { calculateBom } from '@keyforge/bom-engine';
import { createProjectFromPreset } from '@keyforge/core-model';
import { describe, expect, it, vi } from 'vitest';
import {
  applySourcingPlan,
  buildAllSupplierCartActions,
  buildBaselineSnapshot,
  buildTmeSignatureBaseString,
  convertEurToUsd,
  convertUsdToEur,
  DEFAULT_CACHE_TTL_MS,
  digikeyPricingProvider,
  getOrderAdapter,
  lcscPricingProvider,
  listOrderAdapters,
  mouserPricingProvider,
  nexarOctopartPricingProvider,
  optimizeBomSourcing,
  PriceResolver,
  type QuoteRequest,
  resolvePriceForQuantity,
  type SupplierQuote,
  shopifyStorefrontProvider,
  signTmeRequest,
  snapshotFallbackProvider,
  tmePricingProvider,
} from '../index.js';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('@keyforge/pricing-engine', () => {
  describe('currency & price breaks', () => {
    it('converts EUR <-> USD and applies volume price breaks accurately', () => {
      expect(convertEurToUsd(10, 1.08)).toBe(10.8);
      expect(convertUsdToEur(10.8, 1.08)).toBe(10);
      expect(convertEurToUsd(10, 1.1)).toBe(11);

      const breaks = [
        { minQty: 1, unitPriceEur: 0.5, unitPriceUsd: 0.54 },
        { minQty: 10, unitPriceEur: 0.4, unitPriceUsd: 0.432 },
        { minQty: 50, unitPriceEur: 0.3, unitPriceUsd: 0.324 },
      ];
      expect(resolvePriceForQuantity(0.5, 0.54, breaks, 1).unitPriceEur).toBe(0.5);
      expect(resolvePriceForQuantity(0.5, 0.54, breaks, 25).unitPriceEur).toBe(0.4);
      expect(resolvePriceForQuantity(0.5, 0.54, breaks, 70).unitPriceEur).toBe(0.3);
      expect(resolvePriceForQuantity(0.5, 0.54, breaks, 70).appliedPriceBreak?.minQty).toBe(50);
    });
  });

  describe('providers', () => {
    const fixedNow = () => new Date('2026-12-19T12:00:00.000Z');

    it('lcscPricingProvider parses stock, tiered USD price breaks, and converts to EUR', async () => {
      const httpFetch = vi.fn().mockResolvedValue(
        jsonResponse({
          code: 200,
          result: {
            productCode: 'C81598',
            stockNumber: 12500,
            productDetailUrl: 'https://www.lcsc.com/product-detail/C81598.html',
            leadTime: 3,
            productPriceList: [
              { ladder: 1, usdPrice: '0.0216' },
              { ladder: 100, usdPrice: '0.0108' },
            ],
          },
        }),
      );

      const quotes = await lcscPricingProvider.fetchQuotes(
        [
          {
            partKey: 'diode:1n4148w-sod123',
            supplierId: 'lcsc',
            sku: 'C81598',
            lcsc: 'C81598',
            quantity: 70,
            productUrl: 'https://www.lcsc.com/product-detail/C81598.html',
          },
        ],
        {
          httpFetch,
          credentials: {},
          eurToUsdRate: 1.08,
          runtime: 'tauri',
          now: fixedNow,
        },
      );

      expect(httpFetch).toHaveBeenCalledTimes(1);
      expect(quotes).toHaveLength(1);
      expect(quotes[0]).toMatchObject({
        supplierId: 'lcsc',
        sku: 'C81598',
        stockStatus: 'in_stock',
        stockQty: 12500,
        currency: 'USD',
        unitPriceUsd: 0.0216,
        unitPriceEur: 0.02,
        freshness: 'live',
        leadTimeDays: 3,
      });
      expect(quotes[0]?.priceBreaks).toHaveLength(2);
      expect(quotes[0]?.priceBreaks[1]?.unitPriceEur).toBe(0.01);
    });

    it('shopifyStorefrontProvider fetches handle JSON and falls back to search/suggest', async () => {
      const httpFetch = vi.fn(async (url: string) => {
        if (url.includes('/products/nice-nano.json')) {
          return jsonResponse({
            product: {
              handle: 'nice-nano',
              variants: [
                { id: 40123456789, sku: 'SKB-NICENANO-V2', price: '24.95', available: true },
              ],
            },
          });
        }
        if (url.includes('/search/suggest.json')) {
          return jsonResponse({
            resources: {
              results: {
                products: [{ handle: 'discovered-switch', url: '/products/discovered-switch' }],
              },
            },
          });
        }
        if (url.includes('/products/discovered-switch.json')) {
          return jsonResponse({
            product: {
              handle: 'discovered-switch',
              variants: [{ id: 99887766, sku: 'SW-DISC', price: '0.55', available: false }],
            },
          });
        }
        return jsonResponse({}, 404);
      });

      const quotes = await shopifyStorefrontProvider.fetchQuotes(
        [
          {
            partKey: 'mcu:nicenano-v2',
            supplierId: 'splitkb',
            sku: 'SKB-NICENANO-V2',
            shopifyHandle: 'nice-nano',
            quantity: 1,
            productUrl: 'https://splitkb.com/products/nice-nano',
          },
          {
            partKey: 'switch:mx-mechanical',
            supplierId: 'keygem',
            sku: 'SW-DISC',
            mpn: 'GATERON-RED',
            quantity: 70,
            productUrl: 'https://keygem.com',
          },
        ],
        {
          httpFetch,
          credentials: {},
          eurToUsdRate: 1.08,
          runtime: 'tauri',
          now: fixedNow,
        },
      );

      expect(quotes).toHaveLength(2);
      expect(quotes[0]).toMatchObject({
        supplierId: 'splitkb',
        shopifyVariantId: '40123456789',
        stockStatus: 'in_stock',
        unitPriceEur: 24.95,
        freshness: 'live',
      });
      expect(quotes[1]).toMatchObject({
        supplierId: 'keygem',
        shopifyVariantId: '99887766',
        stockStatus: 'out_of_stock',
        unitPriceEur: 0.55,
        freshness: 'live',
      });
    });

    it('mouserPricingProvider sends SearchByPartRequest and parses availability and price breaks', async () => {
      const httpFetch = vi.fn().mockResolvedValue(
        jsonResponse({
          SearchResults: {
            Parts: [
              {
                MouserPartNumber: '713-102010448',
                AvailabilityInStock: '42',
                Availability: '42 In Stock',
                LeadTime: '2 Weeks',
                ProductDetailUrl: 'https://www.mouser.com/ProductDetail/713-102010448',
                PriceBreaks: [
                  { Quantity: 1, Price: '€10.80', Currency: 'EUR' },
                  { Quantity: 10, Price: '€9.50', Currency: 'EUR' },
                ],
              },
            ],
          },
        }),
      );

      const quotes = await mouserPricingProvider.fetchQuotes(
        [
          {
            partKey: 'mcu:xiao-nrf52840',
            supplierId: 'mouser',
            sku: '713-102010448',
            mouser: '713-102010448',
            quantity: 2,
            productUrl: 'https://www.mouser.com/ProductDetail/Seeed-Studio/102010448',
          },
        ],
        {
          httpFetch,
          credentials: { mouserApiKey: 'test-mouser-key' },
          eurToUsdRate: 1.08,
          runtime: 'tauri',
          now: fixedNow,
        },
      );

      expect(httpFetch).toHaveBeenCalledWith(
        expect.stringContaining('apiKey=test-mouser-key'),
        expect.objectContaining({ method: 'POST' }),
      );
      expect(quotes[0]).toMatchObject({
        supplierId: 'mouser',
        stockStatus: 'in_stock',
        stockQty: 42,
        unitPriceEur: 10.8,
        leadTimeDays: 14,
        freshness: 'live',
      });
    });

    it('digikeyPricingProvider acquires OAuth2 token and queries productdetails v4', async () => {
      digikeyPricingProvider.clearTokenCache();
      const httpFetch = vi.fn(async (url: string) => {
        if (url.includes('/oauth2/token')) {
          return jsonResponse({ access_token: 'dk-tok-123', expires_in: 600 });
        }
        return jsonResponse({
          Product: {
            QuantityAvailable: 8,
            ManufacturerLeadWeeks: '4',
            ProductUrl: 'https://www.digikey.com/en/products/detail/1597-102010448-ND',
            SearchLocaleUsed: { Currency: 'EUR' },
            ProductVariations: [
              {
                DigiKeyProductNumber: '1597-102010448-ND',
                QuantityAvailableforPackageType: 8,
                StandardPricing: [
                  { BreakQuantity: 1, UnitPrice: 11.2 },
                  { BreakQuantity: 10, UnitPrice: 10.1 },
                ],
              },
            ],
          },
        });
      });

      const quotes = await digikeyPricingProvider.fetchQuotes(
        [
          {
            partKey: 'mcu:xiao-nrf52840',
            supplierId: 'digikey',
            sku: '1597-102010448-ND',
            digikey: '1597-102010448-ND',
            quantity: 1,
            productUrl: 'https://www.digikey.com',
          },
        ],
        {
          httpFetch,
          credentials: { digikeyClientId: 'dk-id', digikeyClientSecret: 'dk-sec' },
          eurToUsdRate: 1.08,
          runtime: 'tauri',
          now: fixedNow,
        },
      );

      expect(httpFetch).toHaveBeenCalledTimes(2);
      expect(quotes[0]).toMatchObject({
        supplierId: 'digikey',
        sku: '1597-102010448-ND',
        stockStatus: 'low_stock',
        stockQty: 8,
        unitPriceEur: 11.2,
        leadTimeDays: 28,
        freshness: 'live',
      });
    });

    it('tmePricingProvider computes deterministic HMAC-SHA1 signature and parses prices/stocks', async () => {
      const endpoint = 'https://api.tme.eu/Products/GetPricesAndStocks.json';
      const params = {
        Token: 'tme-tok',
        Country: 'FR',
        Language: 'EN',
        Currency: 'EUR',
        'SymbolList[0]': '1N4148W',
      };
      const { canonicalQuery, baseString } = await buildTmeSignatureBaseString(endpoint, params);
      expect(canonicalQuery.startsWith('Country=FR&Currency=EUR')).toBe(true);
      expect(baseString.startsWith('POST&https%3A%2F%2Fapi.tme.eu')).toBe(true);

      const sig1 = await signTmeRequest(endpoint, params, 'super-secret');
      const sig2 = await signTmeRequest(endpoint, params, 'super-secret');
      const sigDiff = await signTmeRequest(endpoint, params, 'other-secret');
      expect(sig1).toBe(sig2);
      expect(sig1).not.toBe(sigDiff);
      expect(sig1.length).toBeGreaterThan(10);

      const httpFetch = vi.fn().mockResolvedValue(
        jsonResponse({
          Status: 'OK',
          Data: {
            Currency: 'EUR',
            ProductList: [
              {
                Symbol: '1N4148W',
                Amount: 5000,
                PriceList: [
                  { Amount: 10, PriceValue: 0.05 },
                  { Amount: 100, PriceValue: 0.025 },
                ],
              },
            ],
          },
        }),
      );

      const quotes = await tmePricingProvider.fetchQuotes(
        [
          {
            partKey: 'diode:1n4148w-sod123',
            supplierId: 'tme',
            sku: '1N4148W',
            tme: '1N4148W',
            quantity: 70,
            productUrl: 'https://www.tme.eu/en/details/1n4148w/',
          },
        ],
        {
          httpFetch,
          credentials: { tmeToken: 'tme-tok', tmeSecret: 'super-secret' },
          eurToUsdRate: 1.08,
          runtime: 'tauri',
          now: fixedNow,
        },
      );

      const sentBody = httpFetch.mock.calls[0]?.[1]?.body as string;
      expect(sentBody).toContain('ApiSignature=');
      expect(quotes[0]).toMatchObject({
        supplierId: 'tme',
        sku: '1N4148W',
        stockStatus: 'in_stock',
        stockQty: 5000,
        unitPriceEur: 0.05,
        freshness: 'live',
      });
    });

    it('nexarOctopartPricingProvider aggregates multi-distributor offers via GraphQL', async () => {
      nexarOctopartPricingProvider.clearTokenCache();
      const httpFetch = vi.fn(async (url: string) => {
        if (url.includes('identity.nexar.com')) {
          return jsonResponse({ access_token: 'nx-tok', expires_in: 3600 });
        }
        return jsonResponse({
          data: {
            supSearchMpn: {
              results: [
                {
                  part: {
                    mpn: 'MCP73831T-2ACI/OT',
                    sellers: [
                      {
                        company: { name: 'Mouser Electronics' },
                        offers: [
                          {
                            sku: '579-MCP73831T2ACIOT',
                            clickUrl: 'https://www.mouser.com/p/mcp73831',
                            inventoryLevel: 1200,
                            prices: [
                              { quantity: 1, convertedPrice: 0.85, convertedCurrency: 'EUR' },
                            ],
                          },
                        ],
                      },
                      {
                        company: { name: 'Digi-Key' },
                        offers: [
                          {
                            sku: 'MCP73831T-2ACI/OTCT-ND',
                            clickUrl: 'https://www.digikey.com/p/mcp73831',
                            inventoryLevel: 3000,
                            prices: [
                              { quantity: 1, convertedPrice: 0.79, convertedCurrency: 'EUR' },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        });
      });

      const quotes = await nexarOctopartPricingProvider.fetchQuotes(
        [
          {
            partKey: 'ic:mcp73831',
            supplierId: 'mouser',
            sku: '579-MCP73831T2ACIOT',
            mpn: 'MCP73831T-2ACI/OT',
            quantity: 1,
            productUrl: 'https://www.mouser.com',
          },
        ],
        {
          httpFetch,
          credentials: { nexarClientId: 'nx-id', nexarClientSecret: 'nx-sec' },
          eurToUsdRate: 1.08,
          runtime: 'tauri',
          now: fixedNow,
        },
      );

      expect(quotes).toHaveLength(2);
      expect(quotes.map((q) => q.supplierId).sort()).toEqual(['digikey', 'mouser']);
    });

    it('snapshotFallbackProvider returns snapshot quotes and falls back to estimated for misses', async () => {
      snapshotFallbackProvider.clearSnapshotCache();
      const snapshot = buildBaselineSnapshot('2026-12-10T00:00:00.000Z');
      const reqs: QuoteRequest[] = [
        {
          partKey: 'mcu:nicenano-v2',
          supplierId: 'splitkb',
          sku: 'SKB-NICENANO-V2',
          quantity: 1,
          productUrl: 'https://splitkb.com/products/nice-nano',
        },
        {
          partKey: 'custom:unknown-widget',
          supplierId: 'keygem',
          sku: 'WIDGET-1',
          quantity: 2,
          productUrl: 'https://keygem.com/widget',
          fallbackListing: {
            supplier: 'keygem',
            sku: 'WIDGET-1',
            productUrl: 'https://keygem.com/widget',
            packSize: 1,
            minOrderQty: 1,
            estimatedUnitPriceEur: 4.2,
            estimatedUnitPriceUsd: 4.54,
          },
        },
      ];

      const quotes = await snapshotFallbackProvider.fetchQuotes(reqs, {
        httpFetch: vi.fn(),
        credentials: {},
        eurToUsdRate: 1.08,
        runtime: 'web',
        snapshotData: snapshot,
        now: fixedNow,
      });

      expect(quotes[0]?.freshness).toBe('snapshot');
      expect(quotes[0]?.fetchedAt).toBe('2026-12-10T00:00:00.000Z');
      expect(quotes[1]?.freshness).toBe('estimated');
      expect(quotes[1]?.unitPriceEur).toBe(4.2);
    });
  });

  describe('PriceResolver TTL cache & runtime awareness', () => {
    it('skips non-CORS providers on web runtime and caches hits until TTL expiry or forceRefresh', async () => {
      const project = createProjectFromPreset('wireless-65-knob-oled');
      const bom = calculateBom(project);
      let currentMs = Date.parse('2026-12-19T12:00:00.000Z');
      const now = () => new Date(currentMs);

      const nonCorsSpy = vi.fn().mockResolvedValue([]);
      const resolver = new PriceResolver(DEFAULT_CACHE_TTL_MS);

      const nonCorsProvider = {
        id: 'test-scraper',
        label: 'Test Scraper',
        supportedSuppliers: ['splitkb'] as const,
        requiresApiKey: false,
        browserCorsCompatible: false,
        fetchQuotes: nonCorsSpy,
      };

      const snapshot = buildBaselineSnapshot('2026-12-15T00:00:00.000Z');

      // Web runtime must skip non-CORS provider cleanly.
      const webRes = await resolver.resolveBomPricing(bom, {
        runtime: 'web',
        providers: [nonCorsProvider, snapshotFallbackProvider],
        snapshotData: snapshot,
        now,
      });
      expect(nonCorsSpy).not.toHaveBeenCalled();
      expect(webRes.cacheMissCount).toBeGreaterThan(0);

      // Second web call hits cache.
      const webResCached = await resolver.resolveBomPricing(bom, {
        runtime: 'web',
        providers: [nonCorsProvider, snapshotFallbackProvider],
        snapshotData: snapshot,
        now,
      });
      expect(webResCached.cacheHitCount).toBeGreaterThan(0);
      expect(webResCached.cacheMissCount).toBe(0);

      // Desktop Tauri runtime executes non-CORS provider and caches live result.
      nonCorsSpy.mockImplementation(async (reqs: readonly QuoteRequest[]) =>
        reqs.map(
          (r): SupplierQuote => ({
            partKey: r.partKey,
            supplierId: r.supplierId,
            sku: r.sku,
            stockStatus: 'in_stock',
            stockQty: 99,
            currency: 'EUR',
            unitPriceEur: 19.99,
            unitPriceUsd: 21.59,
            priceBreaks: [{ minQty: 1, unitPriceEur: 19.99, unitPriceUsd: 21.59 }],
            productUrl: r.productUrl,
            freshness: 'live',
            fetchedAt: now().toISOString(),
            providerName: 'Test Scraper',
          }),
        ),
      );

      const tauriRes1 = await resolver.resolveBomPricing(bom, {
        runtime: 'tauri',
        providers: [nonCorsProvider, snapshotFallbackProvider],
        snapshotData: snapshot,
        now,
      });
      expect(nonCorsSpy).toHaveBeenCalledTimes(1);
      expect(tauriRes1.freshnessSummary.liveCount).toBeGreaterThan(0);

      // Within TTL: no second call.
      currentMs += 5 * 60 * 1000;
      await resolver.resolveBomPricing(bom, {
        runtime: 'tauri',
        providers: [nonCorsProvider, snapshotFallbackProvider],
        snapshotData: snapshot,
        now,
      });
      expect(nonCorsSpy).toHaveBeenCalledTimes(1);

      // forceRefresh bypasses cache.
      await resolver.resolveBomPricing(bom, {
        runtime: 'tauri',
        providers: [nonCorsProvider, snapshotFallbackProvider],
        snapshotData: snapshot,
        forceRefresh: true,
        now,
      });
      expect(nonCorsSpy).toHaveBeenCalledTimes(2);

      // After TTL expiry: refreshes automatically.
      currentMs += DEFAULT_CACHE_TTL_MS + 1000;
      await resolver.resolveBomPricing(bom, {
        runtime: 'tauri',
        providers: [nonCorsProvider, snapshotFallbackProvider],
        snapshotData: snapshot,
        now,
      });
      expect(nonCorsSpy).toHaveBeenCalledTimes(3);
    });
  });

  describe('sourcing optimizer', () => {
    it('consolidates vendors to reduce total landed cost while respecting user overrides', async () => {
      const project = createProjectFromPreset('wireless-65-knob-oled');
      project.bomOverrides = [
        {
          id: 'ov-pin-mcu',
          partKey: 'mcu:nicenano-v2',
          supplier: 'keycapsss',
          excluded: false,
          notes: 'Pinned by user',
        },
      ];
      const bom = calculateBom(project);
      const resolver = new PriceResolver();
      const baseResolved = await resolver.resolveBomPricing(bom, {
        runtime: 'web',
        snapshotData: buildBaselineSnapshot(),
      });

      // Craft a 3-line synthetic BOM where splitting across 3 vendors incurs 3× shipping fees,
      // while consolidating onto `splitkb` saves significant shipping!
      const syntheticItems = baseResolved.items.slice(0, 3).map((item, idx) => {
        if (idx === 0) {
          // Overridden line pinned to splitkb
          const pinnedOffer = {
            partKey: item.partKey,
            supplierId: 'splitkb' as const,
            sku: 'PINNED',
            stockStatus: 'in_stock' as const,
            currency: 'EUR' as const,
            unitPriceEur: 25,
            unitPriceUsd: 27,
            priceBreaks: [{ minQty: 1, unitPriceEur: 25, unitPriceUsd: 27 }],
            productUrl: 'https://splitkb.com',
            freshness: 'snapshot' as const,
            fetchedAt: '2026-12-01T00:00:00.000Z',
            providerName: 'Test',
          };
          return {
            ...item,
            overridden: true,
            orderQty: 1,
            selectedSupplierId: 'splitkb' as const,
            selectedQuote: pinnedOffer,
            offers: [
              pinnedOffer,
              {
                partKey: item.partKey,
                supplierId: 'keygem' as const,
                sku: 'CHEAPER-BUT-LOCKED',
                stockStatus: 'in_stock' as const,
                currency: 'EUR' as const,
                unitPriceEur: 20,
                unitPriceUsd: 21.6,
                priceBreaks: [{ minQty: 1, unitPriceEur: 20, unitPriceUsd: 21.6 }],
                productUrl: 'https://keygem.com',
                freshness: 'snapshot' as const,
                fetchedAt: '2026-12-01T00:00:00.000Z',
                providerName: 'Test',
              },
            ],
          };
        }
        const cheapSup = idx === 1 ? ('mouser' as const) : ('digikey' as const);
        return {
          ...item,
          overridden: false,
          orderQty: 1,
          offers: [
            {
              partKey: item.partKey,
              supplierId: cheapSup,
              sku: `CHEAP-${idx}`,
              stockStatus: 'in_stock' as const,
              currency: 'EUR' as const,
              unitPriceEur: 5,
              unitPriceUsd: 5.4,
              priceBreaks: [{ minQty: 1, unitPriceEur: 5, unitPriceUsd: 5.4 }],
              productUrl: 'https://example.com',
              freshness: 'snapshot' as const,
              fetchedAt: '2026-12-01T00:00:00.000Z',
              providerName: 'Test',
            },
            {
              partKey: item.partKey,
              supplierId: 'splitkb' as const,
              sku: `CONSOL-${idx}`,
              stockStatus: 'in_stock' as const,
              currency: 'EUR' as const,
              unitPriceEur: 6,
              unitPriceUsd: 6.48,
              priceBreaks: [{ minQty: 1, unitPriceEur: 6, unitPriceUsd: 6.48 }],
              productUrl: 'https://splitkb.com',
              freshness: 'snapshot' as const,
              fetchedAt: '2026-12-01T00:00:00.000Z',
              providerName: 'Test',
            },
          ],
        };
      });

      const syntheticResolved = {
        ...baseResolved,
        includeShippingEstimate: true,
        items: syntheticItems,
      };

      const report = optimizeBomSourcing(syntheticResolved, {
        includeShipping: true,
        respectOverrides: true,
      });

      // Override pinned line 0 to splitkb in both plans.
      expect(report.lowestCostPlan.assignments[0]?.supplierId).toBe('splitkb');
      expect(report.minSuppliersPlan.assignments[0]?.supplierId).toBe('splitkb');

      // Lowest cost uses 3 vendors (splitkb + mouser + digikey) with high shipping.
      expect(report.lowestCostPlan.vendorCount).toBe(3);
      // Min suppliers consolidates all 3 lines onto splitkb!
      expect(report.minSuppliersPlan.vendorCount).toBe(1);
      expect(report.minSuppliersPlan.totalEur).toBeLessThan(report.lowestCostPlan.totalEur);
      expect(report.recommendedStrategy).toBe('min-suppliers');
      expect(report.vendorReduction).toBe(2);

      const applied = applySourcingPlan(syntheticResolved, 'min-suppliers');
      expect(applied.strategy).toBe('min-suppliers');
      expect(applied.supplierSummaries).toHaveLength(1);
      expect(applied.supplierSummaries[0]?.supplierId).toBe('splitkb');
    });
  });

  describe('order adapters', () => {
    it('registers concrete adapters for all 14 suppliers', () => {
      const adapters = listOrderAdapters();
      expect(adapters).toHaveLength(14);
      expect(getOrderAdapter('splitkb').adapterKind).toBe('shopify-cart-url');
      expect(getOrderAdapter('lcsc').adapterKind).toBe('csv-import');
      expect(getOrderAdapter('mouser').adapterKind).toBe('csv-import');
      expect(getOrderAdapter('digikey').adapterKind).toBe('csv-import');
      expect(getOrderAdapter('tme').adapterKind).toBe('csv-import');
      expect(getOrderAdapter('kubii').adapterKind).toBe('shopping-list');
      expect(getOrderAdapter('gotronic').adapterKind).toBe('shopping-list');
    });

    it('builds Shopify 1-click cart URL and distributor import CSVs', async () => {
      const splitkbCart = getOrderAdapter('splitkb').buildCartAction(
        [
          {
            partKey: 'a',
            name: 'nice!nano',
            sku: 'SKB-NN',
            quantity: 1,
            unitPriceEur: 24.95,
            unitPriceUsd: 26.95,
            lineTotalEur: 24.95,
            lineTotalUsd: 26.95,
            productUrl: 'https://splitkb.com/products/nice-nano',
            shopifyVariantId: '111222',
          },
          {
            partKey: 'b',
            name: 'Mill-Max',
            sku: 'SKB-MM',
            quantity: 2,
            unitPriceEur: 3.5,
            unitPriceUsd: 3.78,
            lineTotalEur: 7,
            lineTotalUsd: 7.56,
            productUrl: 'https://splitkb.com/products/mill-max',
            shopifyVariantId: '333444',
          },
        ],
        'EUR',
      );
      expect(splitkbCart.url).toBe('https://splitkb.com/cart/111222:1,333444:2');
      expect(splitkbCart.missingVariantCount).toBe(0);

      const lcscCsv = getOrderAdapter('lcsc').buildCartAction(
        [
          {
            partKey: 'diode:1n4148w-sod123',
            name: '1N4148W',
            sku: 'C81598',
            quantity: 70,
            unitPriceEur: 0.02,
            unitPriceUsd: 0.0216,
            lineTotalEur: 1.4,
            lineTotalUsd: 1.51,
            productUrl: 'https://www.lcsc.com',
            customerRef: '1N4148W',
          },
        ],
        'USD',
      );
      expect(lcscCsv.csvContent).toBe(
        'LCSC Part Number,Quantity,Customer NO.\nC81598,70,1N4148W\n',
      );

      const mouserCsv = getOrderAdapter('mouser').buildCartAction(
        [
          {
            partKey: 'mcu:xiao-nrf52840',
            name: 'XIAO',
            sku: '713-102010448',
            quantity: 1,
            unitPriceEur: 10.8,
            unitPriceUsd: 11.66,
            lineTotalEur: 10.8,
            lineTotalUsd: 11.66,
            productUrl: 'https://www.mouser.com',
            customerRef: '102010448',
          },
        ],
        'EUR',
      );
      expect(mouserCsv.csvContent).toBe(
        'Mouser Part Number,Mfr Part Number,Quantity\n713-102010448,102010448,1\n',
      );

      const digikeyCsv = getOrderAdapter('digikey').buildCartAction(
        [
          {
            partKey: 'mcu:xiao-nrf52840',
            name: 'XIAO',
            sku: '1597-102010448-ND',
            quantity: 2,
            unitPriceEur: 11.2,
            unitPriceUsd: 12.1,
            lineTotalEur: 22.4,
            lineTotalUsd: 24.2,
            productUrl: 'https://www.digikey.com',
            customerRef: '102010448',
          },
        ],
        'EUR',
      );
      expect(digikeyCsv.csvContent).toBe(
        'DigiKey Part Number,Manufacturer Part Number,Quantity\n1597-102010448-ND,102010448,2\n',
      );

      const tmeCsv = getOrderAdapter('tme').buildCartAction(
        [
          {
            partKey: 'diode:1n4148w-sod123',
            name: '1N4148W',
            sku: '1N4148W',
            quantity: 100,
            unitPriceEur: 0.03,
            unitPriceUsd: 0.0324,
            lineTotalEur: 3,
            lineTotalUsd: 3.24,
            productUrl: 'https://www.tme.eu',
          },
        ],
        'EUR',
      );
      expect(tmeCsv.csvContent).toBe('Symbol,Quantity\n1N4148W,100\n');

      // Ensure buildAllSupplierCartActions handles full project cleanly.
      const bom = calculateBom(createProjectFromPreset('wireless-65-knob-oled'));
      const resolved = await new PriceResolver().resolveBomPricing(bom, {
        runtime: 'web',
        snapshotData: buildBaselineSnapshot(),
      });
      const actions = buildAllSupplierCartActions(resolved);
      expect(actions.length).toBe(resolved.supplierSummaries.length);
    });
  });
});
