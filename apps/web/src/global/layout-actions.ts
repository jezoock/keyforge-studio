import { createEmptyLabels, type KeyRole, type PhysicalKey } from '@keyforge/core-model';

export type SpecialZoneKind = 'encoder' | 'oled' | 'trackpad' | 'trackball';

export type QuickKeyShape =
  'standard-1u' | 'iso-enter' | 'stepped-caps' | 'space-625u' | 'space-7u';

export type KeyPatch = Partial<
  Omit<PhysicalKey, 'id' | 'labels' | 'textColor' | 'textSize' | 'moduleId'>
> & {
  labels?: string[];
  textColor?: (string | undefined)[];
  textSize?: (number | undefined)[];
  moduleId?: string | undefined;
};

export interface CreateKeyResult {
  keys: PhysicalKey[];
  newKey: PhysicalKey;
}

export interface DuplicateKeysResult {
  keys: PhysicalKey[];
  newIds: string[];
}

export function roundU(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function clampDimensionU(value: number, min = 0.5): number {
  if (!Number.isFinite(value)) {
    return roundU(min);
  }
  return roundU(Math.max(min, value));
}

function normalizeLabels(labels?: readonly string[]): string[] {
  const out = createEmptyLabels();
  if (!labels) {
    return out;
  }
  for (let i = 0; i < 12; i++) {
    out[i] = labels[i] ?? '';
  }
  return out;
}

export function cloneKey(key: PhysicalKey): PhysicalKey {
  const cloned: PhysicalKey = {
    ...key,
    labels: normalizeLabels(key.labels),
    textColor: key.textColor.slice(0, 12),
    textSize: key.textSize.slice(0, 12),
    matrix: key.matrix ? { row: key.matrix.row, col: key.matrix.col } : null,
  };
  if (key.moduleId === undefined) {
    delete cloned.moduleId;
  }
  return cloned;
}

export function generateNextKeyId(keys: readonly PhysicalKey[], prefix = 'key'): string {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`^${escapedPrefix}-(\\d+)$`);
  const existingIds = new Set<string>();
  let maxIndex = -1;

  for (const key of keys) {
    existingIds.add(key.id);
    const match = matcher.exec(key.id);
    if (match?.[1] !== undefined) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isInteger(parsed) && parsed > maxIndex) {
        maxIndex = parsed;
      }
    }
  }

  let candidateIndex = maxIndex + 1;
  let candidate = `${prefix}-${candidateIndex}`;
  while (existingIds.has(candidate)) {
    candidateIndex += 1;
    candidate = `${prefix}-${candidateIndex}`;
  }
  return candidate;
}

function generateNextModuleId(keys: readonly PhysicalKey[], prefix: string): string {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`^${escapedPrefix}-(\\d+)$`);
  const existing = new Set<string>();
  let maxNum = 0;

  for (const key of keys) {
    if (!key.moduleId) {
      continue;
    }
    existing.add(key.moduleId);
    const match = matcher.exec(key.moduleId);
    if (match?.[1] !== undefined) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isInteger(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }

  let next = maxNum + 1;
  let candidate = `${prefix}-${next}`;
  while (existing.has(candidate)) {
    next += 1;
    candidate = `${prefix}-${next}`;
  }
  return candidate;
}

function findLastSelectedAnchor(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
): PhysicalKey | undefined {
  if (selectedIds.length > 0) {
    const selectedSet = new Set(selectedIds);
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = keys[i];
      if (key && selectedSet.has(key.id)) {
        return key;
      }
    }
  }

  let best: PhysicalKey | undefined;
  for (const key of keys) {
    if (!best) {
      best = key;
      continue;
    }
    if (key.y > best.y || (key.y === best.y && key.x + key.w > best.x + best.w)) {
      best = key;
    }
  }
  return best;
}

function buildKey(
  id: string,
  x: number,
  y: number,
  styleSource: PhysicalKey | undefined,
  overrides: Partial<PhysicalKey> = {},
): PhysicalKey {
  const w = clampDimensionU(overrides.w ?? 1, 0.5);
  const h = clampDimensionU(overrides.h ?? 1, 0.5);
  const w2 =
    overrides.w2 !== undefined && Number.isFinite(overrides.w2) && overrides.w2 >= 0
      ? roundU(overrides.w2)
      : w;
  const h2 =
    overrides.h2 !== undefined && Number.isFinite(overrides.h2) && overrides.h2 >= 0
      ? roundU(overrides.h2)
      : h;

  const alignCandidate = overrides.align ?? styleSource?.align ?? 4;
  const align = Number.isInteger(alignCandidate) ? Math.min(7, Math.max(0, alignCandidate)) : 4;

  const textSizeCandidate = overrides.defaultTextSize ?? styleSource?.defaultTextSize ?? 3;
  const defaultTextSize =
    Number.isFinite(textSizeCandidate) && textSizeCandidate > 0 ? textSizeCandidate : 3;

  const key: PhysicalKey = {
    id,
    x: roundU(overrides.x ?? x),
    y: roundU(overrides.y ?? y),
    w,
    h,
    x2: roundU(overrides.x2 ?? 0),
    y2: roundU(overrides.y2 ?? 0),
    w2,
    h2,
    rotationAngle: roundU(overrides.rotationAngle ?? styleSource?.rotationAngle ?? 0),
    rotationX: roundU(overrides.rotationX ?? styleSource?.rotationX ?? 0),
    rotationY: roundU(overrides.rotationY ?? styleSource?.rotationY ?? 0),
    color: overrides.color ?? styleSource?.color ?? '#cccccc',
    defaultTextColor: overrides.defaultTextColor ?? styleSource?.defaultTextColor ?? '#000000',
    textColor: overrides.textColor ? overrides.textColor.slice(0, 12) : [],
    defaultTextSize,
    textSize: overrides.textSize ? overrides.textSize.slice(0, 12) : [],
    labels: normalizeLabels(overrides.labels),
    align,
    profile: overrides.profile ?? styleSource?.profile ?? '',
    nub: overrides.nub ?? false,
    stepped: overrides.stepped ?? false,
    decal: overrides.decal ?? false,
    ghost: overrides.ghost ?? false,
    role: overrides.role ?? 'switch',
    stabilizer: overrides.stabilizer ?? 'auto',
    matrix: overrides.matrix ? { row: overrides.matrix.row, col: overrides.matrix.col } : null,
  };

  if (overrides.moduleId && overrides.moduleId.trim().length > 0) {
    key.moduleId = overrides.moduleId.trim();
  }

  return key;
}

function isRectangularKey(key: PhysicalKey): boolean {
  const effectiveW2 = key.w2 > 0 ? key.w2 : key.w;
  const effectiveH2 = key.h2 > 0 ? key.h2 : key.h;
  return key.x2 === 0 && key.y2 === 0 && effectiveW2 === key.w && effectiveH2 === key.h;
}

export function createKeyAfterSelection(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  overrides: Partial<PhysicalKey> = {},
): CreateKeyResult {
  const anchor = findLastSelectedAnchor(keys, selectedIds);
  const nextX = anchor ? roundU(anchor.x + anchor.w) : 0;
  const nextY = anchor ? roundU(anchor.y) : 0;
  const id = overrides.id ?? generateNextKeyId(keys);
  const newKey = buildKey(id, nextX, nextY, anchor, overrides);

  return {
    keys: [...keys.map(cloneKey), newKey],
    newKey,
  };
}

export function createKeyOnNewRow(
  keys: readonly PhysicalKey[],
  overrides: Partial<PhysicalKey> = {},
): CreateKeyResult {
  let maxRowY = -1;
  let styleSource: PhysicalKey | undefined;

  for (const key of keys) {
    if (key.y > maxRowY) {
      maxRowY = key.y;
      styleSource = key;
    }
  }

  const nextY = keys.length > 0 ? roundU(maxRowY + 1) : 0;
  const id = overrides.id ?? generateNextKeyId(keys);
  const newKey = buildKey(id, 0, nextY, styleSource, {
    rotationAngle: 0,
    rotationX: 0,
    rotationY: 0,
    ...overrides,
  });

  return {
    keys: [...keys.map(cloneKey), newKey],
    newKey,
  };
}

interface SpecialZoneSpec {
  role: KeyRole;
  modulePrefix: string;
  w: number;
  h: number;
  color: string;
  defaultTextColor: string;
  label: string;
}

const SPECIAL_ZONE_SPECS: Record<SpecialZoneKind, SpecialZoneSpec> = {
  encoder: {
    role: 'encoder',
    modulePrefix: 'encoder',
    w: 1,
    h: 1,
    color: '#334155',
    defaultTextColor: '#f8fafc',
    label: 'EC11',
  },
  oled: {
    role: 'oled',
    modulePrefix: 'display',
    w: 2,
    h: 0.75,
    color: '#0f172a',
    defaultTextColor: '#38bdf8',
    label: 'OLED',
  },
  trackpad: {
    role: 'trackpad',
    modulePrefix: 'trackpad',
    w: 2.25,
    h: 2.1,
    color: '#1e293b',
    defaultTextColor: '#38bdf8',
    label: 'Trackpad',
  },
  trackball: {
    role: 'trackball',
    modulePrefix: 'trackball',
    w: 2,
    h: 2,
    color: '#7f1d1d',
    defaultTextColor: '#fef2f2',
    label: 'Trackball',
  },
};

export function createSpecialZoneKey(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  kind: SpecialZoneKind,
): CreateKeyResult {
  const spec = SPECIAL_ZONE_SPECS[kind];
  const labels = createEmptyLabels();
  labels[4] = spec.label;

  return createKeyAfterSelection(keys, selectedIds, {
    w: spec.w,
    h: spec.h,
    w2: spec.w,
    h2: spec.h,
    x2: 0,
    y2: 0,
    color: spec.color,
    defaultTextColor: spec.defaultTextColor,
    align: 7,
    labels,
    role: spec.role,
    stabilizer: 'none',
    moduleId: generateNextModuleId(keys, spec.modulePrefix),
  });
}

export function duplicateKeys(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
): DuplicateKeysResult {
  const selectedSet = new Set(selectedIds);
  const sources = keys.filter((key) => selectedSet.has(key.id));
  const nextKeys = keys.map(cloneKey);
  const newIds: string[] = [];

  if (sources.length === 0) {
    return { keys: nextKeys, newIds };
  }

  const singleSource = sources.length === 1 ? sources[0] : undefined;

  for (const source of sources) {
    const newId = generateNextKeyId(nextKeys);
    const dx = singleSource ? roundU(source.w) : 0.25;
    const dy = singleSource ? 0 : 0.25;
    const duplicate = cloneKey(source);
    duplicate.id = newId;
    duplicate.x = roundU(source.x + dx);
    duplicate.y = roundU(source.y + dy);
    duplicate.matrix = null;

    if (source.moduleId) {
      const prefixMatch = /^(.*)-\d+$/.exec(source.moduleId);
      const prefix = prefixMatch?.[1] ?? source.moduleId;
      duplicate.moduleId = generateNextModuleId(nextKeys, prefix);
    }

    nextKeys.push(duplicate);
    newIds.push(newId);
  }

  return { keys: nextKeys, newIds };
}

export function deleteKeys(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
): PhysicalKey[] {
  const selectedSet = new Set(selectedIds);
  return keys.filter((key) => !selectedSet.has(key.id)).map(cloneKey);
}

export function moveKeys(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  dxU: number,
  dyU: number,
): PhysicalKey[] {
  const selectedSet = new Set(selectedIds);
  const safeDx = Number.isFinite(dxU) ? dxU : 0;
  const safeDy = Number.isFinite(dyU) ? dyU : 0;

  return keys.map((key) => {
    const copy = cloneKey(key);
    if (!selectedSet.has(key.id)) {
      return copy;
    }
    copy.x = roundU(copy.x + safeDx);
    copy.y = roundU(copy.y + safeDy);
    return copy;
  });
}

export function resizeKeys(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  dwU: number,
  dhU: number,
): PhysicalKey[] {
  const selectedSet = new Set(selectedIds);
  const safeDw = Number.isFinite(dwU) ? dwU : 0;
  const safeDh = Number.isFinite(dhU) ? dhU : 0;

  return keys.map((key) => {
    const copy = cloneKey(key);
    if (!selectedSet.has(key.id)) {
      return copy;
    }
    const wasRectangular = isRectangularKey(key);
    copy.w = clampDimensionU(key.w + safeDw, 0.5);
    copy.h = clampDimensionU(key.h + safeDh, 0.5);
    if (wasRectangular) {
      copy.w2 = copy.w;
      copy.h2 = copy.h;
    }
    return copy;
  });
}

export function patchKeys(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  patch: KeyPatch,
): PhysicalKey[] {
  const selectedSet = new Set(selectedIds);
  const hasModuleIdPatch = Object.hasOwn(patch, 'moduleId');

  return keys.map((key) => {
    const copy = cloneKey(key);
    if (!selectedSet.has(key.id)) {
      return copy;
    }

    const wasRectangular = isRectangularKey(key);

    if (patch.x !== undefined && Number.isFinite(patch.x)) {
      copy.x = roundU(patch.x);
    }
    if (patch.y !== undefined && Number.isFinite(patch.y)) {
      copy.y = roundU(patch.y);
    }
    if (patch.w !== undefined && Number.isFinite(patch.w)) {
      copy.w = clampDimensionU(patch.w, 0.5);
    }
    if (patch.h !== undefined && Number.isFinite(patch.h)) {
      copy.h = clampDimensionU(patch.h, 0.5);
    }
    if (patch.x2 !== undefined && Number.isFinite(patch.x2)) {
      copy.x2 = roundU(patch.x2);
    }
    if (patch.y2 !== undefined && Number.isFinite(patch.y2)) {
      copy.y2 = roundU(patch.y2);
    }
    if (patch.w2 !== undefined && Number.isFinite(patch.w2)) {
      copy.w2 = roundU(Math.max(0, patch.w2));
    } else if (wasRectangular && patch.w !== undefined && patch.x2 === undefined) {
      copy.w2 = copy.w;
    }
    if (patch.h2 !== undefined && Number.isFinite(patch.h2)) {
      copy.h2 = roundU(Math.max(0, patch.h2));
    } else if (wasRectangular && patch.h !== undefined && patch.y2 === undefined) {
      copy.h2 = copy.h;
    }

    if (patch.rotationAngle !== undefined && Number.isFinite(patch.rotationAngle)) {
      copy.rotationAngle = roundU(patch.rotationAngle);
    }
    if (patch.rotationX !== undefined && Number.isFinite(patch.rotationX)) {
      copy.rotationX = roundU(patch.rotationX);
    }
    if (patch.rotationY !== undefined && Number.isFinite(patch.rotationY)) {
      copy.rotationY = roundU(patch.rotationY);
    }

    if (patch.color !== undefined) {
      copy.color = patch.color;
    }
    if (patch.defaultTextColor !== undefined) {
      copy.defaultTextColor = patch.defaultTextColor;
    }
    if (patch.textColor !== undefined) {
      copy.textColor = patch.textColor.slice(0, 12);
    }
    if (
      patch.defaultTextSize !== undefined &&
      Number.isFinite(patch.defaultTextSize) &&
      patch.defaultTextSize > 0
    ) {
      copy.defaultTextSize = roundU(patch.defaultTextSize);
    }
    if (patch.textSize !== undefined) {
      copy.textSize = patch.textSize.slice(0, 12);
    }
    if (patch.labels !== undefined) {
      copy.labels = normalizeLabels(patch.labels);
    }
    if (patch.align !== undefined && Number.isFinite(patch.align)) {
      copy.align = Math.min(7, Math.max(0, Math.round(patch.align)));
    }
    if (patch.profile !== undefined) {
      copy.profile = patch.profile;
    }

    if (patch.nub !== undefined) {
      copy.nub = patch.nub;
    }
    if (patch.stepped !== undefined) {
      copy.stepped = patch.stepped;
    }
    if (patch.decal !== undefined) {
      copy.decal = patch.decal;
    }
    if (patch.ghost !== undefined) {
      copy.ghost = patch.ghost;
    }

    if (patch.role !== undefined) {
      copy.role = patch.role;
    }
    if (patch.stabilizer !== undefined) {
      copy.stabilizer = patch.stabilizer;
    }
    if (patch.matrix !== undefined) {
      copy.matrix = patch.matrix ? { row: patch.matrix.row, col: patch.matrix.col } : null;
    }
    if (hasModuleIdPatch) {
      const trimmed = patch.moduleId?.trim();
      if (trimmed && trimmed.length > 0) {
        copy.moduleId = trimmed;
      } else {
        delete copy.moduleId;
      }
    }

    return copy;
  });
}

export function setKeyLabel(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  slotIndex: number,
  text: string,
): PhysicalKey[] {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 11) {
    return keys.map(cloneKey);
  }
  const selectedSet = new Set(selectedIds);
  return keys.map((key) => {
    const copy = cloneKey(key);
    if (selectedSet.has(key.id)) {
      copy.labels[slotIndex] = text;
    }
    return copy;
  });
}

const QUICK_KEY_SHAPES: Record<QuickKeyShape, KeyPatch> = {
  'standard-1u': {
    w: 1,
    h: 1,
    x2: 0,
    y2: 0,
    w2: 1,
    h2: 1,
    stepped: false,
    stabilizer: 'auto',
  },
  'iso-enter': {
    w: 1.25,
    h: 2,
    x2: -0.25,
    y2: 0,
    w2: 1.5,
    h2: 1,
    stepped: false,
    stabilizer: 'auto',
  },
  'stepped-caps': {
    w: 1.25,
    h: 1,
    x2: 0,
    y2: 0,
    w2: 1.75,
    h2: 1,
    stepped: true,
    stabilizer: 'none',
  },
  'space-625u': {
    w: 6.25,
    h: 1,
    x2: 0,
    y2: 0,
    w2: 6.25,
    h2: 1,
    stepped: false,
    stabilizer: 'auto',
  },
  'space-7u': {
    w: 7,
    h: 1,
    x2: 0,
    y2: 0,
    w2: 7,
    h2: 1,
    stepped: false,
    stabilizer: 'auto',
  },
};

export function applyQuickKeyShape(
  keys: readonly PhysicalKey[],
  selectedIds: readonly string[],
  shape: QuickKeyShape,
): PhysicalKey[] {
  return patchKeys(keys, selectedIds, QUICK_KEY_SHAPES[shape]);
}
