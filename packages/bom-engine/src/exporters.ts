import type { BomCategory, KeyboardProject } from '@keyforge/core-model';
import { buildPcbDesign, generateJlcpcbBomCsv, generateJlcpcbCplCsv } from '@keyforge/pcb-engine';
import type { BomCalculationResult, BomLineItem } from './types.js';

const CATEGORY_LABELS: Record<BomCategory, string> = {
  controller: 'Microcontroller & Sockets',
  switches: 'Switches & Hotswap Sockets',
  diodes: 'Matrix Diodes',
  stabilizers: 'Stabilizers',
  keycaps: 'Keycaps',
  peripherals: 'Peripherals & RGB',
  power: 'Power, Battery & Charging',
  sbc: 'Integrated SBC & Cyberdeck',
  pcb: 'PCB Fabrication',
  plate: 'Switch Plate & Acoustic Foam',
  case: 'Case & Enclosure',
  fasteners: 'Fasteners & Hardware',
  other: 'Passives & Miscellaneous',
};

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatMoney(amount: number, currency: 'EUR' | 'USD'): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  return `${symbol}${amount.toFixed(2)}`;
}

function formatUnitPrice(amount: number, currency: 'EUR' | 'USD'): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  const decimals = amount > 0 && amount < 0.05 ? 4 : 2;
  return `${symbol}${amount.toFixed(decimals)}`;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function exportBomToCsv(bom: BomCalculationResult): string {
  const headers = [
    'Part Key',
    'Category',
    'Name',
    'MPN',
    'LCSC',
    'Designators',
    'Required Qty',
    'Spare Qty',
    'Order Qty',
    'Unit',
    'Supplier',
    'SKU',
    'Unit Price',
    'Line Total',
    'Currency',
    'SMT Eligible',
    'Product URL',
    'Notes',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const item of bom.items) {
    const cells = [
      item.partKey,
      item.category,
      item.name,
      item.mpn ?? '',
      item.lcsc ?? '',
      item.designators.join('; '),
      String(item.requiredQty),
      String(item.spareQty),
      String(item.orderQty),
      item.unit,
      item.selectedSupplier,
      item.sku,
      item.unitPrice.toFixed(item.unitPrice > 0 && item.unitPrice < 0.05 ? 4 : 2),
      item.lineTotal.toFixed(2),
      bom.currency,
      item.smtAssemblyEligible ? 'Yes' : 'No',
      item.productUrl,
      item.notes,
    ];
    rows.push(cells.map(escapeCsvCell).join(','));
  }

  return `${rows.join('\n')}\n`;
}

export function exportBomToJlcpcbFiles(project: KeyboardProject): {
  bomCsv: string;
  cplCsv: string;
} {
  const design = buildPcbDesign(project);
  return {
    bomCsv: generateJlcpcbBomCsv(design),
    cplCsv: generateJlcpcbCplCsv(design),
  };
}

export function exportBomToMarkdown(bom: BomCalculationResult): string {
  const lines: string[] = [];

  lines.push(`# Bill of Materials — ${bom.projectName}`);
  lines.push('');
  lines.push(
    `**Project Slug:** \`${bom.projectSlug}\` | **Currency:** ${bom.currency} | **Spare Margin:** ${bom.spareMarginPercent}% | **PCB Batch Qty:** ${bom.pcbQuantity}`,
  );
  lines.push('');

  // Cost Summary
  lines.push('## Cost Summary');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('| --- | ---: |');
  lines.push(`| Active Line Items | ${bom.stats.activeLineItems} |`);
  lines.push(`| Total Order Units | ${bom.stats.totalOrderUnits} |`);
  lines.push(`| Unique Suppliers | ${bom.stats.uniqueSuppliers} |`);
  lines.push(`| Parts Subtotal | ${formatMoney(bom.totals.partsSubtotal, bom.currency)} |`);
  lines.push(
    `| Estimated Shipping | ${bom.includeShippingEstimate ? formatMoney(bom.totals.estimatedShipping, bom.currency) : 'Excluded'} |`,
  );
  lines.push(`| **Grand Total** | **${formatMoney(bom.totals.grandTotal, bom.currency)}** |`);
  lines.push('');

  // Category Breakdown
  if (bom.categorySummaries.length > 0) {
    lines.push('## Category Breakdown');
    lines.push('');
    lines.push('| Category | Line Items | Total Units | Subtotal |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const cat of bom.categorySummaries) {
      lines.push(
        `| ${CATEGORY_LABELS[cat.category]} | ${cat.itemCount} | ${cat.totalUnits} | ${formatMoney(cat.subtotal, bom.currency)} |`,
      );
    }
    lines.push('');
  }

  // Grouped Parts Tables
  const byCategory = new Map<BomCategory, BomLineItem[]>();
  for (const item of bom.items) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }

  for (const catSummary of bom.categorySummaries) {
    const items = byCategory.get(catSummary.category);
    if (!items || items.length === 0) continue;

    lines.push(`## ${CATEGORY_LABELS[catSummary.category]}`);
    lines.push('');
    lines.push(
      '| Component | MPN / LCSC | Req | Spare | Order | Supplier | Unit Price | Line Total |',
    );
    lines.push('| --- | --- | ---: | ---: | ---: | --- | ---: | ---: |');

    for (const item of items) {
      const ids = [item.mpn, item.lcsc].filter(Boolean).join(' / ') || '—';
      const supplierCell = item.productUrl
        ? `[${escapeMarkdownCell(item.selectedSupplier)} (${escapeMarkdownCell(item.sku)})](${item.productUrl})`
        : `${escapeMarkdownCell(item.selectedSupplier)} (${escapeMarkdownCell(item.sku)})`;

      lines.push(
        `| ${escapeMarkdownCell(item.name)} | ${escapeMarkdownCell(ids)} | ${item.requiredQty} | ${item.spareQty} | ${item.orderQty} | ${supplierCell} | ${formatUnitPrice(item.unitPrice, bom.currency)} | ${formatMoney(item.lineTotal, bom.currency)} |`,
      );
    }
    lines.push('');
  }

  // Keycap Width Breakdown
  if (bom.keycapBreakdown.length > 0) {
    lines.push('## Keycap Width Breakdown');
    lines.push('');
    lines.push('| Width | Label | Qty | Stabilized | Notes |');
    lines.push('| ---: | --- | ---: | :---: | --- |');
    for (const entry of bom.keycapBreakdown) {
      lines.push(
        `| ${entry.widthU}u | ${escapeMarkdownCell(entry.label)} | ${entry.quantity} | ${entry.stabilized ? 'Yes' : 'No'} | ${escapeMarkdownCell(entry.notes ?? '—')} |`,
      );
    }
    lines.push('');
  }

  // Excluded Items Note
  if (bom.excludedItems.length > 0) {
    lines.push('## Excluded Items');
    lines.push('');
    lines.push(
      `The following ${bom.excludedItems.length} line item(s) were excluded via project BOM overrides:`,
    );
    lines.push('');
    for (const item of bom.excludedItems) {
      const reason = item.notes ? ` — ${item.notes}` : '';
      lines.push(`- \`${item.partKey}\`: ${item.name} (qty ${item.orderQty})${reason}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function exportBomToJson(bom: BomCalculationResult): string {
  return `${JSON.stringify(bom, null, 2)}\n`;
}
