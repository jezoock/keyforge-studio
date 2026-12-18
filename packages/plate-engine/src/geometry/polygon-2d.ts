import { rotatePointMm } from '@keyforge/core-model';
import type { BoundingBoxMm, Point2D, Polygon2D } from '../types.js';

const EPS = 1e-9;

function getAt(poly: readonly Point2D[], index: number): Point2D {
  const n = poly.length;
  const pt = poly[((index % n) + n) % n];
  if (!pt) {
    throw new Error('Cannot access vertex of an empty polygon.');
  }
  return pt;
}

export function clonePolygon(poly: readonly Point2D[]): Polygon2D {
  return poly.map((p) => ({ x: p.x, y: p.y }));
}

export function translatePolygon(poly: readonly Point2D[], dx: number, dy: number): Polygon2D {
  return poly.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

export function transformPolygon(
  poly: readonly Point2D[],
  center: Point2D,
  angleDeg: number,
): Polygon2D {
  const rotated =
    angleDeg === 0 ? poly : poly.map((p) => rotatePointMm(p, { x: 0, y: 0 }, angleDeg));
  return rotated.map((p) => ({ x: p.x + center.x, y: p.y + center.y }));
}

export function polygonSignedArea(poly: readonly Point2D[]): number {
  const n = poly.length;
  if (n < 3) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = getAt(poly, i);
    const b = getAt(poly, i + 1);
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonArea(poly: readonly Point2D[]): number {
  return Math.abs(polygonSignedArea(poly));
}

/**
 * Ensures mathematical winding sign:
 * - `ccw = true`  => `polygonSignedArea(poly) > 0` (CCW in Y-up; visually CW in Y-down)
 * - `ccw = false` => `polygonSignedArea(poly) < 0` (CW in Y-up; visually CCW in Y-down)
 */
export function ensureWinding(poly: readonly Point2D[], ccw: boolean): Polygon2D {
  const area = polygonSignedArea(poly);
  const copy = clonePolygon(poly);
  if ((ccw && area < 0) || (!ccw && area > 0)) {
    copy.reverse();
  }
  return copy;
}

export function polygonBounds(poly: readonly Point2D[]): BoundingBoxMm {
  if (poly.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, widthMm: 0, heightMm: 0 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of poly) {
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

export function createRectPolygon(x: number, y: number, width: number, height: number): Polygon2D {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

export function createRoundedRectPolygon(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  arcSegments = 8,
): Polygon2D {
  const maxRadius = Math.min(width, height) * 0.5;
  const r = Math.max(0, Math.min(radius, maxRadius));
  if (r <= 1e-6) {
    return createRectPolygon(x, y, width, height);
  }
  const segs = Math.max(2, Math.floor(arcSegments));
  const pts: Polygon2D = [];

  // Four corner arcs walked in mathematical CCW order (visual CW in Y-down).
  const corners: ReadonlyArray<{ cx: number; cy: number; startAngle: number }> = [
    { cx: x + width - r, cy: y + r, startAngle: -Math.PI / 2 },
    { cx: x + width - r, cy: y + height - r, startAngle: 0 },
    { cx: x + r, cy: y + height - r, startAngle: Math.PI / 2 },
    { cx: x + r, cy: y + r, startAngle: Math.PI },
  ];

  for (const corner of corners) {
    for (let i = 0; i <= segs; i++) {
      const angle = corner.startAngle + (i / segs) * (Math.PI / 2);
      const px = corner.cx + Math.cos(angle) * r;
      const py = corner.cy + Math.sin(angle) * r;
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(px - prev.x, py - prev.y) > 1e-6) {
        pts.push({ x: px, y: py });
      }
    }
  }

  return simplifyCollinearVertices(pts, 1e-7);
}

export function createCirclePolygon(
  cx: number,
  cy: number,
  radius: number,
  segments = 48,
): Polygon2D {
  const count = Math.max(8, Math.floor(segments));
  const pts: Polygon2D = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    });
  }
  return pts;
}

export function simplifyCollinearVertices(poly: readonly Point2D[], eps = 1e-6): Polygon2D {
  const deduped: Polygon2D = [];
  for (const pt of poly) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > eps) {
      deduped.push({ x: pt.x, y: pt.y });
    }
  }
  while (deduped.length > 1) {
    const first = deduped[0];
    const last = deduped[deduped.length - 1];
    if (!first || !last || Math.hypot(first.x - last.x, first.y - last.y) > eps) {
      break;
    }
    deduped.pop();
  }

  if (deduped.length < 3) {
    return deduped;
  }

  let current = deduped;
  let changed = true;
  while (changed && current.length >= 3) {
    changed = false;
    const next: Polygon2D = [];
    for (let i = 0; i < current.length; i++) {
      const prev = getAt(current, i - 1);
      const curr = getAt(current, i);
      const after = getAt(current, i + 1);
      const v1x = curr.x - prev.x;
      const v1y = curr.y - prev.y;
      const v2x = after.x - curr.x;
      const v2y = after.y - curr.y;
      const len1 = Math.hypot(v1x, v1y);
      const len2 = Math.hypot(v2x, v2y);
      if (len1 <= eps || len2 <= eps) {
        changed = true;
        continue;
      }
      const cross = Math.abs(v1x * v2y - v1y * v2x);
      const dot = v1x * v2x + v1y * v2y;
      // Remove collinear interior vertices and exact backtracking spikes.
      if (cross <= eps * len1 * len2 && dot >= 0) {
        changed = true;
        continue;
      }
      if (cross <= eps * len1 * len2 && dot < 0) {
        changed = true;
        continue;
      }
      next.push(curr);
    }
    current = next;
  }

  return current;
}

function orientation(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point2D, b: Point2D, p: Point2D, tol = 1e-8): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - tol &&
    p.x <= Math.max(a.x, b.x) + tol &&
    p.y >= Math.min(a.y, b.y) - tol &&
    p.y <= Math.max(a.y, b.y) + tol
  );
}

export function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);

  if (
    ((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) &&
    ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))
  ) {
    return true;
  }
  if (Math.abs(o1) <= EPS && onSegment(a, b, c)) return true;
  if (Math.abs(o2) <= EPS && onSegment(a, b, d)) return true;
  if (Math.abs(o3) <= EPS && onSegment(c, d, a)) return true;
  if (Math.abs(o4) <= EPS && onSegment(c, d, b)) return true;
  return false;
}

export function pointToSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= EPS) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInPolygon(point: Point2D, poly: readonly Point2D[]): boolean {
  const n = poly.length;
  if (n < 3) {
    return false;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pi = getAt(poly, i);
    const pj = getAt(poly, j);
    if (pointToSegmentDistance(point, pj, pi) <= 1e-8) {
      return true;
    }
    const intersects =
      pi.y > point.y !== pj.y > point.y &&
      point.x < ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonHasSelfIntersection(poly: readonly Point2D[]): boolean {
  const n = poly.length;
  if (n < 4) {
    return false;
  }
  for (let i = 0; i < n; i++) {
    const a = getAt(poly, i);
    const b = getAt(poly, i + 1);
    for (let j = i + 2; j < n; j++) {
      // Skip adjacent edges sharing the wrap-around vertex.
      if (i === 0 && j === n - 1) {
        continue;
      }
      const c = getAt(poly, j);
      const d = getAt(poly, j + 1);
      if (segmentsIntersect(a, b, c, d)) {
        return true;
      }
    }
  }
  return false;
}

export function isSimplePolygon(poly: readonly Point2D[]): boolean {
  if (poly.length < 3) {
    return false;
  }
  if (polygonArea(poly) <= 1e-6) {
    return false;
  }
  return !polygonHasSelfIntersection(poly);
}

function boxesOverlap(a: BoundingBoxMm, b: BoundingBoxMm, margin = 0): boolean {
  return (
    a.minX <= b.maxX + margin &&
    a.maxX >= b.minX - margin &&
    a.minY <= b.maxY + margin &&
    a.maxY >= b.minY - margin
  );
}

export function minDistanceBetweenPolygons(a: readonly Point2D[], b: readonly Point2D[]): number {
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < a.length; i++) {
    const pa = getAt(a, i);
    for (let j = 0; j < b.length; j++) {
      const d = pointToSegmentDistance(pa, getAt(b, j), getAt(b, j + 1));
      if (d < minDist) {
        minDist = d;
      }
    }
  }
  for (let j = 0; j < b.length; j++) {
    const pb = getAt(b, j);
    for (let i = 0; i < a.length; i++) {
      const d = pointToSegmentDistance(pb, getAt(a, i), getAt(a, i + 1));
      if (d < minDist) {
        minDist = d;
      }
    }
  }
  return minDist;
}

export function polygonsIntersect(
  a: readonly Point2D[],
  b: readonly Point2D[],
  clearanceMm = 0,
): boolean {
  if (a.length < 3 || b.length < 3) {
    return false;
  }
  const boxA = polygonBounds(a);
  const boxB = polygonBounds(b);
  if (!boxesOverlap(boxA, boxB, clearanceMm)) {
    return false;
  }

  for (let i = 0; i < a.length; i++) {
    const a1 = getAt(a, i);
    const a2 = getAt(a, i + 1);
    for (let j = 0; j < b.length; j++) {
      const b1 = getAt(b, j);
      const b2 = getAt(b, j + 1);
      if (segmentsIntersect(a1, a2, b1, b2)) {
        return true;
      }
    }
  }

  const firstA = getAt(a, 0);
  const firstB = getAt(b, 0);
  if (pointInPolygon(firstA, b) || pointInPolygon(firstB, a)) {
    return true;
  }

  if (clearanceMm > 0) {
    return minDistanceBetweenPolygons(a, b) < clearanceMm - 1e-6;
  }
  return false;
}

export function polygonContainsPolygon(
  outer: readonly Point2D[],
  inner: readonly Point2D[],
  marginMm = 0,
): boolean {
  if (outer.length < 3 || inner.length < 3) {
    return false;
  }
  const outerBox = polygonBounds(outer);
  const innerBox = polygonBounds(inner);
  if (
    innerBox.minX < outerBox.minX + marginMm - 1e-6 ||
    innerBox.maxX > outerBox.maxX - marginMm + 1e-6 ||
    innerBox.minY < outerBox.minY + marginMm - 1e-6 ||
    innerBox.maxY > outerBox.maxY - marginMm + 1e-6
  ) {
    return false;
  }

  for (const pt of inner) {
    if (!pointInPolygon(pt, outer)) {
      return false;
    }
  }

  for (let i = 0; i < inner.length; i++) {
    const i1 = getAt(inner, i);
    const i2 = getAt(inner, i + 1);
    for (let j = 0; j < outer.length; j++) {
      const o1 = getAt(outer, j);
      const o2 = getAt(outer, j + 1);
      if (segmentsIntersect(i1, i2, o1, o2)) {
        return false;
      }
    }
  }

  if (marginMm > 0) {
    return minDistanceBetweenPolygons(outer, inner) >= marginMm - 1e-6;
  }
  return true;
}

function computeRawMiterOffset(ccwPoly: readonly Point2D[], delta: number): Polygon2D {
  const n = ccwPoly.length;
  const tangents: Point2D[] = [];
  const normals: Point2D[] = [];

  for (let i = 0; i < n; i++) {
    const a = getAt(ccwPoly, i);
    const b = getAt(ccwPoly, i + 1);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= EPS) {
      tangents.push({ x: 1, y: 0 });
      normals.push({ x: 0, y: -1 });
    } else {
      const tx = dx / len;
      const ty = dy / len;
      tangents.push({ x: tx, y: ty });
      // Outward normal for signedArea > 0 polygon (both Y-up CCW and Y-down visual CW).
      normals.push({ x: ty, y: -tx });
    }
  }

  const miterLimit = Math.abs(delta) * 4;
  const result: Polygon2D = [];

  for (let i = 0; i < n; i++) {
    const prevIdx = (i - 1 + n) % n;
    const v = getAt(ccwPoly, i);
    const tPrev = getAt(tangents, prevIdx);
    const tCurr = getAt(tangents, i);
    const nPrev = getAt(normals, prevIdx);
    const nCurr = getAt(normals, i);

    const p1x = v.x + nPrev.x * delta;
    const p1y = v.y + nPrev.y * delta;
    const p2x = v.x + nCurr.x * delta;
    const p2y = v.y + nCurr.y * delta;

    const denom = tPrev.x * tCurr.y - tPrev.y * tCurr.x;
    if (Math.abs(denom) < 1e-6) {
      const nx = nPrev.x + nCurr.x;
      const ny = nPrev.y + nCurr.y;
      const nLen = Math.hypot(nx, ny);
      if (nLen <= EPS) {
        result.push({ x: p2x, y: p2y });
      } else {
        result.push({ x: v.x + (nx / nLen) * delta, y: v.y + (ny / nLen) * delta });
      }
      continue;
    }

    const diffX = p2x - p1x;
    const diffY = p2y - p1y;
    const s = (diffX * tCurr.y - diffY * tCurr.x) / denom;
    let ix = p1x + s * tPrev.x;
    let iy = p1y + s * tPrev.y;

    const ox = ix - v.x;
    const oy = iy - v.y;
    const oLen = Math.hypot(ox, oy);
    if (oLen > miterLimit && oLen > EPS) {
      const scale = miterLimit / oLen;
      ix = v.x + ox * scale;
      iy = v.y + oy * scale;
    }
    result.push({ x: ix, y: iy });
  }

  return simplifyCollinearVertices(result, 1e-7);
}

/**
 * Offsets a simple closed polygon outward by `delta` mm (positive expands, negative shrinks).
 * If the full offset would invert or self-intersect (e.g. a narrow slot shrunk past zero),
 * safely halves `delta` to find the largest valid non-self-intersecting offset.
 */
export function offsetPolygonOutward(poly: readonly Point2D[], delta: number): Polygon2D {
  const simplified = simplifyCollinearVertices(poly, 1e-7);
  if (simplified.length < 3 || Math.abs(delta) < 1e-9) {
    return simplified;
  }

  const originalArea = polygonSignedArea(simplified);
  const wasCcw = originalArea >= 0;
  const ccw = ensureWinding(simplified, true);

  let scale = 1;
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = computeRawMiterOffset(ccw, delta * scale);
    const candidateArea = polygonSignedArea(candidate);
    if (candidate.length >= 3 && candidateArea > 1e-4 && !polygonHasSelfIntersection(candidate)) {
      return wasCcw ? candidate : ensureWinding(candidate, false);
    }
    scale *= 0.5;
  }

  return simplified;
}
