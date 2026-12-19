import {
  type CaseBuildOptions,
  type CaseModelResult,
  generateCaseModel,
} from '@keyforge/case-engine';
import type { KeyboardProject } from '@keyforge/core-model';
import { zipSync } from 'fflate';

export type CaseExportFormat = 'stl' | '3mf' | 'step';

export interface CaseBundleExportResult {
  filename: string;
  bytes: Uint8Array;
  mimeType: string;
  partFiles?: Array<{ filename: string; bytes: Uint8Array }>;
}

export type CaseCadWorkerRequest =
  | {
      type: 'generate';
      project: KeyboardProject;
      options?: CaseBuildOptions;
    }
  | {
      type: 'export';
      project: KeyboardProject;
      format: CaseExportFormat;
      options?: CaseBuildOptions;
    };

export type CaseCadWorkerResponse =
  | { type: 'done'; result: CaseModelResult }
  | { type: 'export-done'; bundle: CaseBundleExportResult }
  | { type: 'error'; message: string };

interface WorkerScopeLike {
  postMessage: (message: CaseCadWorkerResponse) => void;
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<CaseCadWorkerRequest>) => void,
  ) => void;
}

const DEFAULT_WASM_URL = '/assets/wasm/replicad_single.wasm';

function resolveWorkerOptions(options?: CaseBuildOptions): CaseBuildOptions {
  if (options?.wasmUrl || options?.wasmBinary) {
    return { ...options };
  }
  const isNode =
    typeof process !== 'undefined' &&
    typeof process.versions?.node === 'string' &&
    process.versions.node.length > 0;
  return {
    ...options,
    ...(!isNode ? { wasmUrl: DEFAULT_WASM_URL } : {}),
  };
}

/**
 * StencilJS v4 Web Worker entrypoint for generating the parametric 3D CAD case model off-thread.
 */
export async function generateCaseModelWorker(
  project: KeyboardProject,
  options?: CaseBuildOptions,
): Promise<CaseModelResult> {
  return generateCaseModel(project, resolveWorkerOptions(options));
}

/**
 * StencilJS v4 Web Worker entrypoint for exporting STL (zipped + per-part), 3MF, or STEP bundles.
 */
export async function exportCaseBundleWorker(
  project: KeyboardProject,
  format: CaseExportFormat,
  options?: CaseBuildOptions,
): Promise<CaseBundleExportResult> {
  const result = await generateCaseModel(project, {
    ...resolveWorkerOptions(options),
    includeStl: format === 'stl',
    include3mf: format === '3mf',
    includeStep: format === 'step',
  });

  if (format === '3mf') {
    if (!result.assembly3mfBytes) {
      throw new Error('3MF assembly export did not produce output bytes.');
    }
    return {
      filename: `${result.projectSlug}-case.3mf`,
      bytes: result.assembly3mfBytes,
      mimeType: 'model/3mf',
    };
  }

  if (format === 'step') {
    if (!result.assemblyStepBytes) {
      throw new Error('STEP assembly export did not produce output bytes.');
    }
    const partFiles: Array<{ filename: string; bytes: Uint8Array }> = [];
    for (const part of result.parts) {
      if (part.stepBytes) {
        partFiles.push({
          filename: `${result.projectSlug}-${part.id}.step`,
          bytes: part.stepBytes,
        });
      }
    }
    return {
      filename: `${result.projectSlug}-case.step`,
      bytes: result.assemblyStepBytes,
      mimeType: 'application/step',
      partFiles,
    };
  }

  // STL bundle (ZIP containing each printable part STL).
  const zipEntries: Record<string, Uint8Array> = {};
  const partFiles: Array<{ filename: string; bytes: Uint8Array }> = [];
  for (const part of result.parts) {
    if (part.stlBytes) {
      const filename = `${result.projectSlug}-${part.id}.stl`;
      zipEntries[filename] = part.stlBytes;
      partFiles.push({ filename, bytes: part.stlBytes });
    }
  }
  const zipBytes = zipSync(zipEntries);
  return {
    filename: `${result.projectSlug}-case-stl.zip`,
    bytes: zipBytes,
    mimeType: 'application/zip',
    partFiles,
  };
}

/**
 * Handles an incoming CAD worker request message and posts typed results or errors back.
 */
export async function handleCaseCadWorkerMessage(
  request: CaseCadWorkerRequest,
  postMessage: (message: CaseCadWorkerResponse) => void,
): Promise<void> {
  try {
    if (request.type === 'generate') {
      const result = await generateCaseModelWorker(request.project, request.options);
      postMessage({ type: 'done', result });
      return;
    }
    if (request.type === 'export') {
      const bundle = await exportCaseBundleWorker(request.project, request.format, request.options);
      postMessage({ type: 'export-done', bundle });
      return;
    }
    postMessage({ type: 'error', message: 'Unsupported case CAD worker message type.' });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({ type: 'error', message });
  }
}

const workerScope = globalThis as unknown as Partial<WorkerScopeLike>;
if (
  typeof workerScope.addEventListener === 'function' &&
  typeof workerScope.postMessage === 'function' &&
  typeof (globalThis as { document?: unknown }).document === 'undefined'
) {
  const post = workerScope.postMessage.bind(workerScope);
  workerScope.addEventListener('message', (event) => {
    const data = event.data as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data) || !('type' in data)) {
      return;
    }
    void handleCaseCadWorkerMessage(data as CaseCadWorkerRequest, post);
  });
}
