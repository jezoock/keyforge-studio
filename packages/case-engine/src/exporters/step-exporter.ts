import { exportSTEP, type Shape3D } from 'replicad';
import type { CasePartSolidEntry } from '../types.js';

/**
 * Exports a single live OpenCASCADE B-Rep solid as ISO 10303-21 STEP bytes.
 */
export async function exportPartToStep(solid: Shape3D): Promise<Uint8Array> {
  const blob = solid.blobSTEP();
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Exports a multi-body assembly of named and colored B-Rep solids as a single STEP file.
 */
export async function exportAssemblyToStep(
  parts: readonly CasePartSolidEntry[],
): Promise<Uint8Array> {
  if (parts.length === 0) {
    throw new Error('Cannot export STEP assembly with zero parts.');
  }
  const blob = exportSTEP(
    parts.map((part) => ({
      shape: part.solid,
      name: part.name,
      color: part.colorHex,
    })),
    { unit: 'mm' },
  );
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}
