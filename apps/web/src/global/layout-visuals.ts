import type { KeyRole, PhysicalKey, StabilizerSpec } from '@keyforge/core-model';

export const KEY_UNIT_PX = 54;
export const KEY_GAP_PX = 1;
export const CAP_OUTER_RADIUS_PX = 5;
export const CAP_INNER_RADIUS_PX = 3.5;
export const CAP_INSET_SIDE_PX = 5.5;
export const CAP_INSET_TOP_PX = 3.5;
export const CAP_INSET_BOTTOM_PX = 8.5;

export interface RectPx {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface KeycapColors {
  outer: string;
  inner: string;
  border: string;
  stepLine: string;
}

export interface KeycapSwatch {
  name: string;
  color: string;
  textColor: string;
}

export const KEYCAP_SWATCHES: readonly KeycapSwatch[] = [
  { name: 'Dark Slate', color: '#1e293b', textColor: '#f1f5f9' },
  { name: 'GMK Charcoal', color: '#334155', textColor: '#f8fafc' },
  { name: 'WoB', color: '#1a1b1f', textColor: '#f5f5f5' },
  { name: 'BoW', color: '#e6e8ec', textColor: '#18181b' },
  { name: 'Dolch', color: '#6b6f76', textColor: '#f8fafc' },
  { name: 'Cyan Accent', color: '#0284c7', textColor: '#f8fafc' },
  { name: 'Amber Accent', color: '#d97706', textColor: '#0f172a' },
  { name: 'Coral Accent', color: '#e11d48', textColor: '#fff1f2' },
] as const;

export const KEY_ROLE_OPTIONS: readonly { value: KeyRole; label: string }[] = [
  { value: 'switch', label: 'Switch' },
  { value: 'encoder', label: 'Rotary Encoder' },
  { value: 'oled', label: 'OLED Display' },
  { value: 'trackpad', label: 'Trackpad' },
  { value: 'trackball', label: 'Trackball' },
  { value: 'blocker', label: 'Blocker' },
] as const;

export const STABILIZER_OPTIONS: readonly { value: StabilizerSpec; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'none', label: 'None' },
  { value: '2u', label: '2u' },
  { value: '2.25u', label: '2.25u' },
  { value: '2.75u', label: '2.75u' },
  { value: '3u', label: '3u' },
  { value: '6u', label: '6u' },
  { value: '6.25u', label: '6.25u' },
  { value: '7u', label: '7u' },
] as const;

export const ALIGN_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: '0 — Top-left' },
  { value: 1, label: '1 — Center X' },
  { value: 2, label: '2 — Center Y' },
  { value: 3, label: '3 — Center X & Y' },
  { value: 4, label: '4 — Center front (default)' },
  { value: 5, label: '5 — Center front & X' },
  { value: 6, label: '6 — Center front & Y' },
  { value: 7, label: '7 — All centered' },
] as const;

export const PROFILE_OPTIONS: readonly string[] = [
  '',
  'Cherry',
  'OEM',
  'SA',
  'DSA',
  'MT3',
  'XDA',
  'Choc',
] as const;

export interface KleSlotMeta {
  index: number;
  code: string;
  label: string;
  row: 'top' | 'middle' | 'bottom' | 'front';
  col: 'left' | 'center' | 'right';
}

export const KLE_SLOT_META: readonly KleSlotMeta[] = [
  { index: 0, code: 'TL', label: 'Top Left', row: 'top', col: 'left' },
  { index: 1, code: 'TC', label: 'Top Center', row: 'top', col: 'center' },
  { index: 2, code: 'TR', label: 'Top Right', row: 'top', col: 'right' },
  { index: 3, code: 'ML', label: 'Mid Left', row: 'middle', col: 'left' },
  { index: 4, code: 'MC', label: 'Mid Center', row: 'middle', col: 'center' },
  { index: 5, code: 'MR', label: 'Mid Right', row: 'middle', col: 'right' },
  { index: 6, code: 'BL', label: 'Bottom Left', row: 'bottom', col: 'left' },
  { index: 7, code: 'BC', label: 'Bottom Center', row: 'bottom', col: 'center' },
  { index: 8, code: 'BR', label: 'Bottom Right', row: 'bottom', col: 'right' },
  { index: 9, code: 'FL', label: 'Front Left', row: 'front', col: 'left' },
  { index: 10, code: 'FC', label: 'Front Center', row: 'front', col: 'center' },
  { index: 11, code: 'FR', label: 'Front Right', row: 'front', col: 'right' },
] as const;

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function parseHexColor(input: string): [number, number, number] | null {
  const trimmed = input.trim();
  const hex3 = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (hex3?.[1]) {
    const [r, g, b] = hex3[1];
    if (r && g && b) {
      return [Number.parseInt(r + r, 16), Number.parseInt(g + g, 16), Number.parseInt(b + b, 16)];
    }
  }
  const hex6 = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex6?.[1]) {
    const full = hex6[1];
    return [
      Number.parseInt(full.slice(0, 2), 16),
      Number.parseInt(full.slice(2, 4), 16),
      Number.parseInt(full.slice(4, 6), 16),
    ];
  }
  return null;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function shadeHexColor(color: string, factor: number): string {
  const rgb = parseHexColor(color);
  if (!rgb) {
    return color;
  }
  const [r, g, b] = rgb;
  if (factor >= 1) {
    const lift = factor - 1;
    return rgbToHex(r + (255 - r) * lift, g + (255 - g) * lift, b + (255 - b) * lift);
  }
  return rgbToHex(r * factor, g * factor, b * factor);
}

export function normalizeHexInput(color: string, fallback = '#cccccc'): string {
  const rgb = parseHexColor(color);
  return rgb ? rgbToHex(rgb[0], rgb[1], rgb[2]) : fallback;
}

export function getKeycapColors(baseColor: string): KeycapColors {
  const rgb = parseHexColor(baseColor);
  if (!rgb) {
    return {
      outer: '#9ca3af',
      inner: baseColor,
      border: '#4b5563',
      stepLine: '#374151',
    };
  }
  const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  const outer = shadeHexColor(baseColor, luminance > 0.2 ? 0.8 : 0.72);
  const inner = shadeHexColor(baseColor, luminance > 0.85 ? 1.04 : 1.08);
  const border = shadeHexColor(baseColor, luminance > 0.2 ? 0.58 : 1.42);
  const stepLine = shadeHexColor(baseColor, luminance > 0.2 ? 0.65 : 1.5);
  return { outer, inner, border, stepLine };
}

export function hasSecondaryRect(key: PhysicalKey): boolean {
  const w2 = key.w2 > 0 ? key.w2 : key.w;
  const h2 = key.h2 > 0 ? key.h2 : key.h;
  return key.x2 !== 0 || key.y2 !== 0 || w2 !== key.w || h2 !== key.h;
}

export function getKeyRectsPx(key: PhysicalKey): { primary: RectPx; secondary?: RectPx } {
  const primary: RectPx = {
    x: key.x * KEY_UNIT_PX + KEY_GAP_PX,
    y: key.y * KEY_UNIT_PX + KEY_GAP_PX,
    width: Math.max(8, key.w * KEY_UNIT_PX - KEY_GAP_PX * 2),
    height: Math.max(8, key.h * KEY_UNIT_PX - KEY_GAP_PX * 2),
  };

  if (!hasSecondaryRect(key)) {
    return { primary };
  }

  const w2 = key.w2 > 0 ? key.w2 : key.w;
  const h2 = key.h2 > 0 ? key.h2 : key.h;
  const secondary: RectPx = {
    x: (key.x + key.x2) * KEY_UNIT_PX + KEY_GAP_PX,
    y: (key.y + key.y2) * KEY_UNIT_PX + KEY_GAP_PX,
    width: Math.max(8, w2 * KEY_UNIT_PX - KEY_GAP_PX * 2),
    height: Math.max(8, h2 * KEY_UNIT_PX - KEY_GAP_PX * 2),
  };

  return { primary, secondary };
}

export function getInnerCapRect(outer: RectPx): RectPx {
  const sideInset = Math.min(CAP_INSET_SIDE_PX, outer.width * 0.16);
  const topInset = Math.min(CAP_INSET_TOP_PX, outer.height * 0.14);
  const bottomInset = Math.min(CAP_INSET_BOTTOM_PX, outer.height * 0.22);
  return {
    x: outer.x + sideInset,
    y: outer.y + topInset,
    width: Math.max(4, outer.width - sideInset * 2),
    height: Math.max(4, outer.height - topInset - bottomInset),
  };
}

export function kleTextSizeToPx(size: number): number {
  const safe = Number.isFinite(size) && size > 0 ? size : 3;
  return Math.max(7, Math.min(26, Math.round(6 + safe * 1.8)));
}

export interface LegendPosition {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  baseline: 'hanging' | 'central' | 'auto';
  isFront: boolean;
}

const FALLBACK_SLOT_META: KleSlotMeta = {
  index: 4,
  code: 'MC',
  label: 'Mid Center',
  row: 'middle',
  col: 'center',
};

export function getLegendPosition(slotIndex: number, outer: RectPx, inner: RectPx): LegendPosition {
  const meta = KLE_SLOT_META[slotIndex] ?? FALLBACK_SLOT_META;
  const padX = 3.5;
  const padY = 2.5;

  if (meta.row === 'front') {
    const frontY = outer.y + outer.height - 2;
    if (meta.col === 'left') {
      return { x: inner.x + 1, y: frontY, anchor: 'start', baseline: 'auto', isFront: true };
    }
    if (meta.col === 'right') {
      return {
        x: inner.x + inner.width - 1,
        y: frontY,
        anchor: 'end',
        baseline: 'auto',
        isFront: true,
      };
    }
    return {
      x: inner.x + inner.width / 2,
      y: frontY,
      anchor: 'middle',
      baseline: 'auto',
      isFront: true,
    };
  }

  let x = inner.x + padX;
  let anchor: 'start' | 'middle' | 'end' = 'start';
  if (meta.col === 'center') {
    x = inner.x + inner.width / 2;
    anchor = 'middle';
  } else if (meta.col === 'right') {
    x = inner.x + inner.width - padX;
    anchor = 'end';
  }

  let y = inner.y + padY;
  let baseline: 'hanging' | 'central' | 'auto' = 'hanging';
  if (meta.row === 'middle') {
    y = inner.y + inner.height / 2;
    baseline = 'central';
  } else if (meta.row === 'bottom') {
    y = inner.y + inner.height - padY;
    baseline = 'auto';
  }

  return { x, y, anchor, baseline, isFront: false };
}

/**
 * Center-to-center MX stabilizer stem spacing converted to `u` (19.05mm pitch).
 */
export function getStabilizerSpanU(sizeU: number): number {
  if (sizeU >= 7) return 114.3 / 19.05; // 6u
  if (sizeU >= 6.25) return 100.0 / 19.05; // 5.25u
  if (sizeU >= 6) return 76.2 / 19.05; // 4u
  if (sizeU >= 3) return 38.1 / 19.05; // 2u
  return 23.8 / 19.05; // ~1.25u for 2u / 2.25u / 2.75u
}

function rotatePointPx(
  px: number,
  py: number,
  originX: number,
  originY: number,
  angleDeg: number,
): { x: number; y: number } {
  if (angleDeg === 0) {
    return { x: px, y: py };
  }
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - originX;
  const dy = py - originY;
  return {
    x: originX + dx * cos - dy * sin,
    y: originY + dx * sin + dy * cos,
  };
}

export function getKeyWorldBoundsPx(key: PhysicalKey): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const { primary, secondary } = getKeyRectsPx(key);
  const rects = secondary ? [primary, secondary] : [primary];
  const ox = key.rotationX * KEY_UNIT_PX;
  const oy = key.rotationY * KEY_UNIT_PX;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const r of rects) {
    const corners = [
      rotatePointPx(r.x, r.y, ox, oy, key.rotationAngle),
      rotatePointPx(r.x + r.width, r.y, ox, oy, key.rotationAngle),
      rotatePointPx(r.x + r.width, r.y + r.height, ox, oy, key.rotationAngle),
      rotatePointPx(r.x, r.y + r.height, ox, oy, key.rotationAngle),
    ];
    for (const c of corners) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
  }

  return { minX, minY, maxX, maxY };
}

export function keyIntersectsRectPx(key: PhysicalKey, selectionRect: RectPx): boolean {
  const bounds = getKeyWorldBoundsPx(key);
  const selMaxX = selectionRect.x + selectionRect.width;
  const selMaxY = selectionRect.y + selectionRect.height;
  return !(
    bounds.maxX < selectionRect.x ||
    bounds.minX > selMaxX ||
    bounds.maxY < selectionRect.y ||
    bounds.minY > selMaxY
  );
}
