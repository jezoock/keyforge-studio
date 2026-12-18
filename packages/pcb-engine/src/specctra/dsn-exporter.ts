import { fmtNum, quoteStr } from '../sexpr.js';
import type { PcbDesign, PcbPad } from '../types.js';

const UM_PER_MM = 1000;

function toDsnX(kicadXMm: number): number {
  return kicadXMm * UM_PER_MM;
}

function toDsnY(kicadYMm: number): number {
  // KiCad Specctra convention: mathematical Y-up (negate KiCad's Y-down mm) in micrometers.
  return -kicadYMm * UM_PER_MM;
}

function toDsnLen(mm: number): number {
  return mm * UM_PER_MM;
}

function dsnIdent(value: string): string {
  if (/^[A-Za-z0-9_]+$/.test(value)) {
    return value;
  }
  return quoteStr(value);
}

function padstackIdForPad(pad: PcbPad): string {
  const wUm = Math.round(toDsnLen(pad.width));
  const hUm = Math.round(toDsnLen(pad.height));
  const dUm = pad.drill !== undefined ? Math.round(toDsnLen(pad.drill)) : 0;
  const layerTag = pad.layers.includes('*.Cu') ? 'TH' : pad.layers.includes('B.Cu') ? 'B' : 'F';
  const shapeTag = pad.shape === 'circle' ? 'C' : pad.shape === 'oval' ? 'O' : 'R';
  const rotTag = pad.rotationDeg !== 0 ? `_a${Math.round(pad.rotationDeg)}` : '';
  return `${shapeTag}_${layerTag}_${wUm}x${hUm}_d${dUm}${rotTag}`;
}

function emitPadstackShape(pad: PcbPad, layer: string): string {
  if (pad.shape === 'circle') {
    const dia = fmtNum(toDsnLen(Math.max(pad.width, pad.height)), 2);
    return `(shape (circle ${layer} ${dia}))`;
  }
  if (pad.shape === 'oval') {
    if (pad.width >= pad.height) {
      const w = fmtNum(toDsnLen(pad.height), 2);
      const halfSpan = Math.max(0, (pad.width - pad.height) / 2);
      const hs = fmtNum(toDsnLen(halfSpan), 2);
      return `(shape (path ${layer} ${w} -${hs} 0 ${hs} 0))`;
    }
    const w = fmtNum(toDsnLen(pad.width), 2);
    const halfSpan = Math.max(0, (pad.height - pad.width) / 2);
    const hs = fmtNum(toDsnLen(halfSpan), 2);
    return `(shape (path ${layer} ${w} 0 -${hs} 0 ${hs}))`;
  }
  // rect / roundrect emitted as Specctra rectangle in micrometers.
  const hw = toDsnLen(pad.width / 2);
  const hh = toDsnLen(pad.height / 2);
  return `(shape (rect ${layer} ${fmtNum(-hw, 2)} ${fmtNum(-hh, 2)} ${fmtNum(hw, 2)} ${fmtNum(hh, 2)}))`;
}

function emitPadstack(id: string, pad: PcbPad, copperLayers: readonly string[]): string {
  const layers = pad.layers.includes('*.Cu')
    ? copperLayers
    : pad.layers.filter((l) => copperLayers.includes(l));
  const shapes = layers.map((layer) => `      ${emitPadstackShape(pad, layer)}`).join('\n');
  return [
    `    (padstack ${dsnIdent(id)}`,
    shapes || `      ${emitPadstackShape(pad, copperLayers[0] ?? 'F.Cu')}`,
    '      (attach off)',
    '    )',
  ].join('\n');
}

/**
 * Exports a `PcbDesign` to a Freerouting / `fastroute`-compatible Specctra `.dsn` file
 * using KiCad's standard `(resolution um 10)`, `(unit um)`, and Y-up coordinate transform
 * (`dsnY = -kicadY * 1000`).
 *
 * 100% deterministic and pure (browser + Node safe).
 */
export function exportSpecctraDsn(design: PcbDesign): string {
  const rules = design.config.routingRules;
  const copperLayers =
    design.config.layers === 4 ? ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] : ['F.Cu', 'B.Cu'];

  const viaDiaUm = Math.round(toDsnLen(rules.viaDiameterMm));
  const viaDrillUm = Math.round(toDsnLen(rules.viaDrillMm));
  const lastLayerIdx = copperLayers.length - 1;
  const defaultViaName = `Via[0-${lastLayerIdx}]_${viaDiaUm}:${viaDrillUm}_um`;

  const lines: string[] = [
    `(pcb ${quoteStr(`${design.projectSlug}.dsn`)}`,
    '  (parser',
    '    (space_in_quoted_tokens on)',
    '    (host_cad "KeyForge Studio")',
    '    (host_version "0.1.0")',
    '  )',
    '  (resolution um 10)',
    '  (unit um)',
    '  (structure',
  ];

  // Copper layers.
  copperLayers.forEach((layer, idx) => {
    lines.push(`    (layer ${layer}`);
    lines.push('      (type signal)');
    lines.push('      (property');
    lines.push(`        (index ${idx})`);
    lines.push('      )');
    lines.push('    )');
  });

  // Closed PCB Edge.Cuts boundary in Y-up micrometers.
  const boundaryPts = [...design.outline.polygon];
  const firstPt = boundaryPts[0];
  if (firstPt) {
    boundaryPts.push(firstPt);
  }
  const boundaryCoords = boundaryPts
    .map((p) => `${fmtNum(toDsnX(p.x), 2)} ${fmtNum(toDsnY(p.y), 2)}`)
    .join(' ');
  lines.push('    (boundary');
  lines.push(`      (path pcb 0 ${boundaryCoords})`);
  lines.push('    )');

  // Keepout zones.
  for (const kz of design.keepoutZones) {
    if (!kz.disallowTracks && !kz.disallowVias) continue;
    const pts = [...kz.polygon];
    const p0 = pts[0];
    if (p0) pts.push(p0);
    const coords = pts.map((p) => `${fmtNum(toDsnX(p.x), 2)} ${fmtNum(toDsnY(p.y), 2)}`).join(' ');
    const targetLayers = kz.layers.includes('*.Cu')
      ? copperLayers
      : kz.layers.filter((l) => copperLayers.includes(l));
    for (const layer of targetLayers) {
      if (kz.disallowTracks) {
        lines.push(`    (keepout ${quoteStr(kz.name)} (polygon ${layer} 0 ${coords}))`);
      }
      if (kz.disallowVias) {
        lines.push(
          `    (via_keepout ${quoteStr(`${kz.name}_via`)} (polygon ${layer} 0 ${coords}))`,
        );
      }
    }
  }

  // Default via, grid, and global design rules.
  lines.push(`    (via ${quoteStr(defaultViaName)})`);
  lines.push('    (rule');
  lines.push(`      (width ${fmtNum(toDsnLen(rules.signalWidthMm), 2)})`);
  lines.push(`      (clearance ${fmtNum(toDsnLen(rules.clearanceMm), 2)})`);
  lines.push(`      (clearance ${fmtNum(toDsnLen(rules.clearanceMm), 2)} (type default_smd))`);
  lines.push(
    `      (clearance ${fmtNum(toDsnLen(Math.max(0.2, rules.clearanceMm)), 2)} (type smd_smd))`,
  );
  lines.push('    )');
  lines.push('  )');

  // Placement section grouped by footprint name (Specctra image).
  const boardComponents = design.components
    .filter((c) => c.onBoard)
    .sort((a, b) => a.ref.localeCompare(b.ref));
  const compsByImage = new Map<string, typeof boardComponents>();
  for (const comp of boardComponents) {
    const list = compsByImage.get(comp.footprintName) ?? [];
    list.push(comp);
    compsByImage.set(comp.footprintName, list);
  }

  lines.push('  (placement');
  for (const [imageName, comps] of [...compsByImage.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    lines.push(`    (component ${dsnIdent(imageName)}`);
    for (const comp of comps) {
      const side = comp.side === 'B.Cu' ? 'back' : 'front';
      lines.push(
        `      (place ${dsnIdent(comp.ref)} ${fmtNum(toDsnX(comp.x), 2)} ${fmtNum(toDsnY(comp.y), 2)} ${side} ${fmtNum(comp.rotationDeg, 2)})`,
      );
    }
    lines.push('    )');
  }
  lines.push('  )');

  // Library section (images + padstacks).
  const padstacks = new Map<string, PcbPad>();
  lines.push('  (library');
  for (const [imageName, comps] of [...compsByImage.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const sample = comps[0];
    if (!sample) continue;
    lines.push(`    (image ${dsnIdent(imageName)}`);
    for (const pad of sample.pads) {
      if (pad.number === '' || pad.type === 'np_thru_hole') continue;
      const psId = padstackIdForPad(pad);
      if (!padstacks.has(psId)) {
        padstacks.set(psId, pad);
      }
      // Mirror local Y to match Specctra Y-up image coordinates.
      const lx = toDsnX(pad.localX);
      const ly = toDsnY(pad.localY);
      const rot = pad.rotationDeg - sample.rotationDeg;
      if (Math.abs(rot) > 1e-4) {
        lines.push(
          `      (pin ${dsnIdent(psId)} (rotate ${fmtNum(rot, 2)}) ${dsnIdent(pad.number)} ${fmtNum(lx, 2)} ${fmtNum(ly, 2)})`,
        );
      } else {
        lines.push(
          `      (pin ${dsnIdent(psId)} ${dsnIdent(pad.number)} ${fmtNum(lx, 2)} ${fmtNum(ly, 2)})`,
        );
      }
    }
    lines.push('    )');
  }

  // Emit default via padstack.
  lines.push(`    (padstack ${quoteStr(defaultViaName)}`);
  for (const layer of copperLayers) {
    lines.push(`      (shape (circle ${layer} ${fmtNum(viaDiaUm, 2)}))`);
  }
  lines.push('      (attach off)');
  lines.push('    )');

  // Emit all component padstacks deterministically.
  for (const [psId, pad] of [...padstacks.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(emitPadstack(psId, pad, copperLayers));
  }
  lines.push('  )');

  // Network section (nets + Default / Power classes).
  const defaultNetNames: string[] = [];
  const powerNetNames: string[] = [];
  lines.push('  (network');
  for (const net of design.nets) {
    if (net.isPower) {
      powerNetNames.push(net.name);
    } else {
      defaultNetNames.push(net.name);
    }
    const pinRefs = net.pins.map((p) => `${dsnIdent(p.ref)}-${dsnIdent(p.pad)}`).join(' ');
    lines.push(`    (net ${dsnIdent(net.name)}`);
    lines.push(`      (pins ${pinRefs})`);
    lines.push('    )');
  }

  // Default net class.
  const defaultNetsStr = defaultNetNames.map(dsnIdent).join(' ');
  lines.push(`    (class Default${defaultNetsStr ? ` ${defaultNetsStr}` : ''}`);
  lines.push(`      (circuit (use_via ${quoteStr(defaultViaName)}))`);
  lines.push('      (rule');
  lines.push(`        (width ${fmtNum(toDsnLen(rules.signalWidthMm), 2)})`);
  lines.push(`        (clearance ${fmtNum(toDsnLen(rules.clearanceMm), 2)})`);
  lines.push('      )');
  lines.push('    )');

  // Power net class.
  const powerNetsStr = powerNetNames.map(dsnIdent).join(' ');
  lines.push(`    (class Power${powerNetsStr ? ` ${powerNetsStr}` : ''}`);
  lines.push(`      (circuit (use_via ${quoteStr(defaultViaName)}))`);
  lines.push('      (rule');
  lines.push(`        (width ${fmtNum(toDsnLen(rules.powerWidthMm), 2)})`);
  lines.push(`        (clearance ${fmtNum(toDsnLen(Math.max(0.2, rules.clearanceMm)), 2)})`);
  lines.push('      )');
  lines.push('    )');
  lines.push('  )');

  // Wiring section (empty placeholder ready for Freerouting / fastroute).
  lines.push('  (wiring');
  lines.push('  )');
  lines.push(')', '');

  return lines.join('\n');
}
