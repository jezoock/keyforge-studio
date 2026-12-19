import type { CasePartMesh } from '../types.js';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface WeldedTriangle {
  a: number;
  b: number;
  c: number;
}

const WELD_EPSILON_MM = 1e-3;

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

function computeUnitNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 | null {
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
  if (!Number.isFinite(len) || len <= 1e-9) {
    return null;
  }
  return { x: nx / len, y: ny / len, z: nz / len };
}

/**
 * Welds near-coincident vertices emitted separately across OpenCASCADE B-Rep face seams
 * using a 3D spatial hash with 27-neighbor lookup, guaranteeing exact float32 coordinate
 * identity across shared triangle edges.
 */
export function weldCaseMeshForExport(
  mesh: CasePartMesh,
  epsilonMm = WELD_EPSILON_MM,
): { vertices: Vec3[]; triangles: WeldedTriangle[] } {
  const cellSize = Math.max(1e-4, epsilonMm);
  const epsSq = cellSize * cellSize;
  const grid = new Map<string, number[]>();
  const uniqueVerts: Vec3[] = [];
  const remap = new Int32Array(Math.floor(mesh.vertices.length / 3));

  const getCell = (v: number): number => Math.floor(v / cellSize);

  for (let i = 0; i < remap.length; i++) {
    const fx = Math.fround(mesh.vertices[i * 3] ?? 0);
    const fy = Math.fround(mesh.vertices[i * 3 + 1] ?? 0);
    const fz = Math.fround(mesh.vertices[i * 3 + 2] ?? 0);
    const x = fx === 0 ? 0 : fx;
    const y = fy === 0 ? 0 : fy;
    const z = fz === 0 ? 0 : fz;

    const cx = getCell(x);
    const cy = getCell(y);
    const cz = getCell(z);

    let matched = -1;
    for (let dx = -1; dx <= 1 && matched < 0; dx++) {
      for (let dy = -1; dy <= 1 && matched < 0; dy++) {
        for (let dz = -1; dz <= 1 && matched < 0; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (const candidateIdx of bucket) {
            const c = uniqueVerts[candidateIdx];
            if (!c) continue;
            const ddx = c.x - x;
            const ddy = c.y - y;
            const ddz = c.z - z;
            if (ddx * ddx + ddy * ddy + ddz * ddz <= epsSq) {
              matched = candidateIdx;
              break;
            }
          }
        }
      }
    }

    if (matched >= 0) {
      remap[i] = matched;
    } else {
      const idx = uniqueVerts.length;
      uniqueVerts.push({ x, y, z });
      remap[i] = idx;
      const key = `${cx},${cy},${cz}`;
      const list = grid.get(key);
      if (list) {
        list.push(idx);
      } else {
        grid.set(key, [idx]);
      }
    }
  }

  const triangles: WeldedTriangle[] = [];
  const seenTriKeys = new Set<string>();
  let signedVolSum = 0;

  for (let t = 0; t < mesh.triangles.length; t += 3) {
    const rawA = mesh.triangles[t];
    const rawB = mesh.triangles[t + 1];
    const rawC = mesh.triangles[t + 2];
    if (rawA === undefined || rawB === undefined || rawC === undefined) continue;

    const a = remap[rawA] ?? -1;
    const b = remap[rawB] ?? -1;
    const c = remap[rawC] ?? -1;
    if (a < 0 || b < 0 || c < 0 || a === b || b === c || c === a) continue;

    const va = uniqueVerts[a];
    const vb = uniqueVerts[b];
    const vc = uniqueVerts[c];
    if (!va || !vb || !vc) continue;
    if (!computeUnitNormal(va, vb, vc)) continue;

    // Canonicalize duplicate check regardless of cyclic shift.
    let key: string;
    if (a < b && a < c) {
      key = `${a},${b},${c}`;
    } else if (b < a && b < c) {
      key = `${b},${c},${a}`;
    } else {
      key = `${c},${a},${b}`;
    }
    if (seenTriKeys.has(key)) continue;
    seenTriKeys.add(key);

    triangles.push({ a, b, c });
    const crossX = vb.y * vc.z - vb.z * vc.y;
    const crossY = vb.z * vc.x - vb.x * vc.z;
    const crossZ = vb.x * vc.y - vb.y * vc.x;
    signedVolSum += va.x * crossX + va.y * crossY + va.z * crossZ;
  }

  // Ensure positive outward signed volume.
  if (signedVolSum < 0) {
    for (const tri of triangles) {
      const tmp = tri.b;
      tri.b = tri.c;
      tri.c = tmp;
    }
  }

  return { vertices: uniqueVerts, triangles };
}

/**
 * Exports a case part mesh as an IEEE-754 little-endian binary STL buffer in millimeters.
 * Seam vertices are welded cleanly so the resulting mesh matches strict manifold checks.
 */
export function exportCaseMeshToStl(
  mesh: CasePartMesh,
  headerText = 'KeyForge Studio Case STL',
): Uint8Array {
  const { vertices, triangles } = weldCaseMeshForExport(mesh);

  const byteLength = 84 + triangles.length * 50;
  const buffer = new ArrayBuffer(byteLength);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  bytes.set(encodeAsciiHeader(headerText), 0);
  view.setUint32(80, triangles.length, true);

  let offset = 84;
  for (const tri of triangles) {
    const a = vertices[tri.a];
    const b = vertices[tri.b];
    const c = vertices[tri.c];
    if (!a || !b || !c) continue;
    const n = computeUnitNormal(a, b, c) ?? { x: 0, y: 0, z: 1 };

    view.setFloat32(offset, n.x, true);
    view.setFloat32(offset + 4, n.y, true);
    view.setFloat32(offset + 8, n.z, true);
    view.setFloat32(offset + 12, a.x, true);
    view.setFloat32(offset + 16, a.y, true);
    view.setFloat32(offset + 20, a.z, true);
    view.setFloat32(offset + 24, b.x, true);
    view.setFloat32(offset + 28, b.y, true);
    view.setFloat32(offset + 32, b.z, true);
    view.setFloat32(offset + 36, c.x, true);
    view.setFloat32(offset + 40, c.y, true);
    view.setFloat32(offset + 44, c.z, true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}
