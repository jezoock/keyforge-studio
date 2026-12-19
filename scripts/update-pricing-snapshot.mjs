import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PART_CATALOG } from '../packages/bom-engine/dist/index.js';
import {
  buildBaselineSnapshot,
  DEFAULT_EUR_TO_USD_RATE,
  lcscPricingProvider,
  SHOPIFY_SUPPLIER_IDS,
  shopifyStorefrontProvider,
} from '../packages/pricing-engine/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(REPO_ROOT, 'apps', 'web', 'src', 'assets', 'pricing-snapshot.json');

const SEED_ONLY = process.argv.includes('--seed-only');
const FETCH_TIMEOUT_MS = 10_000;
const SHOPIFY_SET = new Set(SHOPIFY_SUPPLIER_IDS);

function sortObjectKeys(record) {
  const sorted = {};
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = record[key];
  }
  return sorted;
}

function sortSnapshot(snapshot) {
  const sortedQuotes = {};
  for (const partKey of Object.keys(snapshot.quotes).sort((a, b) => a.localeCompare(b))) {
    sortedQuotes[partKey] = sortObjectKeys(snapshot.quotes[partKey]);
  }
  return {
    schemaVersion: 1,
    generatedAt: snapshot.generatedAt,
    eurToUsdRate: snapshot.eurToUsdRate,
    quotes: sortedQuotes,
  };
}

async function readExistingSnapshot() {
  try {
    const raw = await fs.readFile(OUTPUT_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.schemaVersion === 1 &&
      parsed.quotes &&
      typeof parsed.quotes === 'object'
    ) {
      return parsed;
    }
  } catch {
    // Missing or unreadable previous snapshot — will seed from catalog baseline.
  }
  return null;
}

async function fetchWithTimeout(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      headers: {
        'User-Agent': 'KeyForge-Studio-Snapshot-Bot/0.1',
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function buildRequestsFromCatalog() {
  const lcscRequests = [];
  const shopifyRequests = [];

  for (const part of PART_CATALOG) {
    for (const listing of part.listings) {
      const req = {
        partKey: part.partKey,
        supplierId: listing.supplier,
        sku: listing.sku,
        quantity: 1,
        ...(part.mpn ? { mpn: part.mpn } : {}),
        ...(part.lcsc ? { lcsc: part.lcsc } : {}),
        ...(listing.shopifyHandle ? { shopifyHandle: listing.shopifyHandle } : {}),
        ...(listing.shopifyVariantId ? { shopifyVariantId: listing.shopifyVariantId } : {}),
        productUrl: listing.productUrl,
        fallbackListing: listing,
      };
      if (listing.supplier === 'lcsc') {
        lcscRequests.push(req);
      } else if (SHOPIFY_SET.has(listing.supplier)) {
        shopifyRequests.push(req);
      }
    }
  }

  return { lcscRequests, shopifyRequests };
}

async function main() {
  const nowIso = new Date().toISOString();
  const baseline = buildBaselineSnapshot(nowIso, DEFAULT_EUR_TO_USD_RATE);
  const existing = await readExistingSnapshot();

  // Seed merged quotes: catalog baseline -> preserve previous snapshot entries where present.
  const mergedQuotes = {};
  for (const [partKey, bySup] of Object.entries(baseline.quotes)) {
    mergedQuotes[partKey] = { ...bySup };
    const prevPart = existing?.quotes?.[partKey];
    if (prevPart && typeof prevPart === 'object') {
      for (const [supId, prevQuote] of Object.entries(prevPart)) {
        if (mergedQuotes[partKey][supId] && prevQuote && typeof prevQuote === 'object') {
          mergedQuotes[partKey][supId] = {
            ...mergedQuotes[partKey][supId],
            ...prevQuote,
            freshness: 'snapshot',
          };
        }
      }
    }
  }

  let liveUpdated = 0;
  let errors = 0;

  if (!SEED_ONLY) {
    const { lcscRequests, shopifyRequests } = buildRequestsFromCatalog();
    const context = {
      httpFetch: fetchWithTimeout,
      credentials: {},
      eurToUsdRate: DEFAULT_EUR_TO_USD_RATE,
      runtime: 'tauri',
      now: () => new Date(),
    };

    try {
      const lcscQuotes = await lcscPricingProvider.fetchQuotes(lcscRequests, context);
      for (const q of lcscQuotes) {
        if (!mergedQuotes[q.partKey]) mergedQuotes[q.partKey] = {};
        mergedQuotes[q.partKey][q.supplierId] = {
          ...q,
          freshness: 'snapshot',
          providerName: 'LCSC Weekly Snapshot',
        };
        liveUpdated += 1;
      }
    } catch (err) {
      errors += 1;
      console.warn('LCSC refresh warning:', err instanceof Error ? err.message : String(err));
    }

    try {
      const shopifyQuotes = await shopifyStorefrontProvider.fetchQuotes(shopifyRequests, context);
      for (const q of shopifyQuotes) {
        if (!mergedQuotes[q.partKey]) mergedQuotes[q.partKey] = {};
        mergedQuotes[q.partKey][q.supplierId] = {
          ...q,
          freshness: 'snapshot',
          providerName: `Snapshot (${q.providerName})`,
        };
        liveUpdated += 1;
      }
    } catch (err) {
      errors += 1;
      console.warn('Shopify refresh warning:', err instanceof Error ? err.message : String(err));
    }
  }

  const finalSnapshot = sortSnapshot({
    schemaVersion: 1,
    generatedAt: SEED_ONLY
      ? baseline.generatedAt
      : liveUpdated > 0
        ? nowIso
        : (existing?.generatedAt ?? nowIso),
    eurToUsdRate: DEFAULT_EUR_TO_USD_RATE,
    quotes: mergedQuotes,
  });

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(finalSnapshot, null, 2)}\n`, 'utf8');

  const partCount = Object.keys(finalSnapshot.quotes).length;
  console.log(
    `Wrote pricing snapshot (${partCount} parts, ${liveUpdated} live updates, ${errors} errors) -> ${path.relative(REPO_ROOT, OUTPUT_PATH)}`,
  );
}

main().catch((err) => {
  console.error('Failed to update pricing snapshot:', err);
  process.exit(1);
});
