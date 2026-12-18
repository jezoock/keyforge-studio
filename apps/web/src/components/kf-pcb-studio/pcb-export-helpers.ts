import type { KeyboardProject } from '@keyforge/core-model';
import {
  exportSpecctraDsn,
  generateBuildPcbWorkflowYaml,
  generateJlcpcbBomCsv,
  generateJlcpcbCplCsv,
  generateKicadJobset,
  generateKicadPcb,
  generateKicadPro,
  generateKicadSch,
  type KiCadValidationReport,
  type PcbDesign,
  type PcbDrcReport,
  runPcbDrc,
  validateKicadProjectFiles,
} from '@keyforge/pcb-engine';
import { getPlatformBridge, type SaveFileResult } from '@keyforge/platform';
import { strToU8, zipSync } from 'fflate';

export type PcbExportFileKind =
  | 'kicad_pro'
  | 'kicad_sch'
  | 'kicad_pcb'
  | 'dsn'
  | 'kicad_jobset'
  | 'workflow_yml'
  | 'bom_csv'
  | 'cpl_csv';

export function sanitizePcbSlug(projectSlug: string): string {
  const cleaned = projectSlug
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'keyboard';
}

export interface PcbBundleFiles {
  slug: string;
  projectJson: string;
  schematic: string;
  pcb: string;
  dsn: string;
  jobset: string;
  workflowYaml: string;
  bomCsv: string;
  cplCsv: string;
  readmeTxt: string;
}

export function buildPcbReadmeText(
  project: KeyboardProject,
  design: PcbDesign,
  drcReport: PcbDrcReport,
  validationReport: KiCadValidationReport,
): string {
  const slug = sanitizePcbSlug(project.slug);
  const trackCount = design.tracks?.length ?? 0;
  const viaCount = design.vias?.length ?? 0;

  const lines: string[] = [
    '====================================================================',
    'KeyForge Studio — KiCad 9 PCB & JLCPCB Fabrication Pack',
    '====================================================================',
    '',
    `Project:            ${project.name} (${slug})`,
    `Controller:         ${design.hardwarePlan.controller.name} (${design.hardwarePlan.controller.mcu})`,
    `Board Dimensions:   ${design.outline.widthMm.toFixed(2)} × ${design.outline.heightMm.toFixed(2)} mm`,
    `Stackup:            ${design.config.layers}-layer · ${design.config.thicknessMm.toFixed(1)} mm · ${design.config.copperWeightOz} oz`,
    `Finish / Mask:      ${design.config.surfaceFinish.toUpperCase()} · ${design.config.solderMaskColor} mask · ${design.config.silkscreenColor} silkscreen`,
    `Components / Nets:  ${design.stats.pcbFootprintCount} footprints · ${design.stats.netCount} nets · ${design.stats.padCount} pads`,
    '',
    '--- Routing & Verification ---',
    `Copper Tracks:      ${trackCount} segments`,
    `Plated Vias:        ${viaCount} vias`,
    `Completion:         ${drcReport.completionPct.toFixed(1)}% (${drcReport.routedEdgeCount}/${drcReport.routedEdgeCount + drcReport.unroutedEdgeCount} airwires)`,
    `Embedded DRC:       ${drcReport.errorCount} errors, ${drcReport.warningCount} warnings`,
    `KiCad AST Check:    ${validationReport.isValid ? 'VALID' : `${validationReport.errors.length} error(s)`} (${validationReport.summary.schematicSymbols} symbols, ${validationReport.summary.pcbFootprints} footprints)`,
    '',
    '--- Design Rules ---',
    `Signal Trace:       ${design.config.routingRules.signalWidthMm.toFixed(2)} mm`,
    `Power Trace:        ${design.config.routingRules.powerWidthMm.toFixed(2)} mm`,
    `Clearance:          ${design.config.routingRules.clearanceMm.toFixed(2)} mm`,
    `Via Size / Drill:   ${design.config.routingRules.viaDiameterMm.toFixed(2)} / ${design.config.routingRules.viaDrillMm.toFixed(2)} mm`,
    '',
    '--- Included Files ---',
    `- ${slug}.kicad_pro                  KiCad 9 project configuration`,
    `- ${slug}.kicad_sch                  KiCad 9 hierarchical schematic`,
    `- ${slug}.kicad_pcb                  KiCad 9 PCB layout${trackCount > 0 ? ' (with routed copper)' : ''}`,
    `- ${slug}.dsn                        Specctra DSN for Freerouting / FastRoute`,
    `- ${slug}.kicad_jobset               KiCad 9 automated ERC/DRC/Gerber jobset`,
    '- .github/workflows/build-pcb.yml    GitHub Actions CI (kicad/kicad:9.0)',
    '- fabrication/jlcpcb-bom.csv         JLCPCB SMT BOM with LCSC part numbers',
    '- fabrication/jlcpcb-cpl.csv         JLCPCB Pick-and-Place CPL (mid X/Y/rot)',
    '',
    `--- Engineering Warnings (${design.warnings.length}) ---`,
  ];

  if (design.warnings.length === 0) {
    lines.push('None.');
  } else {
    for (const warn of design.warnings) {
      lines.push(`[${warn.severity.toUpperCase()}] (${warn.code}) ${warn.message}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function buildPcbExportBundle(
  project: KeyboardProject,
  design: PcbDesign,
  drcReport?: PcbDrcReport,
): PcbBundleFiles {
  const slug = sanitizePcbSlug(project.slug);
  const projectJson = generateKicadPro(project, design);
  const schematic = generateKicadSch(project, design);
  const pcb = generateKicadPcb(project, design);
  const dsn = exportSpecctraDsn(design);
  const jobset = generateKicadJobset(project, design);
  const workflowYaml = generateBuildPcbWorkflowYaml({
    projectSlug: slug,
    useFastroute: project.pcb.autoRouteEngine === 'fastroute',
  });
  const bomCsv = generateJlcpcbBomCsv(design);
  const cplCsv = generateJlcpcbCplCsv(design);

  const effectiveDrc = drcReport ?? runPcbDrc(design);
  const validationReport = validateKicadProjectFiles({
    projectJson,
    schematic,
    pcb,
    design,
  });
  const readmeTxt = buildPcbReadmeText(project, design, effectiveDrc, validationReport);

  return {
    slug,
    projectJson,
    schematic,
    pcb,
    dsn,
    jobset,
    workflowYaml,
    bomCsv,
    cplCsv,
    readmeTxt,
  };
}

export function buildPcbSingleFileSpec(
  project: KeyboardProject,
  design: PcbDesign,
  kind: PcbExportFileKind,
): { filename: string; content: string; mimeType: string } {
  const slug = sanitizePcbSlug(project.slug);
  switch (kind) {
    case 'kicad_pro':
      return {
        filename: `${slug}.kicad_pro`,
        content: generateKicadPro(project, design),
        mimeType: 'application/json',
      };
    case 'kicad_sch':
      return {
        filename: `${slug}.kicad_sch`,
        content: generateKicadSch(project, design),
        mimeType: 'text/plain',
      };
    case 'kicad_pcb':
      return {
        filename: `${slug}.kicad_pcb`,
        content: generateKicadPcb(project, design),
        mimeType: 'text/plain',
      };
    case 'dsn':
      return {
        filename: `${slug}.dsn`,
        content: exportSpecctraDsn(design),
        mimeType: 'text/plain',
      };
    case 'kicad_jobset':
      return {
        filename: `${slug}.kicad_jobset`,
        content: generateKicadJobset(project, design),
        mimeType: 'application/json',
      };
    case 'workflow_yml':
      return {
        filename: 'build-pcb.yml',
        content: generateBuildPcbWorkflowYaml({
          projectSlug: slug,
          useFastroute: project.pcb.autoRouteEngine === 'fastroute',
        }),
        mimeType: 'text/yaml',
      };
    case 'bom_csv':
      return {
        filename: `${slug}-jlcpcb-bom.csv`,
        content: generateJlcpcbBomCsv(design),
        mimeType: 'text/csv',
      };
    case 'cpl_csv':
      return {
        filename: `${slug}-jlcpcb-cpl.csv`,
        content: generateJlcpcbCplCsv(design),
        mimeType: 'text/csv',
      };
  }
}

export async function exportPcbSingleFile(
  project: KeyboardProject,
  design: PcbDesign,
  kind: PcbExportFileKind,
): Promise<SaveFileResult & { filename: string }> {
  const spec = buildPcbSingleFileSpec(project, design, kind);
  const res = await getPlatformBridge().saveFile({
    filename: spec.filename,
    content: spec.content,
    mimeType: spec.mimeType,
  });
  return { ...res, filename: spec.filename };
}

export function buildPcbZipBytes(
  project: KeyboardProject,
  design: PcbDesign,
  drcReport?: PcbDrcReport,
): Uint8Array {
  const bundle = buildPcbExportBundle(project, design, drcReport);
  const entries: Record<string, Uint8Array> = {
    [`${bundle.slug}.kicad_pro`]: strToU8(bundle.projectJson),
    [`${bundle.slug}.kicad_sch`]: strToU8(bundle.schematic),
    [`${bundle.slug}.kicad_pcb`]: strToU8(bundle.pcb),
    [`${bundle.slug}.dsn`]: strToU8(bundle.dsn),
    [`${bundle.slug}.kicad_jobset`]: strToU8(bundle.jobset),
    '.github/workflows/build-pcb.yml': strToU8(bundle.workflowYaml),
    'fabrication/jlcpcb-bom.csv': strToU8(bundle.bomCsv),
    'fabrication/jlcpcb-cpl.csv': strToU8(bundle.cplCsv),
    'README.txt': strToU8(bundle.readmeTxt),
  };
  return zipSync(entries, { level: 6 });
}

export async function exportPcbProjectZip(
  project: KeyboardProject,
  design: PcbDesign,
  drcReport?: PcbDrcReport,
): Promise<SaveFileResult & { filename: string }> {
  const slug = sanitizePcbSlug(project.slug);
  const filename = `${slug}-kicad-pcb-pack.zip`;
  const bytes = buildPcbZipBytes(project, design, drcReport);
  const res = await getPlatformBridge().saveFile({
    filename,
    content: bytes,
    mimeType: 'application/zip',
  });
  return { ...res, filename };
}
