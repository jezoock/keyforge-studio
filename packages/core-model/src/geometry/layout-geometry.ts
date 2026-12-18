import type {
  DisplayModel,
  SwitchType,
  TrackballModel,
  TrackpadModel,
} from '../schema/hardware.js';
import type { KleLayout, PhysicalKey, StabilizerSpec } from '../schema/kle.js';

export interface SwitchPitchMm {
  x: number;
  y: number;
}

export const SWITCH_PITCH_MM = {
  mx: { x: 19.05, y: 19.05 },
  'choc-v1': { x: 18.0, y: 17.0 },
  'choc-mx-spacing': { x: 19.05, y: 19.05 },
} as const satisfies Record<string, SwitchPitchMm>;

export function getSwitchPitchForSwitchType(switchType: SwitchType): SwitchPitchMm {
  if (switchType === 'choc-v1-solder' || switchType === 'choc-v1-hotswap') {
    return SWITCH_PITCH_MM['choc-v1'];
  }
  return SWITCH_PITCH_MM.mx;
}

export type PeripheralModelId = 'ec11' | DisplayModel | TrackpadModel | TrackballModel;

export interface ModuleFootprintMm {
  kind: 'encoder' | 'display' | 'trackpad' | 'trackball';
  shape: 'rect' | 'circle';
  widthMm: number;
  heightMm: number;
  diameterMm?: number;
}

export const MODULE_FOOTPRINTS_MM = {
  ec11: {
    kind: 'encoder',
    shape: 'rect',
    widthMm: 12.0,
    heightMm: 12.5,
  },
  'ssd1306-091': {
    kind: 'display',
    shape: 'rect',
    widthMm: 38.0,
    heightMm: 12.0,
  },
  'ssd1306-096': {
    kind: 'display',
    shape: 'rect',
    widthMm: 27.3,
    heightMm: 27.8,
  },
  'nice-view': {
    kind: 'display',
    shape: 'rect',
    widthMm: 36.0,
    heightMm: 14.0,
  },
  'azoteq-tps43': {
    kind: 'trackpad',
    shape: 'rect',
    widthMm: 43.0,
    heightMm: 40.0,
  },
  'azoteq-tps65': {
    kind: 'trackpad',
    shape: 'rect',
    widthMm: 65.0,
    heightMm: 49.0,
  },
  'cirque-23': {
    kind: 'trackpad',
    shape: 'circle',
    widthMm: 23.0,
    heightMm: 23.0,
    diameterMm: 23.0,
  },
  'cirque-35': {
    kind: 'trackpad',
    shape: 'circle',
    widthMm: 35.0,
    heightMm: 35.0,
    diameterMm: 35.0,
  },
  'cirque-40': {
    kind: 'trackpad',
    shape: 'circle',
    widthMm: 40.0,
    heightMm: 40.0,
    diameterMm: 40.0,
  },
  'pmw3360-25': {
    kind: 'trackball',
    shape: 'circle',
    widthMm: 25.0,
    heightMm: 25.0,
    diameterMm: 25.0,
  },
  'pmw3360-34': {
    kind: 'trackball',
    shape: 'circle',
    widthMm: 34.0,
    heightMm: 34.0,
    diameterMm: 34.0,
  },
  'pmw3360-38': {
    kind: 'trackball',
    shape: 'circle',
    widthMm: 38.0,
    heightMm: 38.0,
    diameterMm: 38.0,
  },
  'pmw3389-34': {
    kind: 'trackball',
    shape: 'circle',
    widthMm: 34.0,
    heightMm: 34.0,
    diameterMm: 34.0,
  },
  'pimoroni-i2c': {
    kind: 'trackball',
    shape: 'rect',
    widthMm: 25.0,
    heightMm: 22.0,
  },
} as const satisfies Record<PeripheralModelId, ModuleFootprintMm>;

export interface Point2D {
  x: number;
  y: number;
}

export interface RectMm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BoundingBoxMm {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  widthMm: number;
  heightMm: number;
}

export interface ResolvedStabilizer {
  size: number;
  orientation: 'horizontal' | 'vertical';
}

export interface KeyGeometry {
  id: string;
  centerMm: Point2D;
  primaryRectMm: RectMm;
  secondaryRectMm?: RectMm;
  polygonsMm: Point2D[][];
  rotationAngle: number;
  rotationOriginMm: Point2D;
  boundingBoxMm: BoundingBoxMm;
  resolvedStabilizer: ResolvedStabilizer | null;
}

export interface StabilizerSummary {
  total: number;
  bySize: Record<string, number>;
  horizontal: number;
  vertical: number;
}

export interface LayoutGeometry {
  keys: KeyGeometry[];
  boundingBoxMm: BoundingBoxMm;
  keyCount: number;
  switchCount: number;
  stabilizerSummary: StabilizerSummary;
}

const EXPLICIT_STABILIZER_SIZES: Record<Exclude<StabilizerSpec, 'auto' | 'none'>, number> = {
  '2u': 2,
  '2.25u': 2.25,
  '2.75u': 2.75,
  '3u': 3,
  '6u': 6,
  '6.25u': 6.25,
  '7u': 7,
};

export function rotatePointMm(point: Point2D, origin: Point2D, angleDeg: number): Point2D {
  if (angleDeg === 0) {
    return { x: point.x, y: point.y };
  }
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

function rectToRotatedPolygon(rect: RectMm, origin: Point2D, angleDeg: number): Point2D[] {
  const corners: Point2D[] = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
  return corners.map((corner) => rotatePointMm(corner, origin, angleDeg));
}

function computeBoundingBoxFromPoints(points: readonly Point2D[]): BoundingBoxMm {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, widthMm: 0, heightMm: 0 };
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    widthMm: maxX - minX,
    heightMm: maxY - minY,
  };
}

export function resolveKeyStabilizer(key: PhysicalKey): ResolvedStabilizer | null {
  if (key.role !== 'switch' || key.decal || key.stabilizer === 'none') {
    return null;
  }

  if (key.stabilizer !== 'auto') {
    const size = EXPLICIT_STABILIZER_SIZES[key.stabilizer];
    const orientation: 'horizontal' | 'vertical' =
      key.h >= 2 && key.w < 2 ? 'vertical' : 'horizontal';
    return { size, orientation };
  }

  if (key.w >= 2 && key.h >= 2) {
    return key.h > key.w
      ? { size: key.h, orientation: 'vertical' }
      : { size: key.w, orientation: 'horizontal' };
  }
  if (key.w >= 2) {
    return { size: key.w, orientation: 'horizontal' };
  }
  if (key.h >= 2) {
    return { size: key.h, orientation: 'vertical' };
  }

  return null;
}

export function computeKeyGeometry(
  key: PhysicalKey,
  pitch: SwitchPitchMm = SWITCH_PITCH_MM.mx,
): KeyGeometry {
  const primaryRectMm: RectMm = {
    x: key.x * pitch.x,
    y: key.y * pitch.y,
    width: key.w * pitch.x,
    height: key.h * pitch.y,
  };

  const effectiveW2 = key.w2 > 0 ? key.w2 : key.w;
  const effectiveH2 = key.h2 > 0 ? key.h2 : key.h;
  const hasSecondary =
    key.x2 !== 0 || key.y2 !== 0 || effectiveW2 !== key.w || effectiveH2 !== key.h;

  const secondaryRectMm: RectMm | undefined = hasSecondary
    ? {
        x: (key.x + key.x2) * pitch.x,
        y: (key.y + key.y2) * pitch.y,
        width: effectiveW2 * pitch.x,
        height: effectiveH2 * pitch.y,
      }
    : undefined;

  const rotationOriginMm: Point2D = {
    x: key.rotationX * pitch.x,
    y: key.rotationY * pitch.y,
  };

  const unrotatedCenter: Point2D = {
    x: primaryRectMm.x + primaryRectMm.width / 2,
    y: primaryRectMm.y + primaryRectMm.height / 2,
  };
  const centerMm = rotatePointMm(unrotatedCenter, rotationOriginMm, key.rotationAngle);

  const polygonsMm: Point2D[][] = [
    rectToRotatedPolygon(primaryRectMm, rotationOriginMm, key.rotationAngle),
  ];
  if (secondaryRectMm) {
    polygonsMm.push(rectToRotatedPolygon(secondaryRectMm, rotationOriginMm, key.rotationAngle));
  }

  const allPoints = polygonsMm.flat();
  const boundingBoxMm = computeBoundingBoxFromPoints(allPoints);
  const resolvedStabilizer = resolveKeyStabilizer(key);

  const result: KeyGeometry = {
    id: key.id,
    centerMm,
    primaryRectMm,
    polygonsMm,
    rotationAngle: key.rotationAngle,
    rotationOriginMm,
    boundingBoxMm,
    resolvedStabilizer,
  };

  if (secondaryRectMm) {
    result.secondaryRectMm = secondaryRectMm;
  }

  return result;
}

export function computeLayoutGeometry(
  layout: KleLayout,
  pitch: SwitchPitchMm = SWITCH_PITCH_MM.mx,
): LayoutGeometry {
  const keys = layout.keys.map((key) => computeKeyGeometry(key, pitch));

  const allPoints: Point2D[] = [];
  for (const geom of keys) {
    for (const poly of geom.polygonsMm) {
      for (const pt of poly) {
        allPoints.push(pt);
      }
    }
  }
  const boundingBoxMm = computeBoundingBoxFromPoints(allPoints);

  let keyCount = 0;
  let switchCount = 0;
  const bySize: Record<string, number> = {};
  let horizontal = 0;
  let vertical = 0;
  let totalStabilizers = 0;

  for (let i = 0; i < layout.keys.length; i++) {
    const key = layout.keys[i];
    const geom = keys[i];
    if (!key || !geom) {
      continue;
    }
    if (!key.decal) {
      keyCount += 1;
      if (key.role === 'switch') {
        switchCount += 1;
      }
    }
    if (geom.resolvedStabilizer) {
      totalStabilizers += 1;
      const sizeKey = `${geom.resolvedStabilizer.size}u`;
      bySize[sizeKey] = (bySize[sizeKey] ?? 0) + 1;
      if (geom.resolvedStabilizer.orientation === 'horizontal') {
        horizontal += 1;
      } else {
        vertical += 1;
      }
    }
  }

  return {
    keys,
    boundingBoxMm,
    keyCount,
    switchCount,
    stabilizerSummary: {
      total: totalStabilizers,
      bySize,
      horizontal,
      vertical,
    },
  };
}
