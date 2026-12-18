import { parseKleRaw } from '../kle/parser.js';
import type { HardwareConfig, MatrixAssignment } from '../schema/hardware.js';
import type { KeyRole, KleLayout, PhysicalKey } from '../schema/kle.js';
import {
  type KeyboardProject,
  type KeyboardProjectInput,
  KeyboardProjectSchema,
} from '../schema/project.js';

export const PRESET_TIMESTAMP = '2026-01-01T00:00:00.000Z';

export const RP2040_PROMICRO_PINS = [
  'GP0',
  'GP1',
  'GP2',
  'GP3',
  'GP4',
  'GP5',
  'GP6',
  'GP7',
  'GP8',
  'GP9',
  'GP21',
  'GP23',
  'GP20',
  'GP22',
  'GP26',
  'GP27',
  'GP28',
  'GP29',
] as const;

export const NICENANO_V2_PINS = [
  'P0.06',
  'P0.08',
  'P0.17',
  'P0.20',
  'P0.22',
  'P0.24',
  'P1.00',
  'P0.11',
  'P1.04',
  'P1.06',
  'P0.31',
  'P0.29',
  'P0.02',
  'P1.15',
  'P1.13',
  'P1.11',
  'P0.10',
  'P0.09',
] as const;

export const XIAO_PINS = [
  'D0',
  'D1',
  'D2',
  'D3',
  'D4',
  'D5',
  'D6',
  'D7',
  'D8',
  'D9',
  'D10',
] as const;

export interface ModuleAnnotation {
  matchLabel: string;
  role: KeyRole;
  moduleId: string;
}

export function annotateLayoutModules(
  layout: KleLayout,
  annotations: readonly ModuleAnnotation[],
): KleLayout {
  const keys: PhysicalKey[] = layout.keys.map((key) => {
    const firstLabel = key.labels.find((l) => l.length > 0);
    if (!firstLabel) {
      return key;
    }
    const annotation = annotations.find((item) => item.matchLabel === firstLabel);
    if (!annotation) {
      return key;
    }
    return {
      ...key,
      role: annotation.role,
      stabilizer: 'none',
      moduleId: annotation.moduleId,
    };
  });

  return {
    meta: layout.meta,
    keys,
  };
}

export function assignCompactMatrix(
  layout: KleLayout,
  cols: number,
  pinPool: readonly string[],
  mode: HardwareConfig['matrix']['mode'] = 'compact',
  topology: HardwareConfig['matrix']['topology'] = 'standard',
): { layout: KleLayout; matrix: MatrixAssignment } {
  const switchKeys = layout.keys.filter((k) => k.role === 'switch' && !k.decal);
  const nodeCells = topology === 'duplex' ? Math.ceil(switchKeys.length / 2) : switchKeys.length;
  const rows = Math.max(1, Math.ceil(nodeCells / cols));

  if (rows + cols > pinPool.length) {
    throw new Error(
      `Matrix ${rows}x${cols} (${topology}) requires ${rows + cols} pins, but pin pool only has ${pinPool.length}.`,
    );
  }

  const rowPins = pinPool.slice(0, rows);
  const colPins = pinPool.slice(rows, rows + cols);
  const keyMap: Record<string, { row: number; col: number; duplexHalf?: 0 | 1 }> = {};

  let switchIdx = 0;
  const updatedKeys: PhysicalKey[] = layout.keys.map((key) => {
    if (key.role !== 'switch' || key.decal) {
      return { ...key, matrix: null };
    }
    const coord =
      topology === 'duplex'
        ? {
            row: Math.floor(Math.floor(switchIdx / 2) / cols),
            col: Math.floor(switchIdx / 2) % cols,
            duplexHalf: (switchIdx % 2) as 0 | 1,
          }
        : {
            row: Math.floor(switchIdx / cols),
            col: switchIdx % cols,
          };
    switchIdx += 1;
    keyMap[key.id] = coord;
    return {
      ...key,
      matrix: coord,
    };
  });

  return {
    layout: {
      meta: layout.meta,
      keys: updatedKeys,
    },
    matrix: {
      mode,
      topology,
      rows,
      cols,
      rowPins: [...rowPins],
      colPins: [...colPins],
      keyMap,
    },
  };
}

export function buildPresetProject(options: {
  id: string;
  name: string;
  description: string;
  kle: unknown[];
  annotations?: readonly ModuleAnnotation[];
  matrixCols: number;
  matrixMode?: HardwareConfig['matrix']['mode'];
  matrixTopology?: HardwareConfig['matrix']['topology'];
  pinPool: readonly string[];
  configure: (
    layout: KleLayout,
    matrix: MatrixAssignment,
  ) => Omit<
    KeyboardProjectInput,
    'schemaVersion' | 'id' | 'slug' | 'name' | 'description' | 'createdAt' | 'updatedAt' | 'layout'
  >;
}): KeyboardProject {
  const parsed = parseKleRaw(options.kle);
  const annotated = options.annotations
    ? annotateLayoutModules(parsed, options.annotations)
    : parsed;
  const { layout, matrix } = assignCompactMatrix(
    annotated,
    options.matrixCols,
    options.pinPool,
    options.matrixMode ?? 'compact',
    options.matrixTopology ?? 'standard',
  );

  const rest = options.configure(layout, matrix);

  return KeyboardProjectSchema.parse({
    schemaVersion: 1,
    id: options.id,
    slug: options.id,
    name: options.name,
    description: options.description,
    createdAt: PRESET_TIMESTAMP,
    updatedAt: PRESET_TIMESTAMP,
    layout,
    ...rest,
  });
}
