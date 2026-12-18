import { roundCoord } from '../library/index.js';
import type { PcbDesign } from '../types.js';

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatRefSortKey(ref: string): [string, number, string] {
  const match = /^([A-Za-z_]+)(\d+)$/.exec(ref);
  if (!match) return [ref, 0, ref];
  return [match[1] ?? ref, Number.parseInt(match[2] ?? '0', 10), ref];
}

function compareRefs(a: string, b: string): number {
  const ka = formatRefSortKey(a);
  const kb = formatRefSortKey(b);
  if (ka[0] !== kb[0]) return ka[0].localeCompare(kb[0]);
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  return ka[2].localeCompare(kb[2]);
}

/**
 * Generates a JLCPCB-ready grouped BOM CSV (`Comment,Designator,Footprint,LCSC Part #`)
 * containing all `inBom && onBoard` components with assigned LCSC part numbers.
 */
export function generateJlcpcbBomCsv(design: PcbDesign): string {
  interface BomGroup {
    comment: string;
    footprint: string;
    lcsc: string;
    refs: string[];
  }

  const groups = new Map<string, BomGroup>();

  for (const comp of design.components) {
    if (!comp.inBom || !comp.onBoard || !comp.lcsc) continue;
    const lcsc = comp.lcsc.trim();
    if (lcsc === '') continue;
    const key = `${comp.value}||${comp.footprintName}||${lcsc}`;
    const existing = groups.get(key);
    if (existing) {
      existing.refs.push(comp.ref);
    } else {
      groups.set(key, {
        comment: comp.value,
        footprint: comp.footprintName,
        lcsc,
        refs: [comp.ref],
      });
    }
  }

  const sortedGroups = [...groups.values()].sort((a, b) => {
    if (a.lcsc !== b.lcsc) return a.lcsc.localeCompare(b.lcsc);
    if (a.footprint !== b.footprint) return a.footprint.localeCompare(b.footprint);
    return a.comment.localeCompare(b.comment);
  });

  const rows = ['Comment,Designator,Footprint,LCSC Part #'];
  for (const group of sortedGroups) {
    const designators = [...group.refs].sort(compareRefs).join(',');
    rows.push(
      [
        escapeCsvCell(group.comment),
        escapeCsvCell(designators),
        escapeCsvCell(group.footprint),
        escapeCsvCell(group.lcsc),
      ].join(','),
    );
  }

  return `${rows.join('\n')}\n`;
}

/**
 * Generates a JLCPCB-ready Pick-and-Place CPL CSV (`Designator,Mid X,Mid Y,Layer,Rotation`)
 * using board-relative mm coordinates (origin at bottom-left corner of the PCB outline,
 * Y pointing upward matching JLCPCB's placement convention).
 */
export function generateJlcpcbCplCsv(design: PcbDesign): string {
  const minX = design.outline.bounds.minX;
  const maxY = design.outline.bounds.maxY;

  const mountable = design.components
    .filter((comp) => {
      if (!comp.onBoard || comp.pcbOnly) return false;
      // Include all SMT/mountable electrical components (exclude mechanical NPTH holes).
      const hasCopperPad = comp.pads.some((p) => p.type === 'smd' || p.type === 'thru_hole');
      return hasCopperPad;
    })
    .sort((a, b) => compareRefs(a.ref, b.ref));

  const rows = ['Designator,Mid X,Mid Y,Layer,Rotation'];
  for (const comp of mountable) {
    const midX = roundCoord(comp.x - minX, 4);
    const midY = roundCoord(maxY - comp.y, 4);
    const layer = comp.side === 'B.Cu' ? 'bottom' : 'top';
    const normRot = roundCoord(((comp.rotationDeg % 360) + 360) % 360, 2);
    rows.push(
      [escapeCsvCell(comp.ref), `${midX}mm`, `${midY}mm`, layer, String(normRot)].join(','),
    );
  }

  return `${rows.join('\n')}\n`;
}
