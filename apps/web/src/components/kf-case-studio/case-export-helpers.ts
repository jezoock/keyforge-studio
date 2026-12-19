import type { CaseBuildOptions, CasePartId } from '@keyforge/case-engine';
import type { KeyboardProject } from '@keyforge/core-model';
import { getPlatformBridge, type SaveFileResult } from '@keyforge/platform';
import { exportCaseBundleWorker } from '../../workers/case-cad.worker';
import { sanitizeCaseSlug } from './case-studio-helpers';

export interface CaseSaveResult extends SaveFileResult {
  filename: string;
}

/**
 * Exports all printable case parts packaged into a single ZIP archive of binary STL files.
 */
export async function exportCaseStlZip(
  project: KeyboardProject,
  options?: CaseBuildOptions,
): Promise<CaseSaveResult> {
  const bundle = await exportCaseBundleWorker(project, 'stl', options);
  const res = await getPlatformBridge().saveFile({
    filename: bundle.filename,
    content: bundle.bytes,
    mimeType: bundle.mimeType,
  });
  return { ...res, filename: bundle.filename };
}

/**
 * Exports an individual case part binary STL file matched by `partId`.
 */
export async function exportCaseSinglePartStl(
  project: KeyboardProject,
  partId: CasePartId,
  options?: CaseBuildOptions,
): Promise<CaseSaveResult> {
  const bundle = await exportCaseBundleWorker(project, 'stl', options);
  const slug = sanitizeCaseSlug(project.slug);
  const targetSuffix = `-${partId}.stl`;
  const match = bundle.partFiles?.find(
    (file) => file.filename === `${slug}-${partId}.stl` || file.filename.endsWith(targetSuffix),
  );
  if (!match) {
    throw new Error(`Part "${partId}" was not produced in the STL export bundle.`);
  }
  const res = await getPlatformBridge().saveFile({
    filename: match.filename,
    content: match.bytes,
    mimeType: 'model/stl',
  });
  return { ...res, filename: match.filename };
}

/**
 * Exports the multi-body 3MF assembly ready for PrusaSlicer, OrcaSlicer, or Bambu Studio.
 */
export async function exportCase3mf(
  project: KeyboardProject,
  options?: CaseBuildOptions,
): Promise<CaseSaveResult> {
  const bundle = await exportCaseBundleWorker(project, '3mf', options);
  const res = await getPlatformBridge().saveFile({
    filename: bundle.filename,
    content: bundle.bytes,
    mimeType: bundle.mimeType,
  });
  return { ...res, filename: bundle.filename };
}

/**
 * Exports the native B-Rep STEP assembly (ISO-10303-21) for CNC machining or CAD editing.
 */
export async function exportCaseStep(
  project: KeyboardProject,
  options?: CaseBuildOptions,
): Promise<CaseSaveResult> {
  const bundle = await exportCaseBundleWorker(project, 'step', options);
  const res = await getPlatformBridge().saveFile({
    filename: bundle.filename,
    content: bundle.bytes,
    mimeType: bundle.mimeType,
  });
  return { ...res, filename: bundle.filename };
}
