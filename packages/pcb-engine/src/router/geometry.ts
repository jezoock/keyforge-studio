import type { Point2D } from '@keyforge/core-model';
import type { PcbCopperLayer, PcbPad } from '../types.js';

const ALL_OUTER_COPPER: readonly PcbCopperLayer[] = ['F.Cu', 'B.Cu'];
const ALL_FOUR_COPPER: readonly PcbCopperLayer[] = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];

/**
 * Resolves the explicit list of copper layers occupied by a footprint pad.
 */
export function getPadCopperLayers(pad: PcbPad, layerCount: 2 | 4 = 2): PcbCopperLayer[] {
  const result = new Set<PcbCopperLayer>();
  for (const layer of pad.layers) {
    if (layer === '*.Cu') {
      const target = layerCount === 4 ? ALL_FOUR_COPPER : ALL_OUTER_COPPER;
      for (const l of target) result.add(l);
    } else if (layer === 'F.Cu' || layer === 'B.Cu' || layer === 'In1.Cu' || layer === 'In2.Cu') {
      result.add(layer);
    }
  }
  return [...result];
}

export function padTouchesLayer(pad: PcbPad, layer: PcbCopperLayer): boolean {
  for (const l of pad.layers) {
    if (l === '*.Cu' || l === layer) return true;
  }
  return false;
}

export function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function orient2d(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point2D, b: Point2D, p: Point2D): boolean {
  const eps = 1e-9;
  return (
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

export function segmentsIntersect(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  const o1 = orient2d(a1, a2, b1);
  const o2 = orient2d(a1, a2, b2);
  const o3 = orient2d(b1, b2, a1);
  const o4 = orient2d(b1, b2, a2);
  const eps = 1e-9;

  if ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) {
    if ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps)) {
      return true;
    }
  }
  if (Math.abs(o1) <= eps && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) <= eps && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) <= eps && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) <= eps && onSegment(b1, b2, a2)) return true;
  return false;
}

export function segmentToSegmentDistance(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
): number {
  if (segmentsIntersect(a1, a2, b1, b2)) {
    return 0;
  }
  return Math.min(
    pointToSegmentDistance(a1, b1, b2),
    pointToSegmentDistance(a2, b1, b2),
    pointToSegmentDistance(b1, a1, a2),
    pointToSegmentDistance(b2, a1, a2),
  );
}

export function pointInPolygon(p: Point2D, polygon: readonly Point2D[]): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const intersects =
      pi.y > p.y !== pj.y > p.y &&
      p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y + 1e-18) + pi.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function distancePointToPolygonBoundary(p: Point2D, polygon: readonly Point2D[]): number {
  const n = polygon.length;
  if (n === 0) return Number.POSITIVE_INFINITY;
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    if (!a || !b) continue;
    const d = pointToSegmentDistance(p, a, b);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function distanceSegmentToPolygonBoundary(
  a: Point2D,
  b: Point2D,
  polygon: readonly Point2D[],
): number {
  const n = polygon.length;
  if (n === 0) return Number.POSITIVE_INFINITY;
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const p1 = polygon[i];
    const p2 = polygon[(i + 1) % n];
    if (!p1 || !p2) continue;
    const d = segmentToSegmentDistance(a, b, p1, p2);
    if (d === 0) return 0;
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function segmentIntersectsOrInsidePolygon(
  a: Point2D,
  b: Point2D,
  polygon: readonly Point2D[],
): boolean {
  if (polygon.length < 3) return false;
  if (pointInPolygon(a, polygon) || pointInPolygon(b, polygon)) return true;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const p1 = polygon[i];
    const p2 = polygon[(i + 1) % n];
    if (!p1 || !p2) continue;
    if (segmentsIntersect(a, b, p1, p2)) return true;
  }
  return false;
}

function worldToPadLocal(p: Point2D, pad: PcbPad): Point2D {
  const dx = p.x - pad.x;
  const dy = p.y - pad.y;
  if (pad.rotationDeg === 0) {
    return { x: dx, y: dy };
  }
  // Inverse of pcbLocalToWorld (KiCad Y-down CCW rotation).
  const rad = (pad.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: dx * cos - dy * sin,
    y: dx * sin + dy * cos,
  };
}

function distancePointToAxisAlignedRect(p: Point2D, hw: number, hh: number): number {
  const dx = Math.max(Math.abs(p.x) - hw, 0);
  const dy = Math.max(Math.abs(p.y) - hh, 0);
  return Math.hypot(dx, dy);
}

function segmentIntersectsAxisAlignedRect(a: Point2D, b: Point2D, hw: number, hh: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, a.x + hw) &&
    clip(dx, hw - a.x) &&
    clip(-dy, a.y + hh) &&
    clip(dy, hh - a.y) &&
    t0 <= t1
  );
}

function distanceSegmentToAxisAlignedRect(a: Point2D, b: Point2D, hw: number, hh: number): number {
  if (segmentIntersectsAxisAlignedRect(a, b, hw, hh)) {
    return 0;
  }
  const c1 = { x: -hw, y: -hh };
  const c2 = { x: hw, y: -hh };
  const c3 = { x: hw, y: hh };
  const c4 = { x: -hw, y: hh };
  return Math.min(
    distancePointToAxisAlignedRect(a, hw, hh),
    distancePointToAxisAlignedRect(b, hw, hh),
    pointToSegmentDistance(c1, a, b),
    pointToSegmentDistance(c2, a, b),
    pointToSegmentDistance(c3, a, b),
    pointToSegmentDistance(c4, a, b),
  );
}

/**
 * Exact distance from a point to a pad's copper geometry (0 if inside the pad).
 */
export function distancePointToPad(p: Point2D, pad: PcbPad): number {
  if (pad.shape === 'circle') {
    const r = Math.max(pad.width, pad.height) / 2;
    return Math.max(0, Math.hypot(p.x - pad.x, p.y - pad.y) - r);
  }

  const lp = worldToPadLocal(p, pad);
  const hw = pad.width / 2;
  const hh = pad.height / 2;

  if (pad.shape === 'rect') {
    return distancePointToAxisAlignedRect(lp, hw, hh);
  }
  if (pad.shape === 'roundrect') {
    const ratio = Math.max(0, Math.min(0.5, pad.roundrectRratio ?? 0.25));
    const r = Math.min(pad.width, pad.height) * ratio;
    return Math.max(0, distancePointToAxisAlignedRect(lp, hw - r, hh - r) - r);
  }
  // oval (stadium/capsule)
  if (pad.width >= pad.height) {
    const r = hh;
    const spine = Math.max(0, hw - r);
    return Math.max(0, pointToSegmentDistance(lp, { x: -spine, y: 0 }, { x: spine, y: 0 }) - r);
  }
  const r = hw;
  const spine = Math.max(0, hh - r);
  return Math.max(0, pointToSegmentDistance(lp, { x: 0, y: -spine }, { x: 0, y: spine }) - r);
}

/**
 * Exact distance from a line segment `[a, b]` to a pad's copper geometry (0 if intersecting).
 */
export function distanceSegmentToPad(a: Point2D, b: Point2D, pad: PcbPad): number {
  if (pad.shape === 'circle') {
    const r = Math.max(pad.width, pad.height) / 2;
    return Math.max(0, pointToSegmentDistance(pad, a, b) - r);
  }

  const la = worldToPadLocal(a, pad);
  const lb = worldToPadLocal(b, pad);
  const hw = pad.width / 2;
  const hh = pad.height / 2;

  if (pad.shape === 'rect') {
    return distanceSegmentToAxisAlignedRect(la, lb, hw, hh);
  }
  if (pad.shape === 'roundrect') {
    const ratio = Math.max(0, Math.min(0.5, pad.roundrectRratio ?? 0.25));
    const r = Math.min(pad.width, pad.height) * ratio;
    return Math.max(0, distanceSegmentToAxisAlignedRect(la, lb, hw - r, hh - r) - r);
  }
  // oval (stadium/capsule)
  if (pad.width >= pad.height) {
    const r = hh;
    const spine = Math.max(0, hw - r);
    return Math.max(
      0,
      segmentToSegmentDistance(la, lb, { x: -spine, y: 0 }, { x: spine, y: 0 }) - r,
    );
  }
  const r = hw;
  const spine = Math.max(0, hh - r);
  return Math.max(0, segmentToSegmentDistance(la, lb, { x: 0, y: -spine }, { x: 0, y: spine }) - r);
}

export function distancePointToPadDrill(p: Point2D, pad: PcbPad): number {
  if (pad.drill === undefined || pad.drill <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(0, Math.hypot(p.x - pad.x, p.y - pad.y) - pad.drill / 2);
}

export function distanceSegmentToPadDrill(a: Point2D, b: Point2D, pad: PcbPad): number {
  if (pad.drill === undefined || pad.drill <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(0, pointToSegmentDistance(pad, a, b) - pad.drill / 2);
}

/**
 * Axis-aligned bounding box of a pad in world coordinates (conservative for rotated pads).
 */
export function getPadWorldBounds(pad: PcbPad): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (pad.shape === 'circle') {
    const r = Math.max(pad.width, pad.height) / 2;
    return { minX: pad.x - r, minY: pad.y - r, maxX: pad.x + r, maxY: pad.y + r };
  }
  if (pad.rotationDeg === 0) {
    const hw = pad.width / 2;
    const hh = pad.height / 2;
    return { minX: pad.x - hw, minY: pad.y - hh, maxX: pad.x + hw, maxY: pad.y + hh };
  }
  const rad = (pad.rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hw = (pad.width * c + pad.height * s) / 2;
  const hh = (pad.width * s + pad.height * c) / 2;
  return { minX: pad.x - hw, minY: pad.y - hh, maxX: pad.x + hw, maxY: pad.y + hh };
}

export function polygonBBox(polygon: readonly Point2D[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export class UnionFind {
  private readonly parent: Int32Array;
  private readonly rank: Int32Array;

  constructor(size: number) {
    this.parent = new Int32Array(size);
    this.rank = new Int32Array(size);
    for (let i = 0; i < size; i++) {
      this.parent[i] = i;
    }
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      const p = this.parent[root];
      if (p === undefined) break;
      root = p;
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent[cur];
      if (next === undefined) break;
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    const rankA = this.rank[ra] ?? 0;
    const rankB = this.rank[rb] ?? 0;
    if (rankA < rankB) {
      this.parent[ra] = rb;
    } else if (rankA > rankB) {
      this.parent[rb] = ra;
    } else {
      this.parent[rb] = ra;
      this.rank[ra] = rankA + 1;
    }
  }

  connected(a: number, b: number): boolean {
    return this.find(a) === this.find(b);
  }
}

export class SpatialHash<T> {
  private readonly cellSize: number;
  private readonly buckets = new Map<number, T[]>();

  constructor(cellSize = 5.0) {
    this.cellSize = cellSize;
  }

  private bucketKey(ix: number, iy: number): number {
    return (ix + 32768) * 65536 + (iy + 32768);
  }

  insert(minX: number, minY: number, maxX: number, maxY: number, item: T): void {
    const ix0 = Math.floor(minX / this.cellSize);
    const iy0 = Math.floor(minY / this.cellSize);
    const ix1 = Math.floor(maxX / this.cellSize);
    const iy1 = Math.floor(maxY / this.cellSize);
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const key = this.bucketKey(ix, iy);
        const list = this.buckets.get(key);
        if (list) {
          list.push(item);
        } else {
          this.buckets.set(key, [item]);
        }
      }
    }
  }

  query(minX: number, minY: number, maxX: number, maxY: number): T[] {
    const ix0 = Math.floor(minX / this.cellSize);
    const iy0 = Math.floor(minY / this.cellSize);
    const ix1 = Math.floor(maxX / this.cellSize);
    const iy1 = Math.floor(maxY / this.cellSize);
    const singleCell = ix0 === ix1 && iy0 === iy1;
    if (singleCell) {
      return this.buckets.get(this.bucketKey(ix0, iy0)) ?? [];
    }
    const seen = new Set<T>();
    const results: T[] = [];
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const list = this.buckets.get(this.bucketKey(ix, iy));
        if (!list) continue;
        for (const item of list) {
          if (!seen.has(item)) {
            seen.add(item);
            results.push(item);
          }
        }
      }
    }
    return results;
  }
}
