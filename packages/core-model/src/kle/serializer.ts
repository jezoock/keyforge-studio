import type { KleLayout, KleMetadata, PhysicalKey } from '../schema/kle.js';
import { getLabelMapForAlign } from './label-map.js';

export interface SerializeKleOptions {
  includeMetadata?: boolean;
  rawDataFormat?: boolean;
  pretty?: boolean;
}

interface SerializerState {
  x: number;
  y: number;
  rotationAngle: number;
  rotationX: number;
  rotationY: number;
  color: string;
  defaultTextColor: string;
  textColor: (string | undefined)[];
  defaultTextSize: number;
  textSize: (number | undefined)[];
  align: number;
  profile: string;
}

const EPSILON = 1e-6;

function roundKleFloat(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function approxEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPSILON;
}

function createInitialSerializerState(): SerializerState {
  return {
    x: 0,
    y: 0,
    rotationAngle: 0,
    rotationX: 0,
    rotationY: 0,
    color: '#cccccc',
    defaultTextColor: '#000000',
    textColor: [],
    defaultTextSize: 3,
    textSize: [],
    align: 4,
    profile: '',
  };
}

function serializeMetadata(meta: KleMetadata): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};

  if (meta.name) out.name = meta.name;
  if (meta.author) out.author = meta.author;
  if (meta.notes) out.notes = meta.notes;
  if (meta.backcolor && meta.backcolor !== '#eeeeee') out.backcolor = meta.backcolor;
  if (meta.background) out.background = meta.background;
  if (meta.switchMount) out.switchMount = meta.switchMount;
  if (meta.switchBrand) out.switchBrand = meta.switchBrand;
  if (meta.switchType) out.switchType = meta.switchType;
  if (meta.radii) out.radii = meta.radii;
  if (meta.css) out.css = meta.css;
  if (meta.pcb !== undefined) out.pcb = meta.pcb;
  if (meta.plate !== undefined) out.plate = meta.plate;

  return Object.keys(out).length > 0 ? out : null;
}

function isRepresentableWithAlign(key: PhysicalKey, align: number): boolean {
  const labelMap = getLabelMapForAlign(align);
  const supportedSlots = new Set(labelMap.filter((slot) => slot >= 0));
  for (let slot = 0; slot < 12; slot++) {
    if (key.labels[slot] && !supportedSlots.has(slot)) {
      return false;
    }
  }
  return true;
}

function chooseSerializableAlign(key: PhysicalKey): number {
  if (isRepresentableWithAlign(key, key.align)) {
    return key.align;
  }
  if (isRepresentableWithAlign(key, 4)) {
    return 4;
  }
  return 0;
}

function serializeLabels(labels: readonly string[], align: number): string {
  const labelMap = getLabelMapForAlign(align);
  const parts: string[] = [];
  for (let i = 0; i < 12; i++) {
    const ndx = labelMap[i];
    parts.push(ndx !== undefined && ndx >= 0 ? (labels[ndx] ?? '') : '');
  }
  while (parts.length > 0 && parts[parts.length - 1] === '') {
    parts.pop();
  }
  return parts.join('\n');
}

function needsTextColorUpdate(key: PhysicalKey, state: SerializerState): boolean {
  if (key.defaultTextColor !== state.defaultTextColor) {
    return true;
  }
  for (let slot = 0; slot < 12; slot++) {
    if (!key.labels[slot]) {
      continue;
    }
    const desired = key.textColor[slot] ?? key.defaultTextColor;
    const current = state.textColor[slot] ?? state.defaultTextColor;
    if (desired !== current) {
      return true;
    }
  }
  return false;
}

function serializeTextColors(
  key: PhysicalKey,
  align: number,
  state: SerializerState,
): { prop: string; nextDefaultTextColor: string; nextStateColors: (string | undefined)[] } {
  const labelMap = getLabelMapForAlign(align);
  const colors: string[] = [];
  const nextStateColors: (string | undefined)[] = [];

  const primarySlot = labelMap[0];
  const primaryOverride =
    primarySlot !== undefined && primarySlot >= 0 && key.labels[primarySlot]
      ? key.textColor[primarySlot]
      : undefined;
  const effectiveDefault = primaryOverride ?? key.defaultTextColor;

  for (let i = 0; i < 12; i++) {
    const ndx = labelMap[i];
    if (ndx === undefined || ndx < 0) {
      colors.push('');
      continue;
    }
    const hasLabel = Boolean(key.labels[ndx]);
    const desired = hasLabel ? (key.textColor[ndx] ?? key.defaultTextColor) : effectiveDefault;

    if (i === 0) {
      if (effectiveDefault !== state.defaultTextColor) {
        colors.push(effectiveDefault);
      } else {
        colors.push('');
      }
    } else if (hasLabel && desired !== effectiveDefault) {
      colors.push(desired);
      nextStateColors[ndx] = desired;
    } else {
      colors.push('');
    }
  }

  while (colors.length > 0 && colors[colors.length - 1] === '') {
    colors.pop();
  }

  const prop = colors.length > 0 ? colors.join('\n') : effectiveDefault;
  return { prop, nextDefaultTextColor: effectiveDefault, nextStateColors };
}

function needsTextSizeOverrideUpdate(key: PhysicalKey, state: SerializerState): boolean {
  for (let slot = 0; slot < 12; slot++) {
    if (!key.labels[slot]) {
      continue;
    }
    const desired = key.textSize[slot] ?? key.defaultTextSize;
    const current = state.textSize[slot] ?? state.defaultTextSize;
    if (!approxEqual(desired, current)) {
      return true;
    }
  }
  return false;
}

function buildFaArray(
  key: PhysicalKey,
  align: number,
): { fa: number[]; nextStateSizes: (number | undefined)[] } {
  const labelMap = getLabelMapForAlign(align);
  const fa: number[] = [];
  const nextStateSizes: (number | undefined)[] = [];

  for (let i = 0; i < 12; i++) {
    const ndx = labelMap[i];
    if (ndx === undefined || ndx < 0 || !key.labels[ndx]) {
      fa.push(0);
      continue;
    }
    const overrideSize = key.textSize[ndx];
    if (overrideSize !== undefined && !approxEqual(overrideSize, key.defaultTextSize)) {
      const rounded = roundKleFloat(overrideSize);
      fa.push(rounded);
      nextStateSizes[ndx] = rounded;
    } else {
      fa.push(0);
    }
  }

  while (fa.length > 0 && fa[fa.length - 1] === 0) {
    fa.pop();
  }

  return { fa, nextStateSizes };
}

function shouldStartNewRow(key: PhysicalKey, state: SerializerState): boolean {
  if (
    !approxEqual(key.rotationAngle, state.rotationAngle) ||
    !approxEqual(key.rotationX, state.rotationX) ||
    !approxEqual(key.rotationY, state.rotationY)
  ) {
    return true;
  }

  const dy = key.y - state.y;
  if (dy >= 1 - EPSILON) {
    return true;
  }
  if (dy > EPSILON && key.x < state.x - EPSILON) {
    return true;
  }

  return false;
}

export function serializeKleToArray(
  layout: KleLayout,
  options: Pick<SerializeKleOptions, 'includeMetadata'> = {},
): unknown[] {
  const result: unknown[] = [];
  const includeMetadata = options.includeMetadata ?? true;

  if (includeMetadata) {
    const metaObj = serializeMetadata(layout.meta);
    if (metaObj) {
      result.push(metaObj);
    }
  }

  if (layout.keys.length === 0) {
    return result;
  }

  const state = createInitialSerializerState();
  const rows: unknown[][] = [];
  let currentRow: unknown[] = [];

  for (const key of layout.keys) {
    if (currentRow.length > 0 && shouldStartNewRow(key, state)) {
      rows.push(currentRow);
      currentRow = [];
      state.y += 1;
      state.x = state.rotationX;
    }

    const props: Record<string, unknown> = {};

    if (!approxEqual(key.rotationAngle, state.rotationAngle)) {
      const r = roundKleFloat(key.rotationAngle);
      props.r = r;
      state.rotationAngle = r;
    }

    if (!approxEqual(key.rotationX, state.rotationX)) {
      const rx = roundKleFloat(key.rotationX);
      props.rx = rx;
      state.rotationX = rx;
      state.x = state.rotationX;
      state.y = state.rotationY;
    }

    if (!approxEqual(key.rotationY, state.rotationY)) {
      const ry = roundKleFloat(key.rotationY);
      props.ry = ry;
      state.rotationY = ry;
      state.x = state.rotationX;
      state.y = state.rotationY;
    }

    const dx = roundKleFloat(key.x - state.x);
    if (!approxEqual(dx, 0)) {
      props.x = dx;
    }

    const dy = roundKleFloat(key.y - state.y);
    if (!approxEqual(dy, 0)) {
      props.y = dy;
    }

    if (key.color !== state.color) {
      props.c = key.color;
      state.color = key.color;
    }

    if (key.profile !== state.profile) {
      props.p = key.profile;
      state.profile = key.profile;
    }

    const targetAlign = chooseSerializableAlign(key);
    if (targetAlign !== state.align) {
      props.a = targetAlign;
      state.align = targetAlign;
    }

    if (needsTextColorUpdate(key, state)) {
      const { prop, nextDefaultTextColor, nextStateColors } = serializeTextColors(
        key,
        targetAlign,
        state,
      );
      props.t = prop;
      state.defaultTextColor = nextDefaultTextColor;
      state.textColor = nextStateColors;
    }

    let sizeResetViaF = false;
    if (!approxEqual(key.defaultTextSize, state.defaultTextSize)) {
      const f = roundKleFloat(key.defaultTextSize);
      props.f = f;
      state.defaultTextSize = f;
      state.textSize = [];
      sizeResetViaF = true;
    }

    if (needsTextSizeOverrideUpdate(key, state)) {
      const { fa, nextStateSizes } = buildFaArray(key, targetAlign);
      if (fa.length > 0) {
        props.fa = fa;
        state.textSize = nextStateSizes;
      } else if (!sizeResetViaF) {
        props.f = roundKleFloat(key.defaultTextSize);
        state.textSize = [];
      }
    }

    if (!approxEqual(key.w, 1)) {
      props.w = roundKleFloat(key.w);
    }
    if (!approxEqual(key.h, 1)) {
      props.h = roundKleFloat(key.h);
    }
    if (!approxEqual(key.x2, 0)) {
      props.x2 = roundKleFloat(key.x2);
    }
    if (!approxEqual(key.y2, 0)) {
      props.y2 = roundKleFloat(key.y2);
    }
    if (key.w2 > 0 && !approxEqual(key.w2, key.w)) {
      props.w2 = roundKleFloat(key.w2);
    }
    if (key.h2 > 0 && !approxEqual(key.h2, key.h)) {
      props.h2 = roundKleFloat(key.h2);
    }
    if (key.nub) {
      props.n = true;
    }
    if (key.stepped) {
      props.l = true;
    }
    if (key.decal) {
      props.d = true;
    }
    if (key.ghost) {
      props.g = true;
    }

    if (Object.keys(props).length > 0) {
      currentRow.push(props);
    }

    currentRow.push(serializeLabels(key.labels, targetAlign));
    state.x = key.x + key.w;
    state.y = key.y;
  }

  if (currentRow.length > 0) {
    rows.push(currentRow);
  }

  result.push(...rows);
  return result;
}

export function serializeKleLayout(layout: KleLayout, options: SerializeKleOptions = {}): string {
  const arr = serializeKleToArray(layout, { includeMetadata: options.includeMetadata });
  const pretty = options.pretty ?? true;
  const rawDataFormat = options.rawDataFormat ?? false;

  if (rawDataFormat) {
    if (arr.length === 0) {
      return '';
    }
    const separator = pretty ? ',\n' : ',';
    return arr.map((entry) => JSON.stringify(entry)).join(separator);
  }

  if (!pretty) {
    return JSON.stringify(arr);
  }

  if (arr.length === 0) {
    return '[]';
  }
  const lines = arr.map((entry) => `  ${JSON.stringify(entry)}`);
  return `[\n${lines.join(',\n')}\n]`;
}
