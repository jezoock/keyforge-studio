import { roundCoord } from '../library/index.js';
import {
  findChildList,
  findChildLists,
  getListTag,
  isAtom,
  isList,
  parseSExpr,
  SExprParseError,
} from '../sexpr.js';
import type { PcbCopperLayer, PcbDesign, PcbTrack, PcbVia } from '../types.js';

export interface SpecctraImportResult {
  tracks: PcbTrack[];
  vias: PcbVia[];
  matchedNets: string[];
  unmatchedNets: string[];
  warnings: string[];
}

const VALID_COPPER_LAYERS = new Set<PcbCopperLayer>(['F.Cu', 'B.Cu', 'In1.Cu', 'In2.Cu']);

function computeUnitsPerMm(unit: string, multiplier: number): number {
  const mult = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  switch (unit.toLowerCase()) {
    case 'um':
      return 1000 * mult;
    case 'mm':
      return mult;
    case 'cm':
      return mult / 10;
    case 'mil':
      return mult / 0.0254;
    case 'inch':
    case 'in':
      return mult / 25.4;
    default:
      return 1000 * mult;
  }
}

function parseViaDimensionsFromPadstack(
  padstackName: string,
  fallbackDiameterMm: number,
  fallbackDrillMm: number,
): { diameterMm: number; drillMm: number } {
  // Matches KiCad/KeyForge Specctra via names like `Via[0-1]_600:300_um`.
  const match = /_(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)_([A-Za-z]+)$/.exec(padstackName);
  if (!match) {
    return { diameterMm: fallbackDiameterMm, drillMm: fallbackDrillMm };
  }
  const diaRaw = Number.parseFloat(match[1] ?? '');
  const drillRaw = Number.parseFloat(match[2] ?? '');
  const unit = (match[3] ?? 'um').toLowerCase();
  if (!Number.isFinite(diaRaw) || !Number.isFinite(drillRaw)) {
    return { diameterMm: fallbackDiameterMm, drillMm: fallbackDrillMm };
  }
  const div = computeUnitsPerMm(unit, 1);
  return {
    diameterMm: roundCoord(diaRaw / div, 4),
    drillMm: roundCoord(drillRaw / div, 4),
  };
}

/**
 * Parses a Specctra `.ses` routing session file (from Freerouting or `fastroute`) back into
 * KiCad mm `PcbTrack` and `PcbVia` arrays matched against `design.nets`.
 *
 * Uses the session's `(routes (resolution <unit> <mult>) ...)` header and reverses the
 * Specctra Y-up coordinate transform (`kicadY = -sesY / unitsPerMm`).
 */
export function importSpecctraSes(sesText: string, design: PcbDesign): SpecctraImportResult {
  const tracks: PcbTrack[] = [];
  const vias: PcbVia[] = [];
  const matchedNetSet = new Set<string>();
  const unmatchedNetSet = new Set<string>();
  const warnings: string[] = [];

  let roots: ReturnType<typeof parseSExpr>;
  try {
    roots = parseSExpr(sesText);
  } catch (err) {
    const msg = err instanceof SExprParseError ? err.message : String(err);
    return {
      tracks,
      vias,
      matchedNets: [],
      unmatchedNets: [],
      warnings: [`Failed to parse Specctra SES S-expression: ${msg}`],
    };
  }

  const root = roots[0];
  if (!isList(root) || getListTag(root) !== 'session') {
    warnings.push('Expected root (session ...) S-expression in .ses file.');
    return { tracks, vias, matchedNets: [], unmatchedNets: [], warnings };
  }

  const routesNode = findChildList(root, 'routes');
  if (!routesNode) {
    warnings.push('Specctra .ses file is missing (routes ...) section.');
    return { tracks, vias, matchedNets: [], unmatchedNets: [], warnings };
  }

  // Resolution scaling (defaults to `um 10` matching exportSpecctraDsn).
  let unit = 'um';
  let mult = 10;
  const resNode = findChildList(routesNode, 'resolution');
  if (resNode) {
    const unitAtom = resNode.items[1];
    const multAtom = resNode.items[2];
    if (isAtom(unitAtom)) unit = unitAtom.value;
    if (isAtom(multAtom)) {
      const parsedMult = Number.parseFloat(multAtom.value);
      if (Number.isFinite(parsedMult) && parsedMult > 0) {
        mult = parsedMult;
      }
    }
  }
  const scale = computeUnitsPerMm(unit, mult);
  const toKicadX = (rawX: number): number => roundCoord(rawX / scale, 4);
  const toKicadY = (rawY: number): number => roundCoord(-rawY / scale, 4);
  const toKicadLen = (rawLen: number): number => roundCoord(rawLen / scale, 4);

  const networkOut = findChildList(routesNode, 'network_out');
  if (!networkOut) {
    warnings.push('Specctra .ses file is missing (network_out ...) section.');
    return { tracks, vias, matchedNets: [], unmatchedNets: [], warnings };
  }

  const netByName = new Map(design.nets.map((n) => [n.name, n]));
  const rules = design.config.routingRules;
  const defaultViaLayers: [PcbCopperLayer, PcbCopperLayer] = ['F.Cu', 'B.Cu'];

  for (const netNode of findChildLists(networkOut, 'net')) {
    const nameAtom = netNode.items[1];
    if (!isAtom(nameAtom)) continue;
    const netName = nameAtom.value;
    const net = netByName.get(netName);
    if (!net) {
      unmatchedNetSet.add(netName);
      warnings.push(`SES net "${netName}" does not exist in design.nets.`);
      continue;
    }
    matchedNetSet.add(netName);

    // Import (wire (path <layer> <width> x1 y1 x2 y2 ...))
    for (const wireNode of findChildLists(netNode, 'wire')) {
      for (const pathNode of findChildLists(wireNode, 'path')) {
        const layerAtom = pathNode.items[1];
        const widthAtom = pathNode.items[2];
        if (!isAtom(layerAtom) || !isAtom(widthAtom)) continue;

        const layerStr = layerAtom.value as PcbCopperLayer;
        if (!VALID_COPPER_LAYERS.has(layerStr)) {
          warnings.push(
            `Skipping wire on unsupported layer "${layerAtom.value}" in net "${netName}".`,
          );
          continue;
        }
        const widthRaw = Number.parseFloat(widthAtom.value);
        if (!Number.isFinite(widthRaw) || widthRaw <= 0) {
          warnings.push(
            `Skipping wire with invalid width "${widthAtom.value}" in net "${netName}".`,
          );
          continue;
        }
        const widthMm = toKicadLen(widthRaw);

        const coords: number[] = [];
        for (let i = 3; i < pathNode.items.length; i++) {
          const item = pathNode.items[i];
          if (isAtom(item)) {
            const v = Number.parseFloat(item.value);
            if (Number.isFinite(v)) coords.push(v);
          }
        }
        if (coords.length < 4 || coords.length % 2 !== 0) {
          warnings.push(
            `Skipping malformed wire path in net "${netName}" (${coords.length} numbers).`,
          );
          continue;
        }

        for (let i = 0; i + 3 < coords.length; i += 2) {
          const x1 = toKicadX(coords[i] ?? 0);
          const y1 = toKicadY(coords[i + 1] ?? 0);
          const x2 = toKicadX(coords[i + 2] ?? 0);
          const y2 = toKicadY(coords[i + 3] ?? 0);
          const dx = x2 - x1;
          const dy = y2 - y1;
          if (dx * dx + dy * dy < 1e-8) continue;

          tracks.push({
            id: `ses-trk-${String(tracks.length + 1).padStart(5, '0')}`,
            netId: net.id,
            netName: net.name,
            layer: layerStr,
            widthMm,
            start: { x: x1, y: y1 },
            end: { x: x2, y: y2 },
          });
        }
      }
    }

    // Import (via <padstack> x y)
    for (const viaNode of findChildLists(netNode, 'via')) {
      const psAtom = viaNode.items[1];
      const xAtom = viaNode.items[2];
      const yAtom = viaNode.items[3];
      if (!isAtom(psAtom) || !isAtom(xAtom) || !isAtom(yAtom)) continue;
      const rx = Number.parseFloat(xAtom.value);
      const ry = Number.parseFloat(yAtom.value);
      if (!Number.isFinite(rx) || !Number.isFinite(ry)) {
        warnings.push(`Skipping via with invalid coordinates in net "${netName}".`);
        continue;
      }
      const dims = parseViaDimensionsFromPadstack(
        psAtom.value,
        rules.viaDiameterMm,
        rules.viaDrillMm,
      );
      vias.push({
        id: `ses-via-${String(vias.length + 1).padStart(5, '0')}`,
        netId: net.id,
        netName: net.name,
        x: toKicadX(rx),
        y: toKicadY(ry),
        diameterMm: dims.diameterMm,
        drillMm: dims.drillMm,
        layers: defaultViaLayers,
      });
    }
  }

  return {
    tracks,
    vias,
    matchedNets: [...matchedNetSet].sort(),
    unmatchedNets: [...unmatchedNetSet].sort(),
    warnings,
  };
}
