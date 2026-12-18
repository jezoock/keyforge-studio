import {
  type AnyShape,
  drawRoundedRectangle,
  isShape3D,
  makeBox,
  makeCompound,
  makeCylinder,
  measureVolume,
  Plane,
  type Shape3D,
  type Solid,
} from 'replicad';
import type { CaseBox3D, CasePlan, CaseWarning } from '../types.js';
import type { CadDisposer } from './disposer.js';

export const MAX_SAFE_RADIUS_RATIO = 0.48;

/** Clamps a corner radius safely below half the smallest dimension so OCCT wires stay valid. */
export function clampCornerRadius(width: number, depth: number, radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0.05) {
    return 0;
  }
  const maxR = Math.max(0, Math.min(width, depth) * MAX_SAFE_RADIUS_RATIO - 0.05);
  return Math.min(radius, maxR);
}

/**
 * Converts a 2D plate coordinate (`Y`-down mm in the plate layer coordinate frame)
 * into right-handed CAD deck-local coordinates (`Y`-up mm, centered at `(0, 0)`).
 */
export function plateToDeckLocal(
  xPlate: number,
  yPlate: number,
  plateWidthMm: number,
  plateDepthMm: number,
): [number, number] {
  return [xPlate - plateWidthMm * 0.5, plateDepthMm * 0.5 - yPlate];
}

/** Converts a deck-local XY coordinate into world XY (flat desk frame). */
export function deckLocalToWorldXY(
  deckX: number,
  deckY: number,
  plan: Pick<CasePlan, 'deckCenterY'>,
): [number, number] {
  return [deckX, deckY + plan.deckCenterY];
}

/** Converts a world XY coordinate and Z offset relative to the deck plane into a deck Plane. */
export function createDeckPlane(
  plan: Pick<
    CasePlan,
    'deckCenterY' | 'deckPlateBottomZ' | 'typingAngleRad' | 'sinAngle' | 'cosAngle'
  >,
  normalOffsetMm = 0,
): Plane {
  const ox = 0;
  const oy = plan.deckCenterY - plan.sinAngle * normalOffsetMm;
  const oz = plan.deckPlateBottomZ + plan.cosAngle * normalOffsetMm;
  return new Plane([ox, oy, oz], [1, 0, 0], [0, -plan.sinAngle, plan.cosAngle]);
}

/** Creates a cutting plane tilted at `typingAngleDeg` passing through `(0, refY, refZ)`. */
export function createTiltedPlane(
  refY: number,
  refZ: number,
  sinAngle: number,
  cosAngle: number,
): Plane {
  return new Plane([0, refY, refZ], [1, 0, 0], [0, -sinAngle, cosAngle]);
}

/** Returns the height Z of a tilted plane at world coordinate `y`. */
export function tiltedPlaneZAtY(refY: number, refZ: number, tanAngle: number, y: number): number {
  return refZ + (y - refY) * tanAngle;
}

/** Creates an axis-aligned solid box centered at `(cx, cy)` spanning `[zMin, zMax]`. */
export function makeCenteredBox(
  cx: number,
  cy: number,
  zMin: number,
  zMax: number,
  widthMm: number,
  depthMm: number,
  disposer: CadDisposer,
): Solid {
  const hw = widthMm * 0.5;
  const hd = depthMm * 0.5;
  return disposer.track(makeBox([cx - hw, cy - hd, zMin], [cx + hw, cy + hd, zMax]));
}

/**
 * Extrudes a rounded rectangle centered at `(cx, cy)` in world XY from `zMin` to `zMax`.
 */
export function extrudeRoundedRectWorld(
  cx: number,
  cy: number,
  zMin: number,
  zMax: number,
  widthMm: number,
  depthMm: number,
  cornerRadiusMm: number,
  disposer: CadDisposer,
): Shape3D {
  const height = zMax - zMin;
  if (height <= 1e-4) {
    throw new Error(`Invalid extrusion height (${height}) for rounded rectangle.`);
  }
  const r = clampCornerRadius(widthMm, depthMm, cornerRadiusMm);
  const drawing = drawRoundedRectangle(widthMm, depthMm, r);
  const plane = disposer.track(new Plane([cx, cy, zMin], [1, 0, 0], [0, 0, 1]));
  const sketch = drawing.sketchOnPlane(plane);
  if ('delete' in sketch && typeof sketch.delete === 'function') {
    disposer.track(sketch as { delete: () => void });
  }
  const extruded = disposer.track(sketch.extrude(height));
  if (!isShape3D(extruded)) {
    throw new Error('Expected rounded rectangle extrusion to produce a 3D shape.');
  }
  return extruded;
}

/**
 * Extrudes a rounded rectangle on an arbitrary plane from `localZMin` to `localZMax`
 * (measured along the plane normal).
 */
export function extrudeRoundedRectOnPlane(
  basePlane: Plane,
  localCx: number,
  localCy: number,
  localZMin: number,
  localZMax: number,
  widthMm: number,
  depthMm: number,
  cornerRadiusMm: number,
  disposer: CadDisposer,
): Shape3D {
  const height = localZMax - localZMin;
  const r = clampCornerRadius(widthMm, depthMm, cornerRadiusMm);
  const offsetOrigin = basePlane.toWorldCoords([localCx, localCy, localZMin]);
  disposer.track(offsetOrigin);
  const plane = disposer.track(
    new Plane([offsetOrigin.x, offsetOrigin.y, offsetOrigin.z], basePlane.xDir, basePlane.zDir),
  );
  const drawing = drawRoundedRectangle(widthMm, depthMm, r);
  const sketch = drawing.sketchOnPlane(plane);
  if ('delete' in sketch && typeof sketch.delete === 'function') {
    disposer.track(sketch as { delete: () => void });
  }
  const extruded = disposer.track(sketch.extrude(height));
  if (!isShape3D(extruded)) {
    throw new Error('Expected rounded rectangle extrusion on plane to produce a 3D shape.');
  }
  return extruded;
}

/** Extrudes a cylinder aligned to an arbitrary plane's normal. */
export function extrudeCylinderOnPlane(
  basePlane: Plane,
  localCx: number,
  localCy: number,
  localZMin: number,
  heightMm: number,
  radiusMm: number,
  disposer: CadDisposer,
): Solid {
  const origin = basePlane.toWorldCoords([localCx, localCy, localZMin]);
  disposer.track(origin);
  return disposer.track(
    makeCylinder(
      radiusMm,
      heightMm,
      [origin.x, origin.y, origin.z],
      [basePlane.zDir.x, basePlane.zDir.y, basePlane.zDir.z],
    ),
  );
}

/** Creates a vertical cylinder centered at `(cx, cy)` spanning `[zMin, zMax]`. */
export function makeVerticalCylinder(
  cx: number,
  cy: number,
  zMin: number,
  zMax: number,
  radiusMm: number,
  disposer: CadDisposer,
): Solid {
  return disposer.track(makeCylinder(radiusMm, zMax - zMin, [cx, cy, zMin], [0, 0, 1]));
}

/** Rotates a 3D shape around the Z axis through `(pivotX, pivotY)` if `angleDeg !== 0`. */
export function rotateShapeZ(
  shape: Shape3D,
  angleDeg: number,
  pivotX: number,
  pivotY: number,
  disposer: CadDisposer,
): Shape3D {
  if (Math.abs(angleDeg) < 1e-4) {
    return shape;
  }
  return disposer.track(shape.rotate(angleDeg, [pivotX, pivotY, 0], [0, 0, 1]));
}

/** Safely measures a 3D shape volume, returning 0 on degenerate shapes. */
export function safeMeasureVolume(shape: Shape3D): number {
  try {
    const vol = measureVolume(shape);
    return Number.isFinite(vol) ? Math.abs(vol) : 0;
  } catch {
    return 0;
  }
}

/** Extracts the bounding box of any replicad shape as a serializable `CaseBox3D`. */
export function getShapeBox3D(shape: AnyShape): CaseBox3D {
  const [minPt, maxPt] = shape.boundingBox.bounds;
  return {
    minX: minPt[0],
    minY: minPt[1],
    minZ: minPt[2],
    maxX: maxPt[0],
    maxY: maxPt[1],
    maxZ: maxPt[2],
    widthMm: Math.max(0, maxPt[0] - minPt[0]),
    depthMm: Math.max(0, maxPt[1] - minPt[1]),
    heightMm: Math.max(0, maxPt[2] - minPt[2]),
  };
}

/**
 * Applies a boolean cut of multiple tool solids against `body`.
 * Batches cutters into a compound for speed first, then falls back to sequential cuts
 * if OCCT rejects the compound (for example when cutters intersect each other).
 */
export function safeCutAll(
  body: Shape3D,
  cutters: readonly Shape3D[],
  disposer: CadDisposer,
  warnings?: CaseWarning[],
  label = 'cutout',
  options?: { batchDisjoint?: boolean },
): Shape3D {
  if (cutters.length === 0) {
    return body;
  }

  const baseVolume = safeMeasureVolume(body);

  if (cutters.length === 1) {
    const single = cutters[0];
    if (!single) return body;
    try {
      const cutRes = disposer.track(body.cut(single));
      const newVol = safeMeasureVolume(cutRes);
      if (newVol > 0 && newVol <= baseVolume * 1.001) {
        return cutRes;
      }
    } catch {
      warnings?.push({
        code: 'cad-cut-skipped',
        severity: 'warning',
        message: `Skipped a ${label} boolean cut that OpenCASCADE could not resolve.`,
      });
    }
    return body;
  }

  // Only batch into a compound when callers guarantee pairwise-disjoint tools;
  // overlapping tools inside BRepAlgoAPI_Cut compounds can emit non-manifold internal faces.
  if (options?.batchDisjoint) {
    try {
      const compound = disposer.track(makeCompound(cutters as Shape3D[]) as Shape3D);
      const batched = disposer.track(body.cut(compound));
      const newVol = safeMeasureVolume(batched);
      if (newVol > 0 && newVol <= baseVolume * 1.001) {
        return batched;
      }
    } catch {
      // Fall back to sequential cuts below.
    }
  }

  let current = body;
  let currentVol = baseVolume;
  let skipped = 0;
  for (const cutter of cutters) {
    try {
      const next = disposer.track(current.cut(cutter));
      const nextVol = safeMeasureVolume(next);
      if (nextVol > 0 && nextVol <= currentVol * 1.001) {
        current = next;
        currentVol = nextVol;
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
    }
  }
  if (skipped > 0) {
    warnings?.push({
      code: 'cad-cut-partial',
      severity: 'warning',
      message: `Skipped ${skipped} ${label} boolean cut(s) during sequential boolean evaluation.`,
    });
  }
  return current;
}

/**
 * Applies a boolean fuse of multiple solid additions onto `body`.
 * Defaults to sequential B-Rep fuses so overlapping/tangent additions stay manifold;
 * callers with guaranteed-disjoint tools can opt into `batchDisjoint`.
 */
export function safeFuseAll(
  body: Shape3D,
  additions: readonly Shape3D[],
  disposer: CadDisposer,
  warnings?: CaseWarning[],
  label = 'feature',
  options?: { batchDisjoint?: boolean },
): Shape3D {
  if (additions.length === 0) {
    return body;
  }

  const baseVolume = safeMeasureVolume(body);

  if (additions.length === 1) {
    const single = additions[0];
    if (!single) return body;
    try {
      const fused = disposer.track(body.fuse(single));
      if (safeMeasureVolume(fused) >= baseVolume * 0.999) {
        return fused;
      }
    } catch {
      warnings?.push({
        code: 'cad-fuse-skipped',
        severity: 'warning',
        message: `Skipped a ${label} boolean fuse that OpenCASCADE could not resolve.`,
      });
    }
    return body;
  }

  if (options?.batchDisjoint) {
    try {
      const compound = disposer.track(makeCompound(additions as Shape3D[]) as Shape3D);
      const batched = disposer.track(body.fuse(compound));
      if (safeMeasureVolume(batched) >= baseVolume * 0.999) {
        return batched;
      }
    } catch {
      // Fall back to sequential fuses below.
    }
  }

  let current = body;
  let currentVol = baseVolume;
  let skipped = 0;
  for (const addition of additions) {
    try {
      const next = disposer.track(current.fuse(addition));
      const nextVol = safeMeasureVolume(next);
      if (nextVol >= currentVol * 0.999) {
        current = next;
        currentVol = nextVol;
      } else {
        skipped += 1;
      }
    } catch {
      skipped += 1;
    }
  }
  if (skipped > 0) {
    warnings?.push({
      code: 'cad-fuse-partial',
      severity: 'warning',
      message: `Skipped ${skipped} ${label} boolean fuse(s) during sequential boolean evaluation.`,
    });
  }
  return current;
}

/**
 * Applies a fillet to a solid safely without leaking or corrupting the original solid
 * if tight geometry prevents OpenCASCADE from building the blend.
 */
export function safeFillet(
  solid: Shape3D,
  radiusMm: number,
  disposer: CadDisposer,
  filter?: Parameters<Shape3D['fillet']>[1],
): Shape3D {
  if (!Number.isFinite(radiusMm) || radiusMm <= 0.05) {
    return solid;
  }
  try {
    const baseVol = safeMeasureVolume(solid);
    const filleted = disposer.track(
      filter ? solid.fillet(radiusMm, filter) : solid.fillet(radiusMm),
    );
    const newVol = safeMeasureVolume(filleted);
    if (newVol > 0 && newVol < baseVol * 1.01) {
      return filleted;
    }
    return solid;
  } catch {
    return solid;
  }
}

/**
 * Applies a chamfer to a solid safely, returning the original solid if chamfering fails.
 */
export function safeChamfer(
  solid: Shape3D,
  distanceMm: number,
  disposer: CadDisposer,
  filter?: Parameters<Shape3D['chamfer']>[1],
): Shape3D {
  if (!Number.isFinite(distanceMm) || distanceMm <= 0.05) {
    return solid;
  }
  try {
    const baseVol = safeMeasureVolume(solid);
    const chamfered = disposer.track(
      filter ? solid.chamfer(distanceMm, filter) : solid.chamfer(distanceMm),
    );
    const newVol = safeMeasureVolume(chamfered);
    if (newVol > 0 && newVol < baseVol * 1.01) {
      return chamfered;
    }
    return solid;
  } catch {
    return solid;
  }
}

/**
 * Computes the union of multiple `CaseBox3D` bounding boxes.
 */
export function unionBoxes3D(boxes: readonly CaseBox3D[]): CaseBox3D {
  if (boxes.length === 0) {
    return {
      minX: 0,
      minY: 0,
      minZ: 0,
      maxX: 0,
      maxY: 0,
      maxZ: 0,
      widthMm: 0,
      depthMm: 0,
      heightMm: 0,
    };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.minZ < minZ) minZ = b.minZ;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
    if (b.maxZ > maxZ) maxZ = b.maxZ;
  }
  return {
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    widthMm: Math.max(0, maxX - minX),
    depthMm: Math.max(0, maxY - minY),
    heightMm: Math.max(0, maxZ - minZ),
  };
}

/** Computes minimum overlap depth between two 3D AABBs (returns 0 if separated). */
export function computeBoxOverlapMm(a: CaseBox3D, b: CaseBox3D): number {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
  if (ox <= 0 || oy <= 0 || oz <= 0) {
    return 0;
  }
  return Math.min(ox, oy, oz);
}

/** Ensures a shape rests flat on `Z = 0` by checking its bounding box minimum Z. */
export function dropToZeroZ(shape: Shape3D, disposer: CadDisposer): Shape3D {
  const box = getShapeBox3D(shape);
  if (Math.abs(box.minZ) < 1e-4) {
    return shape;
  }
  return disposer.track(shape.translateZ(-box.minZ));
}

/**
 * Slices a shape against a tilted or axis-aligned plane, returning the requested half-space.
 * Uses a sufficiently oversized cutting box rather than relying solely on infinite-plane edge cases.
 */
export function clipShapeWithTiltedPlane(
  shape: Shape3D,
  plane: Plane,
  keep: 'below' | 'above',
  disposer: CadDisposer,
): Shape3D {
  const box = getShapeBox3D(shape);
  const span = Math.max(box.widthMm, box.depthMm, box.heightMm, 100) * 4;
  const zMin = keep === 'below' ? 0 : -span;
  const zMax = keep === 'below' ? span : 0;
  const halfSpace = extrudeRoundedRectOnPlane(plane, 0, 0, zMin, zMax, span, span, 0, disposer);
  const clipped = disposer.track(shape.cut(halfSpace));
  return clipped;
}
