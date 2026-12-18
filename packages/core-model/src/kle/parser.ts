import JSON5 from 'json5';
import {
  createEmptyLabels,
  type KleLayout,
  KleLayoutSchema,
  type KleMetadata,
  KleMetadataSchema,
  type PhysicalKey,
  PhysicalKeySchema,
} from '../schema/kle.js';
import { getLabelMapForAlign } from './label-map.js';

export class KleParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'KleParseError';
  }
}

interface ParserState {
  x: number;
  y: number;
  w: number;
  h: number;
  x2: number;
  y2: number;
  w2: number;
  h2: number;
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
  nub: boolean;
  stepped: boolean;
  decal: boolean;
  ghost: boolean;
}

function createInitialState(): ParserState {
  return {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    x2: 0,
    y2: 0,
    w2: 0,
    h2: 0,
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
    nub: false,
    stepped: false,
    decal: false,
    ghost: false,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseKleStringInput(raw: string): unknown[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new KleParseError('KLE input is empty.');
  }

  let directError: unknown = null;
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON5.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed;
      }
      throw new KleParseError('KLE JSON root must be an array.');
    } catch (error) {
      if (error instanceof KleParseError) {
        throw error;
      }
      directError = error;
    }
  }

  // Raw KLE copy-paste omits the outer `[` and `]` brackets, e.g.:
  // `{name:"Test"},\n["A","B"]` or `["Esc","1"],\n["Tab","Q"]`.
  try {
    const wrapped: unknown = JSON5.parse(`[${trimmed}]`);
    if (Array.isArray(wrapped)) {
      return wrapped;
    }
  } catch (wrappedError) {
    const cause = directError ?? wrappedError;
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new KleParseError(`Invalid KLE JSON5 syntax: ${message}`, { cause });
  }

  throw new KleParseError('KLE input did not parse into an array.');
}

function assertFiniteNumber(value: unknown, field: string, rowIdx: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new KleParseError(
      `Invalid KLE property "${field}" at row ${rowIdx}: expected finite number.`,
    );
  }
  return value;
}

function assertPositiveNumber(value: unknown, field: string, rowIdx: number): number {
  const num = assertFiniteNumber(value, field, rowIdx);
  if (num <= 0) {
    throw new KleParseError(
      `Invalid KLE property "${field}" at row ${rowIdx}: expected positive number, got ${num}.`,
    );
  }
  return num;
}

function assertString(value: unknown, field: string, rowIdx: number): string {
  if (typeof value !== 'string') {
    throw new KleParseError(`Invalid KLE property "${field}" at row ${rowIdx}: expected string.`);
  }
  return value;
}

function assertBoolean(value: unknown, field: string, rowIdx: number): boolean {
  if (typeof value !== 'boolean') {
    throw new KleParseError(`Invalid KLE property "${field}" at row ${rowIdx}: expected boolean.`);
  }
  return value;
}

function parseMetadata(obj: Record<string, unknown>): KleMetadata {
  const candidate: Record<string, unknown> = {};
  const stringKeys = [
    'name',
    'author',
    'notes',
    'backcolor',
    'switchMount',
    'switchBrand',
    'switchType',
    'radii',
    'css',
  ] as const;

  for (const key of stringKeys) {
    if (obj[key] !== undefined) {
      if (typeof obj[key] !== 'string') {
        throw new KleParseError(`Invalid KLE metadata field "${key}": expected string.`);
      }
      candidate[key] = obj[key];
    }
  }

  if (obj.pcb !== undefined) {
    if (typeof obj.pcb !== 'boolean') {
      throw new KleParseError('Invalid KLE metadata field "pcb": expected boolean.');
    }
    candidate.pcb = obj.pcb;
  }

  if (obj.plate !== undefined) {
    if (typeof obj.plate !== 'boolean') {
      throw new KleParseError('Invalid KLE metadata field "plate": expected boolean.');
    }
    candidate.plate = obj.plate;
  }

  if (obj.background !== undefined) {
    if (obj.background === null) {
      candidate.background = null;
    } else if (isPlainObject(obj.background)) {
      const bg: Record<string, unknown> = {};
      if (obj.background.name !== undefined) {
        if (typeof obj.background.name !== 'string') {
          throw new KleParseError('Invalid KLE metadata field "background.name": expected string.');
        }
        bg.name = obj.background.name;
      }
      if (obj.background.style !== undefined) {
        if (typeof obj.background.style !== 'string') {
          throw new KleParseError(
            'Invalid KLE metadata field "background.style": expected string.',
          );
        }
        bg.style = obj.background.style;
      }
      candidate.background = bg;
    } else {
      throw new KleParseError('Invalid KLE metadata field "background": expected object or null.');
    }
  }

  const parsed = KleMetadataSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new KleParseError(`Invalid KLE metadata: ${parsed.error.message}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

function applyKeyProps(state: ParserState, props: Record<string, unknown>, rowIdx: number): void {
  // Rotation cluster properties execute before relative x/y deltas.
  if (props.r !== undefined) {
    state.rotationAngle = assertFiniteNumber(props.r, 'r', rowIdx);
  }
  if (props.rx !== undefined) {
    state.rotationX = assertFiniteNumber(props.rx, 'rx', rowIdx);
    state.x = state.rotationX;
    state.y = state.rotationY;
  }
  if (props.ry !== undefined) {
    state.rotationY = assertFiniteNumber(props.ry, 'ry', rowIdx);
    state.x = state.rotationX;
    state.y = state.rotationY;
  }

  // Alignment must be applied before `t` and `fa` because both reorder via LABEL_MAP[align].
  if (props.a !== undefined) {
    const align = assertFiniteNumber(props.a, 'a', rowIdx);
    if (!Number.isInteger(align) || align < 0 || align > 7) {
      throw new KleParseError(
        `Invalid KLE property "a" at row ${rowIdx}: expected integer 0..7, got ${align}.`,
      );
    }
    state.align = align;
  }

  if (props.c !== undefined) {
    state.color = assertString(props.c, 'c', rowIdx);
  }

  if (props.p !== undefined) {
    state.profile = assertString(props.p, 'p', rowIdx);
  }

  if (props.t !== undefined) {
    const rawTextColors = assertString(props.t, 't', rowIdx);
    const split = rawTextColors.split('\n');
    const first = split[0];
    if (first !== undefined && first.length > 0) {
      state.defaultTextColor = first;
    }
    const labelMap = getLabelMapForAlign(state.align);
    const mapped: (string | undefined)[] = [];
    for (let i = 0; i < split.length && i < 12; i++) {
      const color = split[i];
      const ndx = labelMap[i];
      if (color !== undefined && color.length > 0 && ndx !== undefined && ndx >= 0) {
        mapped[ndx] = color;
      }
    }
    state.textColor = mapped;
  }

  if (props.f !== undefined) {
    state.defaultTextSize = assertPositiveNumber(props.f, 'f', rowIdx);
    state.textSize = [];
  }

  if (props.f2 !== undefined) {
    const f2 = assertPositiveNumber(props.f2, 'f2', rowIdx);
    const labelMap = getLabelMapForAlign(state.align);
    for (let i = 1; i < 12; i++) {
      const ndx = labelMap[i];
      if (ndx !== undefined && ndx >= 0) {
        state.textSize[ndx] = f2;
      }
    }
  }

  if (props.fa !== undefined) {
    if (!Array.isArray(props.fa)) {
      throw new KleParseError(`Invalid KLE property "fa" at row ${rowIdx}: expected array.`);
    }
    const labelMap = getLabelMapForAlign(state.align);
    const mapped: (number | undefined)[] = [];
    for (let i = 0; i < props.fa.length && i < 12; i++) {
      const item: unknown = props.fa[i];
      if (item === null || item === undefined || item === 0) {
        continue;
      }
      const size = assertPositiveNumber(item, `fa[${i}]`, rowIdx);
      const ndx = labelMap[i];
      if (ndx !== undefined && ndx >= 0) {
        mapped[ndx] = size;
      }
    }
    state.textSize = mapped;
  }

  if (props.x !== undefined) {
    state.x += assertFiniteNumber(props.x, 'x', rowIdx);
  }
  if (props.y !== undefined) {
    state.y += assertFiniteNumber(props.y, 'y', rowIdx);
  }

  if (props.w !== undefined) {
    state.w = assertPositiveNumber(props.w, 'w', rowIdx);
  }
  if (props.h !== undefined) {
    state.h = assertPositiveNumber(props.h, 'h', rowIdx);
  }
  if (props.x2 !== undefined) {
    state.x2 = assertFiniteNumber(props.x2, 'x2', rowIdx);
  }
  if (props.y2 !== undefined) {
    state.y2 = assertFiniteNumber(props.y2, 'y2', rowIdx);
  }
  if (props.w2 !== undefined) {
    const w2 = assertFiniteNumber(props.w2, 'w2', rowIdx);
    if (w2 < 0) {
      throw new KleParseError(`Invalid KLE property "w2" at row ${rowIdx}: expected >= 0.`);
    }
    state.w2 = w2;
  }
  if (props.h2 !== undefined) {
    const h2 = assertFiniteNumber(props.h2, 'h2', rowIdx);
    if (h2 < 0) {
      throw new KleParseError(`Invalid KLE property "h2" at row ${rowIdx}: expected >= 0.`);
    }
    state.h2 = h2;
  }

  if (props.n !== undefined) {
    state.nub = assertBoolean(props.n, 'n', rowIdx);
  }
  if (props.l !== undefined) {
    state.stepped = assertBoolean(props.l, 'l', rowIdx);
  }
  if (props.d !== undefined) {
    state.decal = assertBoolean(props.d, 'd', rowIdx);
  }
  if (props.g !== undefined) {
    state.ghost = assertBoolean(props.g, 'g', rowIdx);
  }
}

function mapLabels(rawLabel: string, align: number): string[] {
  const labels = createEmptyLabels();
  const split = rawLabel.split('\n');
  const labelMap = getLabelMapForAlign(align);
  for (let i = 0; i < split.length && i < 12; i++) {
    const text = split[i];
    const ndx = labelMap[i];
    if (text !== undefined && text.length > 0 && ndx !== undefined && ndx >= 0) {
      labels[ndx] = text;
    }
  }
  return labels;
}

function trimTrailingUndefined<T>(arr: (T | undefined)[]): (T | undefined)[] {
  let lastDefined = -1;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] !== undefined) {
      lastDefined = i;
    }
  }
  return lastDefined >= 0 ? arr.slice(0, lastDefined + 1) : [];
}

function buildPhysicalKey(state: ParserState, rawLabel: string, index: number): PhysicalKey {
  const labels = mapLabels(rawLabel, state.align);

  const textColor: (string | undefined)[] = [];
  const textSize: (number | undefined)[] = [];

  for (let i = 0; i < 12; i++) {
    if (!labels[i]) {
      continue;
    }
    const slotColor = state.textColor[i];
    if (slotColor !== undefined && slotColor !== state.defaultTextColor) {
      textColor[i] = slotColor;
    }
    const slotSize = state.textSize[i];
    if (slotSize !== undefined && slotSize !== state.defaultTextSize) {
      textSize[i] = slotSize;
    }
  }

  return PhysicalKeySchema.parse({
    id: `key-${index}`,
    x: state.x,
    y: state.y,
    w: state.w,
    h: state.h,
    x2: state.x2,
    y2: state.y2,
    w2: state.w2 || state.w,
    h2: state.h2 || state.h,
    rotationAngle: state.rotationAngle,
    rotationX: state.rotationX,
    rotationY: state.rotationY,
    color: state.color,
    defaultTextColor: state.defaultTextColor,
    textColor: trimTrailingUndefined(textColor),
    defaultTextSize: state.defaultTextSize,
    textSize: trimTrailingUndefined(textSize),
    labels,
    align: state.align,
    profile: state.profile,
    nub: state.nub,
    stepped: state.stepped,
    decal: state.decal,
    ghost: state.ghost,
    role: 'switch',
    stabilizer: 'auto',
    matrix: null,
  });
}

function resetTransientProps(state: ParserState): void {
  state.w = 1;
  state.h = 1;
  state.x2 = 0;
  state.y2 = 0;
  state.w2 = 0;
  state.h2 = 0;
  state.nub = false;
  state.stepped = false;
  state.decal = false;
  state.ghost = false;
}

export function parseKleRaw(input: string | unknown[]): KleLayout {
  let root: unknown[];
  if (typeof input === 'string') {
    root = parseKleStringInput(input);
  } else if (Array.isArray(input)) {
    root = input;
  } else {
    throw new KleParseError('KLE input must be a JSON5 string or an array.');
  }

  let meta: KleMetadata = KleMetadataSchema.parse({});
  let startRowIndex = 0;

  if (root.length > 0 && isPlainObject(root[0])) {
    meta = parseMetadata(root[0]);
    startRowIndex = 1;
  }

  const state = createInitialState();
  const keys: PhysicalKey[] = [];
  let keyRowCount = 0;

  for (let rowIdx = startRowIndex; rowIdx < root.length; rowIdx++) {
    const row = root[rowIdx];
    if (!Array.isArray(row)) {
      throw new KleParseError(
        `Invalid KLE structure at index ${rowIdx}: expected row array, got ${typeof row}.`,
      );
    }

    if (keyRowCount > 0) {
      state.y += 1;
      state.x = state.rotationX;
    }
    keyRowCount += 1;

    for (let itemIdx = 0; itemIdx < row.length; itemIdx++) {
      const item: unknown = row[itemIdx];
      if (typeof item === 'string') {
        keys.push(buildPhysicalKey(state, item, keys.length));
        state.x += state.w;
        resetTransientProps(state);
      } else if (isPlainObject(item)) {
        applyKeyProps(state, item, rowIdx);
      } else {
        throw new KleParseError(
          `Invalid KLE item at row ${rowIdx}, item ${itemIdx}: expected key string or property object.`,
        );
      }
    }
  }

  return KleLayoutSchema.parse({ meta, keys });
}
