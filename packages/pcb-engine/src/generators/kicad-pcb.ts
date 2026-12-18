import type { KeyboardProject } from '@keyforge/core-model';
import { flipLayerForSide, getFootprintDef, roundCoord } from '../library/index.js';
import { fmtNum, quoteStr, uuidFromSeed } from '../sexpr.js';
import type { PcbComponentMetadata, PcbCopperZone, PcbDesign, PcbKeepoutZone } from '../types.js';

function choosePcbPaper(maxX: number, maxY: number): 'A3' | 'A2' | 'A1' {
  if (maxX <= 400 && maxY <= 280) return 'A3';
  if (maxX <= 575 && maxY <= 400) return 'A2';
  return 'A1';
}

function emitLayers(layerCount: 2 | 4): string {
  const lines = ['\t(layers', '\t\t(0 "F.Cu" signal)'];
  if (layerCount === 4) {
    lines.push('\t\t(1 "In1.Cu" signal)');
    lines.push('\t\t(2 "In2.Cu" signal)');
  }
  lines.push(
    '\t\t(31 "B.Cu" signal)',
    '\t\t(32 "B.Adhes" user "B.Adhesive")',
    '\t\t(33 "F.Adhes" user "F.Adhesive")',
    '\t\t(34 "B.Paste" user)',
    '\t\t(35 "F.Paste" user)',
    '\t\t(36 "B.SilkS" user "B.Silkscreen")',
    '\t\t(37 "F.SilkS" user "F.Silkscreen")',
    '\t\t(38 "B.Mask" user)',
    '\t\t(39 "F.Mask" user)',
    '\t\t(40 "Dwgs.User" user "User.Drawings")',
    '\t\t(41 "Cmts.User" user "User.Comments")',
    '\t\t(42 "Eco1.User" user "User.Eco1")',
    '\t\t(43 "Eco2.User" user "User.Eco2")',
    '\t\t(44 "Edge.Cuts" user)',
    '\t\t(45 "Margin" user)',
    '\t\t(46 "B.CrtYd" user "B.Courtyard")',
    '\t\t(47 "F.CrtYd" user "F.Courtyard")',
    '\t\t(48 "B.Fab" user)',
    '\t\t(49 "F.Fab" user)',
    '\t)',
  );
  return lines.join('\n');
}

function emitStackup(design: PcbDesign): string {
  const thickness = design.config.thicknessMm;
  const cuThickness = design.config.copperWeightOz === 2 ? 0.07 : 0.035;
  const rawMask =
    design.config.solderMaskColor === 'matte-black' ? 'black' : design.config.solderMaskColor;
  const maskColor = `${rawMask.charAt(0).toUpperCase()}${rawMask.slice(1)}`;
  const finish =
    design.config.surfaceFinish === 'enig'
      ? 'ENIG'
      : design.config.surfaceFinish === 'lead-free-hasl'
        ? 'HAL lead-free'
        : 'HAL SnPb';

  const lines: string[] = [
    '\t\t(stackup',
    '\t\t\t(layer "F.SilkS" (type "Top Silk Screen"))',
    '\t\t\t(layer "F.Paste" (type "Top Solder Paste"))',
    `\t\t\t(layer "F.Mask" (type "Top Solder Mask") (thickness 0.01) (color ${quoteStr(maskColor)}))`,
    `\t\t\t(layer "F.Cu" (type "copper") (thickness ${fmtNum(cuThickness)}))`,
  ];

  if (design.config.layers === 4) {
    const coreThick = roundCoord(Math.max(0.2, thickness - 0.36 - cuThickness * 4), 3);
    lines.push(
      '\t\t\t(layer "dielectric 1" (type "prepreg") (thickness 0.18) (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02))',
      `\t\t\t(layer "In1.Cu" (type "copper") (thickness ${fmtNum(cuThickness)}))`,
      `\t\t\t(layer "dielectric 2" (type "core") (thickness ${fmtNum(coreThick)}) (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02))`,
      `\t\t\t(layer "In2.Cu" (type "copper") (thickness ${fmtNum(cuThickness)}))`,
      '\t\t\t(layer "dielectric 3" (type "prepreg") (thickness 0.18) (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02))',
    );
  } else {
    const coreThick = roundCoord(Math.max(0.4, thickness - cuThickness * 2), 3);
    lines.push(
      `\t\t\t(layer "dielectric 1" (type "core") (thickness ${fmtNum(coreThick)}) (material "FR4") (epsilon_r 4.5) (loss_tangent 0.02))`,
    );
  }

  lines.push(
    `\t\t\t(layer "B.Cu" (type "copper") (thickness ${fmtNum(cuThickness)}))`,
    `\t\t\t(layer "B.Mask" (type "Bottom Solder Mask") (thickness 0.01) (color ${quoteStr(maskColor)}))`,
    '\t\t\t(layer "B.Paste" (type "Bottom Solder Paste"))',
    '\t\t\t(layer "B.SilkS" (type "Bottom Silk Screen"))',
    `\t\t\t(copper_finish ${quoteStr(finish)})`,
    '\t\t\t(dielectric_constraints no)',
    '\t\t)',
  );
  return lines.join('\n');
}

function emitFootprint(comp: PcbComponentMetadata, projectSlug: string): string {
  const fp = getFootprintDef(comp.footprintName);
  const seedBase = `${projectSlug}:pcb:fp:${comp.ref}`;
  const isBack = comp.side === 'B.Cu';
  const mirrorAttr = isBack ? ' (justify mirror)' : '';
  const silkLayer = flipLayerForSide('F.SilkS', comp.side);
  const fabLayer = flipLayerForSide('F.Fab', comp.side);

  const atStr =
    comp.rotationDeg !== 0
      ? `(at ${fmtNum(comp.x)} ${fmtNum(comp.y)} ${fmtNum(comp.rotationDeg)})`
      : `(at ${fmtNum(comp.x)} ${fmtNum(comp.y)})`;

  const lines: string[] = [
    `\t(footprint ${quoteStr(comp.footprintName)}`,
    `\t\t(layer ${quoteStr(comp.side)})`,
    `\t\t(uuid ${quoteStr(uuidFromSeed(seedBase))})`,
    `\t\t${atStr}`,
    `\t\t(descr ${quoteStr(fp.description)})`,
  ];

  // Properties
  const refY = roundCoord(isBack ? -fp.courtyard.maxY - 1.2 : fp.courtyard.minY - 1.2);
  const valY = roundCoord(isBack ? -fp.courtyard.minY + 1.2 : fp.courtyard.maxY + 1.2);
  lines.push(
    `\t\t(property "Reference" ${quoteStr(comp.ref)} (at 0 ${fmtNum(refY)} ${fmtNum(comp.rotationDeg)}) (layer ${quoteStr(silkLayer)}) (uuid ${quoteStr(uuidFromSeed(`${seedBase}:ref`))}) (effects (font (size 1 1) (thickness 0.15))${mirrorAttr}))`,
  );
  lines.push(
    `\t\t(property "Value" ${quoteStr(comp.value)} (at 0 ${fmtNum(valY)} ${fmtNum(comp.rotationDeg)}) (layer ${quoteStr(fabLayer)}) (uuid ${quoteStr(uuidFromSeed(`${seedBase}:val`))}) (effects (font (size 1 1) (thickness 0.15))${mirrorAttr}))`,
  );
  lines.push(
    `\t\t(property "Footprint" ${quoteStr(comp.footprintName)} (at 0 0 ${fmtNum(comp.rotationDeg)}) (layer ${quoteStr(fabLayer)}) (hide yes) (uuid ${quoteStr(uuidFromSeed(`${seedBase}:fpname`))}) (effects (font (size 1 1) (thickness 0.15))${mirrorAttr}))`,
  );
  if (comp.lcsc) {
    lines.push(
      `\t\t(property "LCSC" ${quoteStr(comp.lcsc)} (at 0 0 ${fmtNum(comp.rotationDeg)}) (layer ${quoteStr(fabLayer)}) (hide yes) (uuid ${quoteStr(uuidFromSeed(`${seedBase}:lcsc`))}) (effects (font (size 1 1) (thickness 0.15))${mirrorAttr}))`,
    );
  }
  if (comp.mpn) {
    lines.push(
      `\t\t(property "MPN" ${quoteStr(comp.mpn)} (at 0 0 ${fmtNum(comp.rotationDeg)}) (layer ${quoteStr(fabLayer)}) (hide yes) (uuid ${quoteStr(uuidFromSeed(`${seedBase}:mpn`))}) (effects (font (size 1 1) (thickness 0.15))${mirrorAttr}))`,
    );
  }

  // Footprint graphic lines (silkscreen + courtyard) flipped cleanly when on B.Cu.
  fp.lines.forEach((ln, idx) => {
    const layer = flipLayerForSide(ln.layer, comp.side);
    const y1 = comp.side !== fp.defaultSide && isBack ? -ln.y1 : ln.y1;
    const y2 = comp.side !== fp.defaultSide && isBack ? -ln.y2 : ln.y2;
    lines.push(
      `\t\t(fp_line (start ${fmtNum(ln.x1)} ${fmtNum(y1)}) (end ${fmtNum(ln.x2)} ${fmtNum(y2)}) (stroke (width ${fmtNum(ln.width)}) (type solid)) (layer ${quoteStr(layer)}) (uuid ${quoteStr(uuidFromSeed(`${seedBase}:ln:${idx}`))}))`,
    );
  });

  // Pads (exact local coordinates + layers + net binding).
  comp.pads.forEach((pad, idx) => {
    const parts: string[] = [
      quoteStr(pad.number),
      pad.type,
      pad.shape,
      pad.rotationDeg !== 0
        ? `(at ${fmtNum(pad.localX)} ${fmtNum(pad.localY)} ${fmtNum(pad.rotationDeg)})`
        : `(at ${fmtNum(pad.localX)} ${fmtNum(pad.localY)})`,
      `(size ${fmtNum(pad.width)} ${fmtNum(pad.height)})`,
    ];
    if (pad.drill !== undefined) {
      parts.push(`(drill ${fmtNum(pad.drill)})`);
    }
    parts.push(`(layers ${pad.layers.map((l) => quoteStr(l)).join(' ')})`);
    if (pad.shape === 'roundrect' && pad.roundrectRratio !== undefined) {
      parts.push(`(roundrect_rratio ${fmtNum(pad.roundrectRratio)})`);
    }
    if (pad.number !== '' && pad.netId > 0) {
      parts.push(`(net ${pad.netId} ${quoteStr(pad.netName)})`);
    }
    parts.push(`(uuid ${quoteStr(uuidFromSeed(`${seedBase}:pad:${pad.number || 'm'}:${idx}`))})`);
    lines.push(`\t\t(pad ${parts.join(' ')})`);
  });

  lines.push('\t)');
  return lines.join('\n');
}

function emitKeepoutZone(kz: PcbKeepoutZone, projectSlug: string): string {
  const pts = kz.polygon.map((p) => `(xy ${fmtNum(p.x)} ${fmtNum(p.y)})`).join(' ');
  const layersStr = kz.layers.map((l) => quoteStr(l)).join(' ');
  return [
    '\t(zone',
    '\t\t(net 0)',
    '\t\t(net_name "")',
    `\t\t(layers ${layersStr})`,
    `\t\t(uuid ${quoteStr(uuidFromSeed(`${projectSlug}:pcb:kz:${kz.id}`))})`,
    `\t\t(name ${quoteStr(kz.name)})`,
    '\t\t(hatch edge 0.5)',
    '\t\t(connect_pads (clearance 0))',
    '\t\t(min_thickness 0.25)',
    `\t\t(keepout (tracks ${kz.disallowTracks ? 'not_allowed' : 'allowed'}) (vias ${kz.disallowVias ? 'not_allowed' : 'allowed'}) (pads ${kz.disallowPads ? 'not_allowed' : 'allowed'}) (copperpour ${kz.disallowCopperPour ? 'not_allowed' : 'allowed'}) (footprints ${kz.disallowFootprints ? 'not_allowed' : 'allowed'}))`,
    '\t\t(fill (thermal_gap 0.5) (thermal_bridge_width 0.5))',
    '\t\t(polygon',
    `\t\t\t(pts ${pts})`,
    '\t\t)',
    '\t)',
  ].join('\n');
}

function emitCopperZone(zone: PcbCopperZone, projectSlug: string): string {
  const pts = zone.polygon.map((p) => `(xy ${fmtNum(p.x)} ${fmtNum(p.y)})`).join(' ');
  return [
    '\t(zone',
    `\t\t(net ${zone.netId})`,
    `\t\t(net_name ${quoteStr(zone.netName)})`,
    `\t\t(layer ${quoteStr(zone.layer)})`,
    `\t\t(uuid ${quoteStr(uuidFromSeed(`${projectSlug}:pcb:zone:${zone.id}`))})`,
    `\t\t(name ${quoteStr(zone.name)})`,
    '\t\t(hatch edge 0.5)',
    `\t\t(connect_pads (clearance ${fmtNum(zone.clearanceMm)}))`,
    `\t\t(min_thickness ${fmtNum(zone.minThicknessMm)})`,
    '\t\t(filled_areas_thickness no)',
    '\t\t(fill (thermal_gap 0.35) (thermal_bridge_width 0.35))',
    '\t\t(polygon',
    `\t\t\t(pts ${pts})`,
    '\t\t)',
    '\t)',
  ].join('\n');
}

/**
 * Generates an authentic KiCad 8/9 `.kicad_pcb` (version `20240108`) board file with
 * stackup, net table, footprints, `Edge.Cuts`, keepout zones, and copper pour zones.
 */
export function generateKicadPcb(project: KeyboardProject, design: PcbDesign): string {
  const paper = choosePcbPaper(design.outline.bounds.maxX + 20, design.outline.bounds.maxY + 20);

  const lines: string[] = [
    '(kicad_pcb',
    '\t(version 20240108)',
    '\t(generator "keyforge-studio")',
    '\t(generator_version "0.1.0")',
    '\t(general',
    `\t\t(thickness ${fmtNum(design.config.thicknessMm)})`,
    '\t\t(legacy_teardrops no)',
    '\t)',
    `\t(paper ${quoteStr(paper)})`,
    '\t(title_block',
    `\t\t(title ${quoteStr(project.name)})`,
    `\t\t(comment 1 ${quoteStr(`Size: ${design.outline.widthMm}x${design.outline.heightMm} mm, ${design.config.layers}L ${design.config.copperWeightOz}oz`)})`,
    '\t)',
    emitLayers(design.config.layers),
    '\t(setup',
    emitStackup(design),
    '\t\t(pad_to_mask_clearance 0.05)',
    '\t\t(allow_soldermask_bridges_in_footprints no)',
    '\t\t(pcbplotparams',
    '\t\t\t(layerselection 0x00010fc_ffffffff)',
    '\t\t\t(plot_on_all_layers_selection 0x0000000_00000000)',
    '\t\t\t(disableapertmacros no)',
    '\t\t\t(usegerberextensions no)',
    '\t\t\t(usegerberattributes yes)',
    '\t\t\t(usegerberadvancedattributes yes)',
    '\t\t\t(creategerberjobfile yes)',
    '\t\t\t(svgprecision 4)',
    '\t\t\t(outputformat 1)',
    '\t\t\t(outputdirectory "")',
    '\t\t)',
    '\t)',
    '\t(net 0 "")',
  ];

  for (const net of design.nets) {
    lines.push(`\t(net ${net.id} ${quoteStr(net.name)})`);
  }

  for (const comp of design.components) {
    if (!comp.onBoard) continue;
    lines.push(emitFootprint(comp, project.slug));
  }

  design.outline.segments.forEach((seg, idx) => {
    const segUuid = uuidFromSeed(`${project.slug}:pcb:edge:${idx}`);
    if (seg.kind === 'line') {
      lines.push(
        `\t(gr_line (start ${fmtNum(seg.start.x)} ${fmtNum(seg.start.y)}) (end ${fmtNum(seg.end.x)} ${fmtNum(seg.end.y)}) (stroke (width 0.15) (type solid)) (layer "Edge.Cuts") (uuid ${quoteStr(segUuid)}))`,
      );
    } else {
      lines.push(
        `\t(gr_arc (start ${fmtNum(seg.start.x)} ${fmtNum(seg.start.y)}) (mid ${fmtNum(seg.mid.x)} ${fmtNum(seg.mid.y)}) (end ${fmtNum(seg.end.x)} ${fmtNum(seg.end.y)}) (stroke (width 0.15) (type solid)) (layer "Edge.Cuts") (uuid ${quoteStr(segUuid)}))`,
      );
    }
  });

  for (const kz of design.keepoutZones) {
    lines.push(emitKeepoutZone(kz, project.slug));
  }

  if (design.tracks && design.tracks.length > 0) {
    for (const seg of design.tracks) {
      const dx = seg.end.x - seg.start.x;
      const dy = seg.end.y - seg.start.y;
      if (dx * dx + dy * dy < 1e-8) continue;
      const segUuid = uuidFromSeed(`${project.slug}:pcb:seg:${seg.id}`);
      lines.push(
        `\t(segment (start ${fmtNum(seg.start.x)} ${fmtNum(seg.start.y)}) (end ${fmtNum(seg.end.x)} ${fmtNum(seg.end.y)}) (width ${fmtNum(seg.widthMm)}) (layer ${quoteStr(seg.layer)}) (net ${seg.netId}) (uuid ${quoteStr(segUuid)}))`,
      );
    }
  }

  if (design.vias && design.vias.length > 0) {
    for (const via of design.vias) {
      const viaUuid = uuidFromSeed(`${project.slug}:pcb:via:${via.id}`);
      lines.push(
        `\t(via (at ${fmtNum(via.x)} ${fmtNum(via.y)}) (size ${fmtNum(via.diameterMm)}) (drill ${fmtNum(via.drillMm)}) (layers ${quoteStr(via.layers[0])} ${quoteStr(via.layers[1])}) (net ${via.netId}) (uuid ${quoteStr(viaUuid)}))`,
      );
    }
  }

  for (const zone of design.copperZones) {
    lines.push(emitCopperZone(zone, project.slug));
  }

  lines.push(')', '');
  return lines.join('\n');
}
