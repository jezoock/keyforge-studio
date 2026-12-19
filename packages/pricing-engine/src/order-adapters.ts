import { getSupplierMeta, SUPPLIER_DIRECTORY, type SupplierId } from '@keyforge/bom-engine';
import type { Currency } from '@keyforge/core-model';
import { formatCurrencyAmount, roundMoney } from './currency.js';
import type {
  OrderCartLine,
  ResolvedBomResult,
  SupplierCartAction,
  SupplierOrderAdapter,
} from './types.js';

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function summarizeLines(lines: readonly OrderCartLine[]) {
  const itemCount = lines.length;
  const totalUnits = lines.reduce((sum, l) => sum + l.quantity, 0);
  const subtotalEur = roundMoney(lines.reduce((sum, l) => sum + l.lineTotalEur, 0));
  const subtotalUsd = roundMoney(lines.reduce((sum, l) => sum + l.lineTotalUsd, 0));
  return { itemCount, totalUnits, subtotalEur, subtotalUsd };
}

function createShopifyAdapter(supplierId: SupplierId): SupplierOrderAdapter {
  const meta = getSupplierMeta(supplierId);
  const domain = meta.shopifyDomain ?? meta.baseUrl.replace(/^https?:\/\//, '');

  return {
    supplierId,
    adapterKind: 'shopify-cart-url',
    supportsDirectDraftApi: false,
    buildCartAction(lines: readonly OrderCartLine[]): SupplierCartAction {
      const summary = summarizeLines(lines);
      const cartEntries: string[] = [];
      let missingVariantCount = 0;

      for (const line of lines) {
        if (line.shopifyVariantId && /^\d+$/.test(line.shopifyVariantId.trim())) {
          cartEntries.push(`${line.shopifyVariantId.trim()}:${Math.max(1, line.quantity)}`);
        } else {
          missingVariantCount += 1;
        }
      }

      const warnings: string[] = [];
      let url: string;
      let actionLabel: string;

      if (cartEntries.length > 0) {
        url = `https://${domain}/cart/${cartEntries.join(',')}`;
        actionLabel =
          missingVariantCount > 0
            ? `Open Cart (${cartEntries.length}/${lines.length})`
            : '1-Click Shopify Cart';
        if (missingVariantCount > 0) {
          warnings.push(
            `${missingVariantCount} item(s) lack a live Shopify variant ID; refresh prices on Desktop to add all items automatically.`,
          );
        }
      } else {
        const firstUrl = lines.find((l) => l.productUrl)?.productUrl;
        const firstSku = lines[0]?.sku ?? '';
        url =
          firstUrl || `https://${domain}/search?q=${encodeURIComponent(firstSku || 'keyboard')}`;
        actionLabel = `Open ${meta.name}`;
        warnings.push(
          'Live Shopify variant IDs are not cached yet. Refresh live prices on Desktop (or open products manually) for 1-click cart links.',
        );
      }

      return {
        supplierId,
        supplierName: meta.name,
        kind: 'shopify-cart-url',
        actionLabel,
        ...summary,
        url,
        missingVariantCount,
        warnings,
        lines: [...lines],
      };
    },
  };
}

function createCsvAdapter(
  supplierId: SupplierId,
  config: {
    filenameSuffix: string;
    actionLabel: string;
    headers: readonly string[];
    rowForLine: (line: OrderCartLine) => string[];
    hint?: string;
  },
): SupplierOrderAdapter {
  const meta = getSupplierMeta(supplierId);

  return {
    supplierId,
    adapterKind: 'csv-import',
    supportsDirectDraftApi: false,
    buildCartAction(lines: readonly OrderCartLine[]): SupplierCartAction {
      const summary = summarizeLines(lines);
      const rows = [
        config.headers.map(escapeCsvCell).join(','),
        ...lines.map((line) => config.rowForLine(line).map(escapeCsvCell).join(',')),
      ];
      return {
        supplierId,
        supplierName: meta.name,
        kind: 'csv-import',
        actionLabel: config.actionLabel,
        ...summary,
        csvFilename: `${supplierId}-${config.filenameSuffix}.csv`,
        csvContent: `${rows.join('\n')}\n`,
        csvMimeType: 'text/csv;charset=utf-8',
        warnings: config.hint ? [config.hint] : [],
        lines: [...lines],
      };
    },
  };
}

function createShoppingListAdapter(supplierId: SupplierId): SupplierOrderAdapter {
  const meta = getSupplierMeta(supplierId);

  return {
    supplierId,
    adapterKind: 'shopping-list',
    supportsDirectDraftApi: false,
    buildCartAction(lines: readonly OrderCartLine[], currency: Currency): SupplierCartAction {
      const summary = summarizeLines(lines);
      const totalAmt = currency === 'EUR' ? summary.subtotalEur : summary.subtotalUsd;
      const bodyLines = lines.map((line) => {
        const lineAmt = currency === 'EUR' ? line.lineTotalEur : line.lineTotalUsd;
        return `- ${line.quantity}× ${line.name} [${line.sku}] — ${formatCurrencyAmount(lineAmt, currency)}${line.productUrl ? ` (${line.productUrl})` : ''}`;
      });
      const shoppingListText = [
        `${meta.name} Shopping List (${summary.itemCount} lines, ${summary.totalUnits} units, est. ${formatCurrencyAmount(totalAmt, currency)})`,
        '',
        ...bodyLines,
        '',
      ].join('\n');

      return {
        supplierId,
        supplierName: meta.name,
        kind: 'shopping-list',
        actionLabel: 'Copy / Download List',
        ...summary,
        url: lines.find((l) => l.productUrl)?.productUrl ?? meta.baseUrl,
        shoppingListText,
        warnings: [],
        lines: [...lines],
      };
    },
  };
}

const ADAPTER_REGISTRY: Record<SupplierId, SupplierOrderAdapter> = {
  splitkb: createShopifyAdapter('splitkb'),
  keygem: createShopifyAdapter('keygem'),
  keycapsss: createShopifyAdapter('keycapsss'),
  '42keebs': createShopifyAdapter('42keebs'),
  oblotzky: createShopifyAdapter('oblotzky'),
  pimoroni: createShopifyAdapter('pimoroni'),
  thepihut: createShopifyAdapter('thepihut'),
  lcsc: createCsvAdapter('lcsc', {
    filenameSuffix: 'bom-import',
    actionLabel: 'Download LCSC CSV',
    headers: ['LCSC Part Number', 'Quantity', 'Customer NO.'],
    rowForLine: (l) => [l.sku, String(Math.max(1, l.quantity)), l.customerRef ?? l.partKey],
  }),
  jlcpcb: createCsvAdapter('jlcpcb', {
    filenameSuffix: 'bom-import',
    actionLabel: 'Download JLCPCB CSV',
    headers: ['LCSC Part Number', 'Quantity', 'Customer NO.'],
    rowForLine: (l) => [l.sku, String(Math.max(1, l.quantity)), l.customerRef ?? l.partKey],
  }),
  mouser: createCsvAdapter('mouser', {
    filenameSuffix: 'bom-import',
    actionLabel: 'Download Mouser CSV',
    headers: ['Mouser Part Number', 'Mfr Part Number', 'Quantity'],
    rowForLine: (l) => [l.sku, l.customerRef ?? l.partKey, String(Math.max(1, l.quantity))],
  }),
  digikey: createCsvAdapter('digikey', {
    filenameSuffix: 'fastadd',
    actionLabel: 'Download DigiKey CSV',
    headers: ['DigiKey Part Number', 'Manufacturer Part Number', 'Quantity'],
    rowForLine: (l) => [l.sku, l.customerRef ?? l.partKey, String(Math.max(1, l.quantity))],
  }),
  tme: createCsvAdapter('tme', {
    filenameSuffix: 'quick-order',
    actionLabel: 'Download TME CSV',
    headers: ['Symbol', 'Quantity'],
    rowForLine: (l) => [l.sku, String(Math.max(1, l.quantity))],
  }),
  kubii: createShoppingListAdapter('kubii'),
  gotronic: createShoppingListAdapter('gotronic'),
};

export function getOrderAdapter(supplierId: SupplierId): SupplierOrderAdapter {
  const adapter = ADAPTER_REGISTRY[supplierId];
  if (!adapter) {
    throw new Error(`No order adapter registered for supplier "${supplierId}".`);
  }
  return adapter;
}

export function listOrderAdapters(): readonly SupplierOrderAdapter[] {
  return SUPPLIER_DIRECTORY.map((meta) => ADAPTER_REGISTRY[meta.id]);
}

export function buildAllSupplierCartActions(resolved: ResolvedBomResult): SupplierCartAction[] {
  const bySupplier = new Map<
    string,
    { supplierId?: SupplierId; name: string; lines: OrderCartLine[] }
  >();

  for (const item of resolved.items) {
    if (item.orderQty <= 0) continue;
    const key = item.selectedSupplierId ?? `custom:${item.selectedSupplier}`;
    const line: OrderCartLine = {
      partKey: item.partKey,
      name: item.name,
      sku: item.sku,
      quantity: item.orderQty,
      unitPriceEur: item.unitPriceEur,
      unitPriceUsd: item.unitPriceUsd,
      lineTotalEur: item.lineTotalEur,
      lineTotalUsd: item.lineTotalUsd,
      productUrl: item.productUrl,
      ...(item.shopifyVariantId ? { shopifyVariantId: item.shopifyVariantId } : {}),
      customerRef: item.mpn ?? item.partKey,
    };

    const existing = bySupplier.get(key);
    if (existing) {
      existing.lines.push(line);
    } else {
      bySupplier.set(key, {
        ...(item.selectedSupplierId ? { supplierId: item.selectedSupplierId } : {}),
        name: item.selectedSupplier,
        lines: [line],
      });
    }
  }

  const actions: SupplierCartAction[] = [];
  for (const group of bySupplier.values()) {
    if (group.supplierId) {
      actions.push(
        getOrderAdapter(group.supplierId).buildCartAction(group.lines, resolved.currency),
      );
    } else {
      const summary = summarizeLines(group.lines);
      const totalAmt = resolved.currency === 'EUR' ? summary.subtotalEur : summary.subtotalUsd;
      actions.push({
        supplierName: group.name,
        kind: 'shopping-list',
        actionLabel: 'Copy / Download List',
        ...summary,
        shoppingListText: [
          `${group.name} Shopping List (${summary.itemCount} lines, ${summary.totalUnits} units, est. ${formatCurrencyAmount(totalAmt, resolved.currency)})`,
          '',
          ...group.lines.map((l) => `- ${l.quantity}× ${l.name} [${l.sku}]`),
          '',
        ].join('\n'),
        warnings: [],
        lines: group.lines,
      });
    }
  }

  return actions.sort((a, b) => a.supplierName.localeCompare(b.supplierName));
}
