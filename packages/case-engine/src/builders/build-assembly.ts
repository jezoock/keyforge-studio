import type { KeyboardProject } from '@keyforge/core-model';
import { CadDisposer } from '../kernel/disposer.js';
import { initCaseKernel } from '../kernel/occt-kernel.js';
import type { CaseAssemblyHandle, CaseBuildOptions, CasePartSolidEntry } from '../types.js';
import { buildCasePlan } from './case-plan.js';
import { splitCasePartForPrintBed } from './print-bed.js';
import { buildSandwichCase } from './sandwich-case.js';
import { buildTrayCase } from './tray-case.js';
import { buildTwoPieceCase } from './two-piece-case.js';

/**
 * Builds the live OpenCASCADE B-Rep solid assembly for a keyboard project.
 * Callers MUST call `handle.dispose()` once finished extracting meshes/exports.
 */
export async function buildCaseAssembly(
  project: KeyboardProject,
  options: CaseBuildOptions = {},
): Promise<CaseAssemblyHandle> {
  await initCaseKernel({
    ...(options.wasmUrl ? { wasmUrl: options.wasmUrl } : {}),
    ...(options.wasmBinary ? { wasmBinary: options.wasmBinary } : {}),
  });

  // Yield one macrotask turn so worker I/O/IPC (e.g. Vitest RPC ACKs and browser worker messages)
  // is serviced cleanly between consecutive synchronous OpenCASCADE WASM builds.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  const disposer = new CadDisposer();
  try {
    const plan = buildCasePlan(project);
    let parts: CasePartSolidEntry[];

    switch (plan.mountStyle) {
      case 'tray':
        parts = buildTrayCase(plan, disposer);
        break;
      case 'sandwich':
        parts = buildSandwichCase(plan, disposer);
        break;
      case 'top-mount':
      case 'gasket':
      case 'cyberdeck-clamshell':
        parts = buildTwoPieceCase(plan, disposer);
        break;
    }

    if (options.splitForPrintBed?.enabled) {
      const splitParts: CasePartSolidEntry[] = [];
      for (const entry of parts) {
        splitParts.push(
          ...splitCasePartForPrintBed(entry, options.splitForPrintBed, disposer, plan.warnings),
        );
      }
      parts = splitParts;
    }

    return {
      plan,
      parts,
      dispose: () => {
        disposer.disposeAll();
      },
    };
  } catch (error) {
    disposer.disposeAll();
    throw error;
  }
}
