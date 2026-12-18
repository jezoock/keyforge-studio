import type { KeyboardProject } from '@keyforge/core-model';
import { buildPcbDesign } from '../builder/pcb-builder.js';
import type { KiCadProjectFiles } from '../types.js';
import { generateKicadPcb } from './kicad-pcb.js';
import { generateKicadPro } from './kicad-pro.js';
import { generateKicadSch } from './kicad-sch.js';

export { generateKicadPcb, generateKicadPro, generateKicadSch };

/**
 * Generates the complete KiCad 8/9 project bundle (`.kicad_pro`, `.kicad_sch`, `.kicad_pcb`)
 * alongside the structured `PcbDesign` intermediate representation.
 */
export function generateKicadProject(project: KeyboardProject): KiCadProjectFiles {
  const design = buildPcbDesign(project);
  return {
    projectJson: generateKicadPro(project, design),
    schematic: generateKicadSch(project, design),
    pcb: generateKicadPcb(project, design),
    design,
  };
}
