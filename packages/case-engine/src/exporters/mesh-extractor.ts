import type { Shape3D } from 'replicad';
import { getShapeBox3D, safeMeasureVolume } from '../kernel/cad-helpers.js';
import type { CaseBox3D, CasePartMesh } from '../types.js';

export interface ExtractedMeshData {
  mesh: CasePartMesh;
  boundingBox: CaseBox3D;
  volumeMm3: number;
}

function computeSignedMeshVolume(vertices: Float32Array, triangles: Uint32Array): number {
  let sum = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const ia = (triangles[i] ?? 0) * 3;
    const ib = (triangles[i + 1] ?? 0) * 3;
    const ic = (triangles[i + 2] ?? 0) * 3;
    const ax = vertices[ia] ?? 0;
    const ay = vertices[ia + 1] ?? 0;
    const az = vertices[ia + 2] ?? 0;
    const bx = vertices[ib] ?? 0;
    const by = vertices[ib + 1] ?? 0;
    const bz = vertices[ib + 2] ?? 0;
    const cx = vertices[ic] ?? 0;
    const cy = vertices[ic + 1] ?? 0;
    const cz = vertices[ic + 2] ?? 0;
    const crossX = by * cz - bz * cy;
    const crossY = bz * cx - bx * cz;
    const crossZ = bx * cy - by * cx;
    sum += ax * crossX + ay * crossY + az * crossZ;
  }
  return Math.abs(sum / 6.0);
}

/**
 * Extracts render-ready typed arrays (`Float32Array`/`Uint32Array`), crisp edge lines,
 * bounding box, and volume from a live OpenCASCADE/replicad `Shape3D`.
 */
export function extractCasePartMesh(
  solid: Shape3D,
  options: { tolerance?: number; angularTolerance?: number } = {},
): ExtractedMeshData {
  const tolerance = options.tolerance ?? 0.25;
  const angularTolerance = options.angularTolerance ?? 0.25;

  const shapeMesh = solid.mesh({ tolerance, angularTolerance });
  const edgeMesh = solid.meshEdges({ tolerance, angularTolerance });

  const vertices = new Float32Array(shapeMesh.vertices);
  const normals = new Float32Array(shapeMesh.normals);
  const triangles = new Uint32Array(shapeMesh.triangles);
  const edgeLines = new Float32Array(edgeMesh.lines);

  const boundingBox = getShapeBox3D(solid);
  const occtVolume = safeMeasureVolume(solid);
  const volumeMm3 = occtVolume > 0 ? occtVolume : computeSignedMeshVolume(vertices, triangles);

  return {
    mesh: {
      vertices,
      normals,
      triangles,
      edgeLines,
      triangleCount: Math.floor(triangles.length / 3),
    },
    boundingBox,
    volumeMm3,
  };
}
