import { symbolPinToSheetPoint } from '../library/pin-utils.js';
import {
  findChildList,
  findChildLists,
  getChildAtomValue,
  getListTag,
  isAtom,
  isList,
  parseSExpr,
  type SExprList,
  SExprParseError,
} from '../sexpr.js';
import type { KiCadProjectFiles, KiCadValidationIssue, KiCadValidationReport } from '../types.js';

function coordKey(x: number, y: number): string {
  // Snap to 0.01 mm tolerance for endpoint matching across AST round-trips.
  return `${Math.round(x * 100)}:${Math.round(y * 100)}`;
}

function parseAt(node: SExprList): { x: number; y: number; rot: number } | null {
  const at = findChildList(node, 'at');
  if (!at) return null;
  const xAtom = at.items[1];
  const yAtom = at.items[2];
  if (!isAtom(xAtom) || !isAtom(yAtom)) return null;
  const x = Number.parseFloat(xAtom.value);
  const y = Number.parseFloat(yAtom.value);
  const rotAtom = at.items[3];
  const rot = isAtom(rotAtom) ? Number.parseFloat(rotAtom.value) : 0;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(rot)) {
    return null;
  }
  return { x, y, rot };
}

function getProperty(node: SExprList, propName: string): string | undefined {
  for (const prop of findChildLists(node, 'property')) {
    const key = prop.items[1];
    const val = prop.items[2];
    if (isAtom(key) && key.value === propName && isAtom(val)) {
      return val.value;
    }
  }
  return undefined;
}

function parsePointChild(parent: SExprList, tag: string): { x: number; y: number } | null {
  const child = findChildList(parent, tag);
  if (!child) return null;
  const xAtom = child.items[1];
  const yAtom = child.items[2];
  if (!isAtom(xAtom) || !isAtom(yAtom)) return null;
  const x = Number.parseFloat(xAtom.value);
  const y = Number.parseFloat(yAtom.value);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function checkEdgeCutsClosed(
  segments: Array<{ start: { x: number; y: number }; end: { x: number; y: number } }>,
): boolean {
  if (segments.length < 3) return false;
  const degree = new Map<string, number>();
  for (const seg of segments) {
    const sk = coordKey(seg.start.x, seg.start.y);
    const ek = coordKey(seg.end.x, seg.end.y);
    degree.set(sk, (degree.get(sk) ?? 0) + 1);
    degree.set(ek, (degree.get(ek) ?? 0) + 1);
  }
  for (const count of degree.values()) {
    if (count !== 2) {
      return false;
    }
  }
  return true;
}

interface ParsedLibPin {
  number: string;
  name: string;
  type: string;
  x: number;
  y: number;
  angle: number;
}

interface ParsedLibSymbol {
  libId: string;
  isPower: boolean;
  pins: ParsedLibPin[];
}

function parseLibSymbols(libSymbolsNode: SExprList): Map<string, ParsedLibSymbol> {
  const result = new Map<string, ParsedLibSymbol>();
  for (const symNode of findChildLists(libSymbolsNode, 'symbol')) {
    const idAtom = symNode.items[1];
    if (!isAtom(idAtom)) continue;
    const isPower = findChildList(symNode, 'power') !== undefined;
    const pins: ParsedLibPin[] = [];

    for (const subSym of findChildLists(symNode, 'symbol')) {
      for (const pinNode of findChildLists(subSym, 'pin')) {
        const typeAtom = pinNode.items[1];
        const at = parseAt(pinNode);
        const numNode = findChildList(pinNode, 'number');
        const nameNode = findChildList(pinNode, 'name');
        const numAtom = numNode?.items[1];
        const nameAtom = nameNode?.items[1];
        if (!isAtom(typeAtom) || !at || !isAtom(numAtom)) continue;
        pins.push({
          number: numAtom.value,
          name: isAtom(nameAtom) ? nameAtom.value : '',
          type: typeAtom.value,
          x: at.x,
          y: at.y,
          angle: at.rot,
        });
      }
    }

    result.set(idAtom.value, { libId: idAtom.value, isPower, pins });
  }
  return result;
}

/**
 * Parses and validates a generated KiCad 8/9 project bundle (`.kicad_pro`, `.kicad_sch`,
 * `.kicad_pcb`) for structural integrity, ERC cleanliness, closed board outline, net-table
 * accuracy, duplicate references, and cross-file schematic-to-PCB parity.
 */
export function validateKicadProjectFiles(files: KiCadProjectFiles): KiCadValidationReport {
  const errors: KiCadValidationIssue[] = [];
  const warnings: KiCadValidationIssue[] = [];

  const summary: KiCadValidationReport['summary'] = {
    schematicSymbols: 0,
    schematicPowerSymbols: 0,
    schematicFloatingPins: 0,
    pcbFootprints: 0,
    pcbNets: 0,
    pcbEdgeCutSegments: 0,
    pcbKeepoutZones: 0,
    pcbCopperZones: 0,
    pcbTracks: 0,
    pcbVias: 0,
  };

  // --- 1. Validate `.kicad_pro` JSON ---
  try {
    const pro = JSON.parse(files.projectJson) as Record<string, unknown>;
    if (typeof pro !== 'object' || pro === null) {
      errors.push({
        code: 'PRO_INVALID_ROOT',
        file: 'project',
        message: 'Project JSON root must be an object.',
      });
    } else {
      const board = pro.board as Record<string, unknown> | undefined;
      const designSettings = board?.design_settings as Record<string, unknown> | undefined;
      const rules = designSettings?.rules as Record<string, unknown> | undefined;
      const netSettings = pro.net_settings as Record<string, unknown> | undefined;
      const classes = netSettings?.classes as unknown[] | undefined;

      if (!rules || typeof rules.min_clearance !== 'number') {
        errors.push({
          code: 'PRO_MISSING_RULES',
          file: 'project',
          message: 'Missing board.design_settings.rules.min_clearance in .kicad_pro.',
        });
      }
      if (!Array.isArray(classes) || classes.length < 2) {
        errors.push({
          code: 'PRO_MISSING_NETCLASSES',
          file: 'project',
          message: 'Expected at least Default and Power net classes in .kicad_pro.',
        });
      }
    }
  } catch (err) {
    errors.push({
      code: 'PRO_PARSE_ERROR',
      file: 'project',
      message: `Invalid .kicad_pro JSON: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // --- 2. Validate `.kicad_sch` S-expression ---
  const schematicOnBoardRefs = new Map<string, { libId: string; footprint: string }>();
  const schematicAllRefs = new Set<string>();

  try {
    const schRoots = parseSExpr(files.schematic);
    const root = schRoots[0];
    if (schRoots.length !== 1 || !isList(root) || getListTag(root) !== 'kicad_sch') {
      errors.push({
        code: 'SCH_INVALID_ROOT',
        file: 'schematic',
        message: 'Expected single root (kicad_sch ...) S-expression.',
      });
    } else {
      const version = getChildAtomValue(root, 'version');
      if (version !== '20231120') {
        errors.push({
          code: 'SCH_BAD_VERSION',
          file: 'schematic',
          message: `Expected kicad_sch version 20231120, got "${version ?? 'missing'}".`,
        });
      }

      const libSymbolsNode = findChildList(root, 'lib_symbols');
      if (!libSymbolsNode) {
        errors.push({
          code: 'SCH_MISSING_LIB_SYMBOLS',
          file: 'schematic',
          message: 'Schematic is missing (lib_symbols ...).',
        });
      }
      const libMap = libSymbolsNode
        ? parseLibSymbols(libSymbolsNode)
        : new Map<string, ParsedLibSymbol>();

      // Collect all connection points (wire endpoints, labels, no_connects, power symbol pins).
      const connectedPoints = new Set<string>();
      const drivenPowerRails = new Set<string>();
      const usedPowerRails = new Set<string>();
      const pwrFlagPoints = new Set<string>();

      // Collect wire endpoints and build simple adjacency graph for PWR_FLAG propagation.
      const adjacency = new Map<string, Set<string>>();
      const addEdge = (a: string, b: string): void => {
        const sA = adjacency.get(a) ?? new Set<string>();
        sA.add(b);
        adjacency.set(a, sA);
        const sB = adjacency.get(b) ?? new Set<string>();
        sB.add(a);
        adjacency.set(b, sB);
      };

      for (const wire of findChildLists(root, 'wire')) {
        const ptsNode = findChildList(wire, 'pts');
        if (!ptsNode) continue;
        const xys = findChildLists(ptsNode, 'xy');
        const p1Atom = xys[0];
        const p2Atom = xys[1];
        if (!p1Atom || !p2Atom) continue;
        const x1 = Number.parseFloat(isAtom(p1Atom.items[1]) ? p1Atom.items[1].value : 'NaN');
        const y1 = Number.parseFloat(isAtom(p1Atom.items[2]) ? p1Atom.items[2].value : 'NaN');
        const x2 = Number.parseFloat(isAtom(p2Atom.items[1]) ? p2Atom.items[1].value : 'NaN');
        const y2 = Number.parseFloat(isAtom(p2Atom.items[2]) ? p2Atom.items[2].value : 'NaN');
        if (
          Number.isFinite(x1) &&
          Number.isFinite(y1) &&
          Number.isFinite(x2) &&
          Number.isFinite(y2)
        ) {
          const k1 = coordKey(x1, y1);
          const k2 = coordKey(x2, y2);
          connectedPoints.add(k1);
          connectedPoints.add(k2);
          addEdge(k1, k2);
        }
      }

      for (const lbl of findChildLists(root, 'label')) {
        const at = parseAt(lbl);
        if (at) {
          connectedPoints.add(coordKey(at.x, at.y));
        }
      }
      for (const nc of findChildLists(root, 'no_connect')) {
        const at = parseAt(nc);
        if (at) {
          connectedPoints.add(coordKey(at.x, at.y));
        }
      }

      // First pass over symbol instances to register power points and validate lib_id / references.
      const instances = findChildLists(root, 'symbol');
      const powerPinByPoint = new Map<string, string[]>();

      for (const symInst of instances) {
        const libId = getChildAtomValue(symInst, 'lib_id');
        if (!libId) {
          errors.push({
            code: 'SCH_SYMBOL_MISSING_LIB_ID',
            file: 'schematic',
            message: 'Symbol instance missing (lib_id ...).',
          });
          continue;
        }
        const libDef = libMap.get(libId);
        if (!libDef) {
          errors.push({
            code: 'SCH_UNDEFINED_LIB_ID',
            file: 'schematic',
            message: `Symbol instance references missing lib_id "${libId}".`,
          });
          continue;
        }

        const ref = getProperty(symInst, 'Reference');
        const value = getProperty(symInst, 'Value') ?? '';
        const footprint = getProperty(symInst, 'Footprint') ?? '';
        const onBoard = getChildAtomValue(symInst, 'on_board') !== 'no';
        const at = parseAt(symInst);

        if (!ref) {
          errors.push({
            code: 'SCH_MISSING_REF',
            file: 'schematic',
            message: `Symbol instance of "${libId}" is missing Reference property.`,
          });
          continue;
        }
        if (schematicAllRefs.has(ref)) {
          errors.push({
            code: 'SCH_DUPLICATE_REF',
            file: 'schematic',
            message: `Duplicate schematic reference "${ref}".`,
          });
        }
        schematicAllRefs.add(ref);

        if (libDef.isPower) {
          summary.schematicPowerSymbols += 1;
          if (at) {
            const k = coordKey(at.x, at.y);
            connectedPoints.add(k);
            if (libId === 'power:PWR_FLAG') {
              pwrFlagPoints.add(k);
            } else {
              usedPowerRails.add(value);
              const list = powerPinByPoint.get(k) ?? [];
              list.push(value);
              powerPinByPoint.set(k, list);
            }
          }
          continue;
        }

        summary.schematicSymbols += 1;
        if (onBoard) {
          schematicOnBoardRefs.set(ref, { libId, footprint });
        }

        if (!at) {
          errors.push({
            code: 'SCH_SYMBOL_MISSING_AT',
            file: 'schematic',
            message: `Symbol "${ref}" missing (at ...) placement.`,
          });
          continue;
        }

        for (const pin of libDef.pins) {
          const wp = symbolPinToSheetPoint(at.x, at.y, pin.x, pin.y, at.rot);
          const key = coordKey(wp.x, wp.y);
          if (!connectedPoints.has(key)) {
            summary.schematicFloatingPins += 1;
            errors.push({
              code: 'SCH_FLOATING_PIN',
              file: 'schematic',
              message: `Floating pin ${ref}.${pin.number} (${pin.name}) at (${wp.x}, ${wp.y}).`,
            });
          }
        }
      }

      // Propagate PWR_FLAG drivers across wire segments to verify every used power rail is driven.
      for (const startPt of pwrFlagPoints) {
        const visited = new Set<string>([startPt]);
        const queue = [startPt];
        while (queue.length > 0) {
          const cur = queue.shift();
          if (!cur) break;
          const rails = powerPinByPoint.get(cur);
          if (rails) {
            for (const rail of rails) {
              drivenPowerRails.add(rail);
            }
          }
          const neighbors = adjacency.get(cur);
          if (!neighbors) continue;
          for (const next of neighbors) {
            if (!visited.has(next)) {
              visited.add(next);
              queue.push(next);
            }
          }
        }
      }

      for (const rail of usedPowerRails) {
        if (!drivenPowerRails.has(rail)) {
          errors.push({
            code: 'SCH_POWER_UNDRIVEN',
            file: 'schematic',
            message: `Power rail "${rail}" has no connected PWR_FLAG driver.`,
          });
        }
      }
    }
  } catch (err) {
    const msg = err instanceof SExprParseError ? err.message : String(err);
    errors.push({
      code: 'SCH_PARSE_ERROR',
      file: 'schematic',
      message: `Failed to parse .kicad_sch: ${msg}`,
    });
  }

  // --- 3. Validate `.kicad_pcb` S-expression ---
  const pcbFootprintRefs = new Set<string>();
  const pcbFootprintsList: Array<{ ref: string; x: number; y: number; allowOverhang: boolean }> =
    [];

  try {
    const pcbRoots = parseSExpr(files.pcb);
    const root = pcbRoots[0];
    if (pcbRoots.length !== 1 || !isList(root) || getListTag(root) !== 'kicad_pcb') {
      errors.push({
        code: 'PCB_INVALID_ROOT',
        file: 'pcb',
        message: 'Expected single root (kicad_pcb ...) S-expression.',
      });
    } else {
      const version = getChildAtomValue(root, 'version');
      if (version !== '20240108') {
        errors.push({
          code: 'PCB_BAD_VERSION',
          file: 'pcb',
          message: `Expected kicad_pcb version 20240108, got "${version ?? 'missing'}".`,
        });
      }

      // Declared net table.
      const declaredNets = new Map<number, string>();
      for (const netNode of findChildLists(root, 'net')) {
        const idAtom = netNode.items[1];
        const nameAtom = netNode.items[2];
        if (!isAtom(idAtom) || !isAtom(nameAtom)) continue;
        const id = Number.parseInt(idAtom.value, 10);
        if (Number.isInteger(id)) {
          declaredNets.set(id, nameAtom.value);
        }
      }
      summary.pcbNets = declaredNets.size;

      // Edge.Cuts segments & closed loop verification.
      const edgeSegments: Array<{
        start: { x: number; y: number };
        end: { x: number; y: number };
      }> = [];
      let edgeMinX = Number.POSITIVE_INFINITY;
      let edgeMinY = Number.POSITIVE_INFINITY;
      let edgeMaxX = Number.NEGATIVE_INFINITY;
      let edgeMaxY = Number.NEGATIVE_INFINITY;

      const recordEdgePt = (p: { x: number; y: number }): void => {
        if (p.x < edgeMinX) edgeMinX = p.x;
        if (p.y < edgeMinY) edgeMinY = p.y;
        if (p.x > edgeMaxX) edgeMaxX = p.x;
        if (p.y > edgeMaxY) edgeMaxY = p.y;
      };

      for (const tag of ['gr_line', 'gr_arc'] as const) {
        for (const seg of findChildLists(root, tag)) {
          const layer = getChildAtomValue(seg, 'layer');
          if (layer !== 'Edge.Cuts') continue;
          const start = parsePointChild(seg, 'start');
          const end = parsePointChild(seg, 'end');
          if (!start || !end) continue;
          recordEdgePt(start);
          recordEdgePt(end);
          if (tag === 'gr_arc') {
            const mid = parsePointChild(seg, 'mid');
            if (mid) recordEdgePt(mid);
          }
          edgeSegments.push({ start, end });
        }
      }
      summary.pcbEdgeCutSegments = edgeSegments.length;

      if (!checkEdgeCutsClosed(edgeSegments)) {
        errors.push({
          code: 'PCB_OPEN_EDGE_CUTS',
          file: 'pcb',
          message: `Edge.Cuts outline is not a closed loop (${edgeSegments.length} segments).`,
        });
      }

      // Footprints & pad net table validation.
      const allowOverhangByRef = new Map<string, boolean>(
        files.design.components.map((c) => [c.ref, Boolean(c.allowEdgeOverhang)]),
      );

      for (const fp of findChildLists(root, 'footprint')) {
        summary.pcbFootprints += 1;
        const ref = getProperty(fp, 'Reference');
        const at = parseAt(fp);
        if (!ref) {
          errors.push({
            code: 'PCB_MISSING_REF',
            file: 'pcb',
            message: 'Footprint in .kicad_pcb is missing Reference property.',
          });
          continue;
        }
        if (pcbFootprintRefs.has(ref)) {
          errors.push({
            code: 'PCB_DUPLICATE_REF',
            file: 'pcb',
            message: `Duplicate PCB footprint reference "${ref}".`,
          });
        }
        pcbFootprintRefs.add(ref);
        if (at) {
          pcbFootprintsList.push({
            ref,
            x: at.x,
            y: at.y,
            allowOverhang: allowOverhangByRef.get(ref) ?? false,
          });
        }

        for (const pad of findChildLists(fp, 'pad')) {
          const netNode = findChildList(pad, 'net');
          if (!netNode) continue;
          const idAtom = netNode.items[1];
          const nameAtom = netNode.items[2];
          if (!isAtom(idAtom) || !isAtom(nameAtom)) continue;
          const netId = Number.parseInt(idAtom.value, 10);
          const declaredName = declaredNets.get(netId);
          if (declaredName === undefined) {
            errors.push({
              code: 'PCB_UNDECLARED_NET',
              file: 'pcb',
              message: `Pad on "${ref}" references undeclared net ID ${netId} ("${nameAtom.value}").`,
            });
          } else if (declaredName !== nameAtom.value) {
            errors.push({
              code: 'PCB_NET_NAME_MISMATCH',
              file: 'pcb',
              message: `Pad on "${ref}" declares net ${netId} as "${nameAtom.value}", table has "${declaredName}".`,
            });
          }
        }
      }

      // Routed tracks (segments) and vias validation.
      const validCopperLayers = new Set(['F.Cu', 'B.Cu', 'In1.Cu', 'In2.Cu']);
      for (const seg of findChildLists(root, 'segment')) {
        summary.pcbTracks += 1;
        const layer = getChildAtomValue(seg, 'layer');
        if (!layer || !validCopperLayers.has(layer)) {
          errors.push({
            code: 'PCB_INVALID_TRACK_LAYER',
            file: 'pcb',
            message: `Segment references invalid copper layer "${layer ?? 'missing'}".`,
          });
        }
        const netVal = getChildAtomValue(seg, 'net');
        const netId = netVal !== undefined ? Number.parseInt(netVal, 10) : Number.NaN;
        if (!Number.isInteger(netId) || !declaredNets.has(netId)) {
          errors.push({
            code: 'PCB_UNDECLARED_NET',
            file: 'pcb',
            message: `Segment references undeclared net ID "${netVal ?? 'missing'}".`,
          });
        }
      }

      for (const via of findChildLists(root, 'via')) {
        summary.pcbVias += 1;
        const layersNode = findChildList(via, 'layers');
        if (layersNode) {
          for (let i = 1; i < layersNode.items.length; i++) {
            const lNode = layersNode.items[i];
            if (isAtom(lNode) && !validCopperLayers.has(lNode.value)) {
              errors.push({
                code: 'PCB_INVALID_VIA_LAYER',
                file: 'pcb',
                message: `Via references invalid copper layer "${lNode.value}".`,
              });
            }
          }
        }
        const netVal = getChildAtomValue(via, 'net');
        const netId = netVal !== undefined ? Number.parseInt(netVal, 10) : Number.NaN;
        if (!Number.isInteger(netId) || !declaredNets.has(netId)) {
          errors.push({
            code: 'PCB_UNDECLARED_NET',
            file: 'pcb',
            message: `Via references undeclared net ID "${netVal ?? 'missing'}".`,
          });
        }
      }

      // Zones count (keepouts vs copper pours).
      for (const zone of findChildLists(root, 'zone')) {
        if (findChildList(zone, 'keepout')) {
          summary.pcbKeepoutZones += 1;
        } else {
          summary.pcbCopperZones += 1;
        }
      }

      // Footprint containment check inside Edge.Cuts envelope.
      if (edgeSegments.length >= 3) {
        const tol = 0.5;
        for (const fp of pcbFootprintsList) {
          if (fp.allowOverhang) continue;
          if (
            fp.x < edgeMinX - tol ||
            fp.x > edgeMaxX + tol ||
            fp.y < edgeMinY - tol ||
            fp.y > edgeMaxY + tol
          ) {
            errors.push({
              code: 'PCB_FOOTPRINT_OUTSIDE_BOARD',
              file: 'pcb',
              message: `Footprint "${fp.ref}" origin (${fp.x}, ${fp.y}) lies outside Edge.Cuts envelope.`,
            });
          }
        }
      }
    }
  } catch (err) {
    const msg = err instanceof SExprParseError ? err.message : String(err);
    errors.push({
      code: 'PCB_PARSE_ERROR',
      file: 'pcb',
      message: `Failed to parse .kicad_pcb: ${msg}`,
    });
  }

  // --- 4. Cross-check Schematic <-> PCB parity ---
  for (const [ref] of schematicOnBoardRefs) {
    if (!pcbFootprintRefs.has(ref)) {
      errors.push({
        code: 'PARITY_MISSING_PCB_FOOTPRINT',
        file: 'cross-check',
        message: `On-board schematic component "${ref}" has no matching footprint in .kicad_pcb.`,
      });
    }
  }

  if (summary.pcbCopperZones === 0) {
    warnings.push({
      code: 'PCB_NO_COPPER_ZONE',
      file: 'pcb',
      message: 'No copper pour zones found in .kicad_pcb.',
    });
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    summary,
  };
}
