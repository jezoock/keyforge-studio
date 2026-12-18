import earcut from 'earcut';
import {
  createCirclePolygon,
  ensureWinding,
  simplifyCollinearVertices,
} from '../geometry/polygon-2d.js';
import type {
  PlateLayer,
  Point2D,
  Polygon2D,
  StlExportOptions,
  StlValidationReport,
} from '../types.js';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Triangle {
  a: Vec3;
  b: Vec3;
  c: Vec3;
}

function quantizeRingToYUp(poly: readonly Point2D[], heightMm: number, ccw: boolean): Polygon2D {
  const flipped = poly.map((p) => ({
    x: Math.fround(p.x),
    y: Math.fround(heightMm - p.y),
  }));
  const cleaned = simplifyCollinearVertices(flipped, 1e-5);
  return ensureWinding(cleaned, ccw);
}

function computeUnitNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len <= 1e-12) {
    return { x: 0, y: 0, z: 1 };
  }
  return { x: nx / len, y: ny / len, z: nz / len };
}

function pushSideWalls(triangles: Triangle[], ring: readonly Point2D[], thickness: number): void {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % n];
    if (!p0 || !p1) continue;
    const b0: Vec3 = { x: p0.x, y: p0.y, z: 0 };
    const b1: Vec3 = { x: p1.x, y: p1.y, z: 0 };
    const t0: Vec3 = { x: p0.x, y: p0.y, z: thickness };
    const t1: Vec3 = { x: p1.x, y: p1.y, z: thickness };
    // Right-handed outward normals for both CCW outer rings and CW hole rings.
    triangles.push({ a: b0, b: b1, c: t1 });
    triangles.push({ a: b0, b: t1, c: t0 });
  }
}

function encodeAsciiHeader(text: string): Uint8Array {
  const header = new Uint8Array(80);
  header.fill(0x20);
  const clamped = text.slice(0, 80);
  for (let i = 0; i < clamped.length; i++) {
    const code = clamped.charCodeAt(i);
    header[i] = code >= 32 && code <= 126 ? code : 0x3f;
  }
  return header;
}

interface IndexTriangle {
  a: number;
  b: number;
  c: number;
}

function pointOnOpenSegment2D(p: Point2D, a: Point2D, b: Point2D, tol = 1e-4): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return null;
  }
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (t <= 1e-6 || t >= 1 - 1e-6) {
    return null;
  }
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  const dist = Math.hypot(p.x - projX, p.y - projY);
  return dist <= tol ? t : null;
}

/**
 * Splits cap triangles along unpaired collinear edges produced by earcut when multiple cutouts
 * share an exact horizontal/vertical baseline (e.g. switch rows), eliminating T-junctions
 * without distorting any vertex coordinate.
 */
function resolveCapTJunctions(
  rawTris: IndexTriangle[],
  vertices: readonly Point2D[],
): IndexTriangle[] {
  let tris = rawTris;
  for (let pass = 0; pass < 16; pass++) {
    const dirCounts = new Map<string, number>();
    for (const tri of tris) {
      dirCounts.set(`${tri.a}>${tri.b}`, (dirCounts.get(`${tri.a}>${tri.b}`) ?? 0) + 1);
      dirCounts.set(`${tri.b}>${tri.c}`, (dirCounts.get(`${tri.b}>${tri.c}`) ?? 0) + 1);
      dirCounts.set(`${tri.c}>${tri.a}`, (dirCounts.get(`${tri.c}>${tri.a}`) ?? 0) + 1);
    }

    const next: IndexTriangle[] = [];
    let splitAny = false;

    const trySplitEdge = (u: number, v: number, w: number): IndexTriangle[] | null => {
      if (dirCounts.has(`${v}>${u}`)) {
        return null;
      }
      const pu = vertices[u];
      const pv = vertices[v];
      if (!pu || !pv) {
        return null;
      }
      const minX = Math.min(pu.x, pv.x) - 1e-4;
      const maxX = Math.max(pu.x, pv.x) + 1e-4;
      const minY = Math.min(pu.y, pv.y) - 1e-4;
      const maxY = Math.max(pu.y, pv.y) + 1e-4;

      const interior: Array<{ idx: number; t: number }> = [];
      for (let i = 0; i < vertices.length; i++) {
        if (i === u || i === v || i === w) continue;
        const p = vertices[i];
        if (!p || p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
        const t = pointOnOpenSegment2D(p, pu, pv);
        if (t !== null) {
          interior.push({ idx: i, t });
        }
      }
      if (interior.length === 0) {
        return null;
      }
      interior.sort((a, b) => a.t - b.t);
      const chain = [u, ...interior.map((item) => item.idx), v];
      const fan: IndexTriangle[] = [];
      for (let i = 0; i < chain.length - 1; i++) {
        const s0 = chain[i];
        const s1 = chain[i + 1];
        if (s0 !== undefined && s1 !== undefined) {
          fan.push({ a: s0, b: s1, c: w });
        }
      }
      return fan;
    };

    for (const tri of tris) {
      const splitAB = trySplitEdge(tri.a, tri.b, tri.c);
      if (splitAB) {
        next.push(...splitAB);
        splitAny = true;
        continue;
      }
      const splitBC = trySplitEdge(tri.b, tri.c, tri.a);
      if (splitBC) {
        next.push(...splitBC);
        splitAny = true;
        continue;
      }
      const splitCA = trySplitEdge(tri.c, tri.a, tri.b);
      if (splitCA) {
        next.push(...splitCA);
        splitAny = true;
        continue;
      }
      next.push(tri);
    }

    tris = next;
    if (!splitAny) {
      break;
    }
  }
  return tris;
}

/**
 * Exports a plate layer as a watertight IEEE-754 little-endian binary STL mesh
 * extruded from `z = 0` to `z = layer.thicknessMm` in right-handed Y-up mm space.
 */
export function exportPlateLayerToStl(
  layer: PlateLayer,
  options: StlExportOptions = {},
): Uint8Array {
  const thickness = Math.fround(layer.thicknessMm);
  const outerRing = quantizeRingToYUp(layer.outerContour, layer.heightMm, true);
  if (outerRing.length < 3) {
    throw new Error(
      `Cannot export STL for layer "${layer.id}": outer contour has fewer than 3 vertices.`,
    );
  }

  const holeRings: Polygon2D[] = [];
  for (const cutout of layer.cutouts) {
    const sourcePoly =
      cutout.circle && options.circleSegments
        ? createCirclePolygon(
            cutout.circle.cx,
            cutout.circle.cy,
            cutout.circle.radius,
            options.circleSegments,
          )
        : cutout.polygon;
    const holeRing = quantizeRingToYUp(sourcePoly, layer.heightMm, false);
    if (holeRing.length >= 3) {
      holeRings.push(holeRing);
    }
  }

  // Build flat vertex list shared identically across earcut caps and side walls.
  const vertices: Point2D[] = [];
  const flatCoords: number[] = [];
  const holeIndices: number[] = [];

  for (const pt of outerRing) {
    vertices.push(pt);
    flatCoords.push(pt.x, pt.y);
  }
  for (const ring of holeRings) {
    holeIndices.push(vertices.length);
    for (const pt of ring) {
      vertices.push(pt);
      flatCoords.push(pt.x, pt.y);
    }
  }

  const indices = earcut(flatCoords, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const rawCapTris: IndexTriangle[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i];
    const ib = indices[i + 1];
    const ic = indices[i + 2];
    if (ia === undefined || ib === undefined || ic === undefined) continue;
    rawCapTris.push({ a: ia, b: ib, c: ic });
  }

  const capTris = resolveCapTJunctions(rawCapTris, vertices);
  const triangles: Triangle[] = [];

  for (const tri of capTris) {
    const pa = vertices[tri.a];
    const pb = vertices[tri.b];
    const pc = vertices[tri.c];
    if (!pa || !pb || !pc) continue;

    // Top cap (z = thickness, outward normal +Z).
    triangles.push({
      a: { x: pa.x, y: pa.y, z: thickness },
      b: { x: pb.x, y: pb.y, z: thickness },
      c: { x: pc.x, y: pc.y, z: thickness },
    });
    // Bottom cap (z = 0, reversed winding, outward normal -Z).
    triangles.push({
      a: { x: pa.x, y: pa.y, z: 0 },
      b: { x: pc.x, y: pc.y, z: 0 },
      c: { x: pb.x, y: pb.y, z: 0 },
    });
  }

  pushSideWalls(triangles, outerRing, thickness);
  for (const holeRing of holeRings) {
    pushSideWalls(triangles, holeRing, thickness);
  }

  const byteLength = 84 + triangles.length * 50;
  const buffer = new ArrayBuffer(byteLength);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const headerText =
    options.headerText ??
    `KeyForge Studio STL | ${layer.id} | ${layer.widthMm.toFixed(2)}x${layer.heightMm.toFixed(2)}x${layer.thicknessMm.toFixed(2)}mm`;
  bytes.set(encodeAsciiHeader(headerText), 0);
  view.setUint32(80, triangles.length, true);

  let offset = 84;
  for (const tri of triangles) {
    const n = computeUnitNormal(tri.a, tri.b, tri.c);
    view.setFloat32(offset, n.x, true);
    view.setFloat32(offset + 4, n.y, true);
    view.setFloat32(offset + 8, n.z, true);
    view.setFloat32(offset + 12, tri.a.x, true);
    view.setFloat32(offset + 16, tri.a.y, true);
    view.setFloat32(offset + 20, tri.a.z, true);
    view.setFloat32(offset + 24, tri.b.x, true);
    view.setFloat32(offset + 28, tri.b.y, true);
    view.setFloat32(offset + 32, tri.b.z, true);
    view.setFloat32(offset + 36, tri.c.x, true);
    view.setFloat32(offset + 40, tri.c.y, true);
    view.setFloat32(offset + 44, tri.c.z, true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}

const f32Scratch = new Float32Array(1);
const u32Scratch = new Uint32Array(f32Scratch.buffer);

function float32BitKey(value: number): string {
  f32Scratch[0] = value === 0 ? 0 : value;
  const bits = u32Scratch[0] ?? 0;
  return bits.toString(16).padStart(8, '0');
}

function vertexKey(x: number, y: number, z: number): string {
  return `${float32BitKey(x)},${float32BitKey(y)},${float32BitKey(z)}`;
}

/**
 * Validates binary STL integrity, half-edge manifoldness, unit normals, bounding box,
 * and signed volume using the divergence theorem.
 */
export function validateWatertightStl(buffer: Uint8Array): StlValidationReport {
  const errors: string[] = [];
  const emptyBox = {
    minX: 0,
    minY: 0,
    minZ: 0,
    maxX: 0,
    maxY: 0,
    maxZ: 0,
    widthMm: 0,
    heightMm: 0,
    depthMm: 0,
  };

  if (buffer.byteLength < 84) {
    errors.push(`Binary STL buffer too short (${buffer.byteLength} bytes; minimum is 84 bytes).`);
    return {
      isValid: false,
      isWatertight: false,
      triangleCount: 0,
      openEdges: 0,
      nonManifoldEdges: 0,
      invertedEdges: 0,
      nonFiniteVertices: 0,
      invalidNormals: 0,
      signedVolumeMm3: 0,
      boundingBox: emptyBox,
      errors,
    };
  }

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const triangleCount = view.getUint32(80, true);
  const expectedBytes = 84 + triangleCount * 50;
  if (buffer.byteLength !== expectedBytes) {
    errors.push(
      `STL byte length mismatch: expected ${expectedBytes} for ${triangleCount} triangles, got ${buffer.byteLength}.`,
    );
  }
  if (triangleCount === 0) {
    errors.push('Binary STL contains zero triangles.');
  }

  const directedCounts = new Map<string, number>();
  const undirectedCounts = new Map<string, number>();

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  let nonFiniteVertices = 0;
  let invalidNormals = 0;
  let signedVolumeSum = 0;

  const actualTriangles = Math.min(triangleCount, Math.floor((buffer.byteLength - 84) / 50));

  for (let i = 0; i < actualTriangles; i++) {
    const off = 84 + i * 50;
    const nx = view.getFloat32(off, true);
    const ny = view.getFloat32(off + 4, true);
    const nz = view.getFloat32(off + 8, true);
    const ax = view.getFloat32(off + 12, true);
    const ay = view.getFloat32(off + 16, true);
    const az = view.getFloat32(off + 20, true);
    const bx = view.getFloat32(off + 24, true);
    const by = view.getFloat32(off + 28, true);
    const bz = view.getFloat32(off + 32, true);
    const cx = view.getFloat32(off + 36, true);
    const cy = view.getFloat32(off + 40, true);
    const cz = view.getFloat32(off + 44, true);

    const nLen = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(nLen) || Math.abs(nLen - 1) > 1e-3) {
      invalidNormals += 1;
    }

    const coords = [ax, ay, az, bx, by, bz, cx, cy, cz];
    if (coords.some((v) => !Number.isFinite(v))) {
      nonFiniteVertices += 1;
      continue;
    }

    for (const [px, py, pz] of [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ] as const) {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
    }

    // Divergence theorem contribution: a · (b × c) / 6.
    const crossX = by * cz - bz * cy;
    const crossY = bz * cx - bx * cz;
    const crossZ = bx * cy - by * cx;
    signedVolumeSum += ax * crossX + ay * crossY + az * crossZ;

    const ka = vertexKey(ax, ay, az);
    const kb = vertexKey(bx, by, bz);
    const kc = vertexKey(cx, cy, cz);

    const triEdges: ReadonlyArray<[string, string]> = [
      [ka, kb],
      [kb, kc],
      [kc, ka],
    ];
    for (const [u, v] of triEdges) {
      const dKey = `${u}>${v}`;
      directedCounts.set(dKey, (directedCounts.get(dKey) ?? 0) + 1);
      const uKey = u < v ? `${u}|${v}` : `${v}|${u}`;
      undirectedCounts.set(uKey, (undirectedCounts.get(uKey) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  let invertedEdges = 0;

  for (const count of undirectedCounts.values()) {
    if (count === 1) {
      openEdges += 1;
    } else if (count > 2) {
      nonManifoldEdges += 1;
    }
  }

  for (const [dKey, count] of directedCounts.entries()) {
    if (count > 1) {
      invertedEdges += 1;
    }
    const sep = dKey.indexOf('>');
    const u = dKey.slice(0, sep);
    const v = dKey.slice(sep + 1);
    const reverseKey = `${v}>${u}`;
    if (!directedCounts.has(reverseKey)) {
      const uKey = u < v ? `${u}|${v}` : `${v}|${u}`;
      if ((undirectedCounts.get(uKey) ?? 0) > 1 && count === 1) {
        invertedEdges += 1;
      }
    }
  }

  const signedVolumeMm3 = signedVolumeSum / 6.0;
  if (nonFiniteVertices > 0) {
    errors.push(`Found ${nonFiniteVertices} triangles with non-finite vertices.`);
  }
  if (invalidNormals > 0) {
    errors.push(`Found ${invalidNormals} triangles with invalid or non-unit normals.`);
  }
  if (openEdges > 0) {
    errors.push(`Mesh has ${openEdges} open boundary edges.`);
  }
  if (nonManifoldEdges > 0) {
    errors.push(`Mesh has ${nonManifoldEdges} non-manifold edges.`);
  }
  if (invertedEdges > 0) {
    errors.push(`Mesh has ${invertedEdges} inconsistently oriented (duplicate directed) edges.`);
  }
  if (signedVolumeMm3 <= 0) {
    errors.push(`Mesh signed volume is non-positive (${signedVolumeMm3.toFixed(4)} mm³).`);
  }

  const hasBox = Number.isFinite(minX);
  const boundingBox = hasBox
    ? {
        minX,
        minY,
        minZ,
        maxX,
        maxY,
        maxZ,
        widthMm: maxX - minX,
        heightMm: maxY - minY,
        depthMm: maxZ - minZ,
      }
    : emptyBox;

  const isValid =
    buffer.byteLength === expectedBytes &&
    triangleCount > 0 &&
    nonFiniteVertices === 0 &&
    invalidNormals === 0;
  const isWatertight =
    isValid &&
    openEdges === 0 &&
    nonManifoldEdges === 0 &&
    invertedEdges === 0 &&
    signedVolumeMm3 > 0;

  return {
    isValid,
    isWatertight,
    triangleCount,
    openEdges,
    nonManifoldEdges,
    invertedEdges,
    nonFiniteVertices,
    invalidNormals,
    signedVolumeMm3,
    boundingBox,
    errors,
  };
}
