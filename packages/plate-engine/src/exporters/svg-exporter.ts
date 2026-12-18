import type {
  PlateCutout,
  PlateCutoutKind,
  PlateLayer,
  Point2D,
  SvgExportOptions,
} from '../types.js';

type SemanticGroupId =
  'outline' | 'switches' | 'stabilizers' | 'peripherals' | 'mounting' | 'relief-cuts' | 'cavities';

const GROUP_ORDER: readonly SemanticGroupId[] = [
  'outline',
  'cavities',
  'switches',
  'stabilizers',
  'peripherals',
  'relief-cuts',
  'mounting',
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt(value: number): string {
  const fixed = value.toFixed(4);
  return fixed.replace(/\.?0+$/, '') || '0';
}

function polygonToPathD(poly: readonly Point2D[]): string {
  if (poly.length === 0) {
    return '';
  }
  const parts: string[] = [];
  for (let i = 0; i < poly.length; i++) {
    const pt = poly[i];
    if (!pt) continue;
    parts.push(`${i === 0 ? 'M' : 'L'} ${fmt(pt.x)} ${fmt(pt.y)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

function getGroupForCutoutKind(kind: PlateCutoutKind): SemanticGroupId {
  switch (kind) {
    case 'switch':
      return 'switches';
    case 'stabilizer':
      return 'stabilizers';
    case 'encoder':
    case 'display':
    case 'trackpad':
    case 'trackball':
    case 'ffc-slot':
      return 'peripherals';
    case 'mounting-hole':
    case 'sbc-mounting-hole':
    case 'reset-hole':
      return 'mounting';
    case 'relief-cut':
      return 'relief-cuts';
    case 'bezel-window':
    case 'spacer-cavity':
    case 'io-slot':
      return 'cavities';
  }
}

function getLaserStrokeColor(group: SemanticGroupId): string {
  switch (group) {
    case 'outline':
      return '#000000';
    case 'switches':
    case 'stabilizers':
    case 'peripherals':
    case 'cavities':
      return '#ff0000';
    case 'mounting':
      return '#0000ff';
    case 'relief-cuts':
      return '#00aa00';
  }
}

function getPreviewStrokeColor(group: SemanticGroupId): string {
  switch (group) {
    case 'outline':
      return '#0f172a';
    case 'switches':
      return '#2563eb';
    case 'stabilizers':
      return '#ea580c';
    case 'peripherals':
      return '#0891b2';
    case 'mounting':
      return '#475569';
    case 'relief-cuts':
      return '#059669';
    case 'cavities':
      return '#6366f1';
  }
}

function renderCutoutElement(cutout: PlateCutout, stroke: string, strokeWidth: number): string {
  const labelAttr = cutout.label ? ` data-label="${escapeXml(cutout.label)}"` : '';
  const keyAttr = cutout.keyId ? ` data-key-id="${escapeXml(cutout.keyId)}"` : '';
  if (cutout.circle) {
    return `    <circle id="${escapeXml(cutout.id)}" cx="${fmt(cutout.circle.cx)}" cy="${fmt(cutout.circle.cy)}" r="${fmt(cutout.circle.radius)}" fill="none" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}"${labelAttr}${keyAttr} />`;
  }
  return `    <path id="${escapeXml(cutout.id)}" d="${polygonToPathD(cutout.polygon)}" fill="none" stroke="${stroke}" stroke-width="${fmt(strokeWidth)}"${labelAttr}${keyAttr} />`;
}

export function exportPlateLayerToSvg(layer: PlateLayer, options: SvgExportOptions = {}): string {
  const mode = options.mode ?? 'laser';
  const includeDimensions = options.includeDimensions ?? false;
  const includeMetadata = options.includeMetadata ?? true;
  const strokeWidthMm = options.strokeWidthMm ?? (mode === 'laser' ? 0.1 : 0.25);

  const dimPad = includeDimensions ? 14 : 0;
  const viewMinX = -dimPad;
  const viewMinY = -dimPad;
  const viewWidth = layer.widthMm + dimPad * 2;
  const viewHeight = layer.heightMm + dimPad * 2;

  const grouped = new Map<SemanticGroupId, PlateCutout[]>();
  for (const id of GROUP_ORDER) {
    grouped.set(id, []);
  }
  for (const cutout of layer.cutouts) {
    const groupId = getGroupForCutoutKind(cutout.kind);
    grouped.get(groupId)?.push(cutout);
  }

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(viewWidth)}mm" height="${fmt(viewHeight)}mm" viewBox="${fmt(viewMinX)} ${fmt(viewMinY)} ${fmt(viewWidth)} ${fmt(viewHeight)}">`,
  ];

  if (includeMetadata) {
    lines.push(
      `  <title>${escapeXml(`KeyForge Studio — ${layer.name} (${fmt(layer.widthMm)}×${fmt(layer.heightMm)}×${fmt(layer.thicknessMm)} mm)`)}</title>`,
    );
    lines.push(
      `  <desc>${escapeXml(`${layer.description} | Material: ${layer.materialHint} | Quantity: ${layer.quantity}`)}</desc>`,
    );
  }

  if (mode === 'preview') {
    const bodyPaths = [
      polygonToPathD(layer.outerContour),
      ...layer.cutouts.map((c) => polygonToPathD(c.polygon)),
    ].join(' ');
    lines.push(
      `  <path id="preview-fill" d="${bodyPaths}" fill="#e2e8f0" fill-rule="evenodd" stroke="none" />`,
    );
  }

  // Outline group
  const outlineStroke =
    mode === 'laser' ? getLaserStrokeColor('outline') : getPreviewStrokeColor('outline');
  lines.push('  <g id="layer-outline">');
  lines.push(
    `    <path id="outer-contour" d="${polygonToPathD(layer.outerContour)}" fill="none" stroke="${outlineStroke}" stroke-width="${fmt(strokeWidthMm)}" />`,
  );
  lines.push('  </g>');

  // Cutout semantic groups
  for (const groupId of GROUP_ORDER) {
    if (groupId === 'outline') continue;
    const cutouts = grouped.get(groupId) ?? [];
    if (cutouts.length === 0) continue;
    const stroke = mode === 'laser' ? getLaserStrokeColor(groupId) : getPreviewStrokeColor(groupId);
    lines.push(`  <g id="layer-${groupId}">`);
    for (const cutout of cutouts) {
      lines.push(renderCutoutElement(cutout, stroke, strokeWidthMm));
    }
    lines.push('  </g>');
  }

  if (includeDimensions) {
    const dimColor = '#64748b';
    const fontSize = Math.max(2.6, Math.min(4.2, layer.heightMm * 0.04));
    const topY = -6;
    const rightX = layer.widthMm + 6;
    lines.push('  <g id="layer-dimensions" font-family="sans-serif" fill="#334155">');
    lines.push(
      `    <line x1="0" y1="${fmt(topY)}" x2="${fmt(layer.widthMm)}" y2="${fmt(topY)}" stroke="${dimColor}" stroke-width="0.2" />`,
    );
    lines.push(
      `    <text x="${fmt(layer.widthMm * 0.5)}" y="${fmt(topY - 1.4)}" text-anchor="middle" font-size="${fmt(fontSize)}">${fmt(layer.widthMm)} mm</text>`,
    );
    lines.push(
      `    <line x1="${fmt(rightX)}" y1="0" x2="${fmt(rightX)}" y2="${fmt(layer.heightMm)}" stroke="${dimColor}" stroke-width="0.2" />`,
    );
    lines.push(
      `    <text x="${fmt(rightX + 2.2)}" y="${fmt(layer.heightMm * 0.5)}" text-anchor="middle" font-size="${fmt(fontSize)}" transform="rotate(90 ${fmt(rightX + 2.2)} ${fmt(layer.heightMm * 0.5)})">${fmt(layer.heightMm)} mm</text>`,
    );
    lines.push('  </g>');
  }

  lines.push('</svg>');
  return `${lines.join('\n')}\n`;
}
