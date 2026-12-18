import type { KeyboardProject } from '@keyforge/core-model';
import type { PcbDesign } from '../types.js';

/**
 * Generates a KiCad 9 `.kicad_jobset` JSON configuration file automating ERC, DRC,
 * JLCPCB-ready Gerbers, Excellon drill files, Pick-and-Place CPL CSV, and SVG renders.
 */
export function generateKicadJobset(project: KeyboardProject, design: PcbDesign): string {
  const copperLayers =
    design.config.layers === 4 ? ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] : ['F.Cu', 'B.Cu'];
  const gerberLayers = [
    ...copperLayers,
    'F.Paste',
    'B.Paste',
    'F.SilkS',
    'B.SilkS',
    'F.Mask',
    'B.Mask',
    'Edge.Cuts',
  ];

  const jobset = {
    meta: {
      version: 1,
      generator: 'keyforge-studio',
      projectSlug: project.slug,
      projectName: project.name,
      layerCount: design.config.layers,
    },
    jobs: [
      {
        type: 'sch_erc',
        id: 'erc-check',
        description: 'Electrical Rules Check (schematic)',
        settings: {
          input: `${project.slug}.kicad_sch`,
          output: `reports/${project.slug}-erc.json`,
          format: 'json',
          severityError: true,
          exitCodeViolations: true,
        },
      },
      {
        type: 'pcb_drc',
        id: 'drc-check',
        description: 'Design Rules Check with zone refill',
        settings: {
          input: `${project.slug}.kicad_pcb`,
          output: `reports/${project.slug}-drc.json`,
          format: 'json',
          refillZones: true,
          severityError: true,
          exitCodeViolations: false,
        },
      },
      {
        type: 'pcb_export_gerbers',
        id: 'jlcpcb-gerbers',
        description: 'JLCPCB RS-274X Gerber export',
        settings: {
          input: `${project.slug}.kicad_pcb`,
          outputDir: 'production/gerbers',
          layers: gerberLayers,
          useDrillFileOrigin: false,
          excludeRefDes: false,
          includeBorderTitle: false,
        },
      },
      {
        type: 'pcb_export_drill',
        id: 'jlcpcb-drill',
        description: 'JLCPCB Excellon drill & map export',
        settings: {
          input: `${project.slug}.kicad_pcb`,
          outputDir: 'production/gerbers',
          format: 'excellon',
          units: 'mm',
          zeroFormat: 'decimal',
          pthAndNpthSingleFile: false,
        },
      },
      {
        type: 'pcb_export_pos',
        id: 'jlcpcb-cpl',
        description: 'JLCPCB Pick-and-Place CPL CSV export',
        settings: {
          input: `${project.slug}.kicad_pcb`,
          output: 'production/cpl.csv',
          format: 'csv',
          units: 'mm',
          side: 'both',
          excludeDnp: true,
          smdOnly: false,
        },
      },
      {
        type: 'pcb_export_svg',
        id: 'render-svg-top',
        description: 'Top copper + silkscreen + outline SVG preview',
        settings: {
          input: `${project.slug}.kicad_pcb`,
          output: `renders/${project.slug}-top.svg`,
          layers: ['F.Cu', 'F.SilkS', 'Edge.Cuts'],
          fitPageToBoard: true,
          blackAndWhite: false,
        },
      },
      {
        type: 'pcb_export_svg',
        id: 'render-svg-bottom',
        description: 'Bottom copper + silkscreen + outline SVG preview',
        settings: {
          input: `${project.slug}.kicad_pcb`,
          output: `renders/${project.slug}-bottom.svg`,
          layers: ['B.Cu', 'B.SilkS', 'Edge.Cuts'],
          mirror: true,
          fitPageToBoard: true,
          blackAndWhite: false,
        },
      },
    ],
    outputs: [
      {
        id: 'production-bundle',
        type: 'folder',
        path: 'production',
        jobs: ['jlcpcb-gerbers', 'jlcpcb-drill', 'jlcpcb-cpl'],
      },
      {
        id: 'validation-reports',
        type: 'folder',
        path: 'reports',
        jobs: ['erc-check', 'drc-check'],
      },
      {
        id: 'svg-renders',
        type: 'folder',
        path: 'renders',
        jobs: ['render-svg-top', 'render-svg-bottom'],
      },
    ],
  };

  return `${JSON.stringify(jobset, null, 2)}\n`;
}
