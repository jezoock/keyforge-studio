import type { KeyboardProject } from '@keyforge/core-model';
import { buildCaseAssembly } from './builders/build-assembly.js';
import { computePrintBedReport } from './builders/print-bed.js';
import { extractCasePartMesh } from './exporters/mesh-extractor.js';
import { exportAssemblyToStep, exportPartToStep } from './exporters/step-exporter.js';
import { exportCaseMeshToStl } from './exporters/stl-exporter.js';
import { exportCaseAssemblyTo3mf } from './exporters/threemf-exporter.js';
import { unionBoxes3D } from './kernel/cad-helpers.js';
import type { CaseBuildOptions, CaseModelResult, CasePartArtifact } from './types.js';

/**
 * Generates the complete parametric 3D CAD case model, meshes, collisions, print-bed analysis,
 * and optional STL/3MF/STEP binary exports. Always disposes every OpenCASCADE WASM object in `finally`.
 */
export async function generateCaseModel(
  project: KeyboardProject,
  options: CaseBuildOptions = {},
): Promise<CaseModelResult> {
  const startMs = Date.now();
  const handle = await buildCaseAssembly(project, options);

  try {
    const { plan, parts: solidParts } = handle;
    const includeStl = options.includeStl ?? true;
    const includeStep = options.includeStep ?? false;
    const include3mf = options.include3mf ?? true;

    const partArtifacts: CasePartArtifact[] = [];

    for (const entry of solidParts) {
      const extracted = extractCasePartMesh(entry.solid, {
        ...(options.meshTolerance !== undefined ? { tolerance: options.meshTolerance } : {}),
        ...(options.meshAngularTolerance !== undefined
          ? { angularTolerance: options.meshAngularTolerance }
          : {}),
      });

      const artifact: CasePartArtifact = {
        id: entry.id,
        name: entry.name,
        role: entry.role,
        materialHint: entry.materialHint,
        colorHex: entry.colorHex,
        explodedOffsetMm: entry.explodedOffsetMm,
        boundingBox: extracted.boundingBox,
        volumeMm3: extracted.volumeMm3,
        mesh: extracted.mesh,
      };

      if (includeStl) {
        artifact.stlBytes = exportCaseMeshToStl(
          extracted.mesh,
          `KeyForge Studio | ${plan.projectSlug} | ${entry.id}`,
        );
      }

      if (includeStep) {
        artifact.stepBytes = await exportPartToStep(entry.solid);
      }

      partArtifacts.push(artifact);
    }

    let assemblyStepBytes: Uint8Array | undefined;
    if (includeStep && solidParts.length > 0) {
      assemblyStepBytes = await exportAssemblyToStep(solidParts);
    }

    let assembly3mfBytes: Uint8Array | undefined;
    if (include3mf && partArtifacts.length > 0) {
      assembly3mfBytes = exportCaseAssemblyTo3mf(
        partArtifacts,
        `${plan.projectName} — Case Assembly`,
      );
    }

    const outerBounds = unionBoxes3D(partArtifacts.map((part) => part.boundingBox));
    const isSplit = partArtifacts.some(
      (part) =>
        part.id === 'bottom-case-left' ||
        part.id === 'bottom-case-right' ||
        part.id === 'top-case-left' ||
        part.id === 'top-case-right',
    );
    const printBed = computePrintBedReport(partArtifacts, {
      isSplit,
      ...(options.splitForPrintBed?.bedWidthMm !== undefined
        ? { bedWidthMm: options.splitForPrintBed.bedWidthMm }
        : {}),
      ...(options.splitForPrintBed?.bedDepthMm !== undefined
        ? { bedDepthMm: options.splitForPrintBed.bedDepthMm }
        : {}),
    });

    const result: CaseModelResult = {
      projectId: plan.projectId,
      projectSlug: plan.projectSlug,
      projectName: plan.projectName,
      mountStyle: plan.mountStyle,
      profile: plan.profile,
      typingAngleDeg: plan.typingAngleDeg,
      outerBounds,
      parts: partArtifacts,
      internalMockups: plan.internalMockups,
      warnings: plan.warnings,
      collisions: plan.collisions,
      printBed,
      buildTimeMs: Math.max(0, Date.now() - startMs),
    };

    if (assemblyStepBytes) {
      result.assemblyStepBytes = assemblyStepBytes;
    }
    if (assembly3mfBytes) {
      result.assembly3mfBytes = assembly3mfBytes;
    }

    return result;
  } finally {
    handle.dispose();
  }
}
