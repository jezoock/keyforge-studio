import {
  computeLayoutGeometry,
  getSwitchPitchForSwitchType,
  type KeyboardProject,
  MODULE_FOOTPRINTS_MM,
  type ModuleFootprintMm,
  type PhysicalKey,
  type Point2D,
  rotatePointMm,
  solveHardwarePlan,
} from '@keyforge/core-model';
import {
  createCirclePolygon,
  createRoundedRectPolygon,
  ensureWinding,
  generatePlateStack,
  offsetPolygonOutward,
  polygonBounds,
  polygonsIntersect,
} from '@keyforge/plate-engine';
import {
  flipLayerForSide,
  getControllerPinNumber,
  getFootprintDef,
  getSymbolDef,
  pcbLocalToWorld,
  roundCoord,
  selectMountingHoleFootprint,
  selectStabilizerFootprint,
} from '../library/index.js';
import type {
  PcbBoundsMm,
  PcbComponentBlock,
  PcbComponentMetadata,
  PcbCopperZone,
  PcbDesign,
  PcbKeepoutZone,
  PcbLayerSide,
  PcbMountingHole,
  PcbNet,
  PcbOutline,
  PcbOutlineSegment,
  PcbPad,
  PcbRatsnestEdge,
  PcbStats,
  PcbWarning,
} from '../types.js';

const BOARD_ORIGIN_X = 100;
const BOARD_ORIGIN_Y = 100;
const POWER_NET_NAMES = new Set(['GND', '+5V', '+3V3', 'VBAT', 'VCHG']);

interface PlacedRect {
  ref: string;
  bounds: PcbBoundsMm;
}

function expandBounds(a: PcbBoundsMm, b: PcbBoundsMm): PcbBoundsMm {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function boundsOverlap(a: PcbBoundsMm, b: PcbBoundsMm, gapMm = 0): boolean {
  return !(
    a.maxX + gapMm <= b.minX ||
    a.minX - gapMm >= b.maxX ||
    a.maxY + gapMm <= b.minY ||
    a.minY - gapMm >= b.maxY
  );
}

function computeRotatedBounds(
  cx: number,
  cy: number,
  localBounds: PcbBoundsMm,
  rotationDeg: number,
): PcbBoundsMm {
  const corners: Array<[number, number]> = [
    [localBounds.minX, localBounds.minY],
    [localBounds.maxX, localBounds.minY],
    [localBounds.maxX, localBounds.maxY],
    [localBounds.minX, localBounds.maxY],
  ];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [lx, ly] of corners) {
    const pt = pcbLocalToWorld(cx, cy, lx, ly, rotationDeg);
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX: roundCoord(minX),
    minY: roundCoord(minY),
    maxX: roundCoord(maxX),
    maxY: roundCoord(maxY),
  };
}

function buildPolygonFromBounds(b: PcbBoundsMm): Point2D[] {
  return [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
  ];
}

function buildConvexHull(points: readonly Point2D[]): Point2D[] {
  if (points.length <= 3) {
    return [...points];
  }
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point2D, a: Point2D, b: Point2D): number =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (a && b && cross(a, b, p) <= 1e-6) {
        lower.pop();
      } else {
        break;
      }
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    if (!p) continue;
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (a && b && cross(a, b, p) <= 1e-6) {
        upper.pop();
      } else {
        break;
      }
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return ensureWinding([...lower, ...upper], true);
}

function createOutline(
  shape: PcbOutline['shape'],
  contentBounds: PcbBoundsMm,
  marginMm: number,
  cornerRadiusMm: number,
  hullPoints: readonly Point2D[],
): PcbOutline {
  const safeMargin = Math.max(1.5, marginMm);
  const minX = roundCoord(contentBounds.minX - safeMargin);
  const minY = roundCoord(contentBounds.minY - safeMargin);
  const maxX = roundCoord(contentBounds.maxX + safeMargin);
  const maxY = roundCoord(contentBounds.maxY + safeMargin);
  const widthMm = roundCoord(maxX - minX);
  const heightMm = roundCoord(maxY - minY);

  if (shape === 'tight-contour' && hullPoints.length >= 3) {
    const baseHull = buildConvexHull(hullPoints);
    const expanded = offsetPolygonOutward(baseHull, safeMargin);
    const simplified = expanded.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));
    const segments: PcbOutlineSegment[] = [];
    for (let i = 0; i < simplified.length; i++) {
      const a = simplified[i];
      const b = simplified[(i + 1) % simplified.length];
      if (a && b) {
        segments.push({ kind: 'line', start: a, end: b });
      }
    }
    const polyBox = polygonBounds(simplified);
    return {
      shape,
      polygon: simplified,
      segments,
      bounds: {
        minX: roundCoord(polyBox.minX),
        minY: roundCoord(polyBox.minY),
        maxX: roundCoord(polyBox.maxX),
        maxY: roundCoord(polyBox.maxY),
      },
      widthMm: roundCoord(polyBox.widthMm),
      heightMm: roundCoord(polyBox.heightMm),
    };
  }

  const maxR = Math.min(widthMm, heightMm) * 0.45;
  const r = shape === 'rounded' ? roundCoord(Math.max(0, Math.min(cornerRadiusMm, maxR))) : 0;

  if (r <= 0.05) {
    const p1 = { x: minX, y: minY };
    const p2 = { x: maxX, y: minY };
    const p3 = { x: maxX, y: maxY };
    const p4 = { x: minX, y: maxY };
    return {
      shape: shape === 'tight-contour' ? 'rectangular' : shape,
      polygon: [p1, p2, p3, p4],
      segments: [
        { kind: 'line', start: p1, end: p2 },
        { kind: 'line', start: p2, end: p3 },
        { kind: 'line', start: p3, end: p4 },
        { kind: 'line', start: p4, end: p1 },
      ],
      bounds: { minX, minY, maxX, maxY },
      widthMm,
      heightMm,
    };
  }

  // Exact KiCad 8/9 Edge.Cuts rounded rectangle using 4 straight lines + 4 quarter-circle arcs.
  const k = Math.SQRT1_2; // cos(45°) = sin(45°)
  const tlStart = { x: minX, y: roundCoord(minY + r) };
  const tlEnd = { x: roundCoord(minX + r), y: minY };
  const trStart = { x: roundCoord(maxX - r), y: minY };
  const trEnd = { x: maxX, y: roundCoord(minY + r) };
  const brStart = { x: maxX, y: roundCoord(maxY - r) };
  const brEnd = { x: roundCoord(maxX - r), y: maxY };
  const blStart = { x: roundCoord(minX + r), y: maxY };
  const blEnd = { x: minX, y: roundCoord(maxY - r) };

  const segments: PcbOutlineSegment[] = [
    { kind: 'line', start: tlEnd, end: trStart },
    {
      kind: 'arc',
      start: trStart,
      mid: { x: roundCoord(maxX - r + r * k), y: roundCoord(minY + r - r * k) },
      end: trEnd,
    },
    { kind: 'line', start: trEnd, end: brStart },
    {
      kind: 'arc',
      start: brStart,
      mid: { x: roundCoord(maxX - r + r * k), y: roundCoord(maxY - r + r * k) },
      end: brEnd,
    },
    { kind: 'line', start: brEnd, end: blStart },
    {
      kind: 'arc',
      start: blStart,
      mid: { x: roundCoord(minX + r - r * k), y: roundCoord(maxY - r + r * k) },
      end: blEnd,
    },
    { kind: 'line', start: blEnd, end: tlStart },
    {
      kind: 'arc',
      start: tlStart,
      mid: { x: roundCoord(minX + r - r * k), y: roundCoord(minY + r - r * k) },
      end: tlEnd,
    },
  ];

  const polygon = ensureWinding(
    createRoundedRectPolygon(minX, minY, widthMm, heightMm, r, 8),
    true,
  ).map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) }));

  return {
    shape: 'rounded',
    polygon,
    segments,
    bounds: { minX, minY, maxX, maxY },
    widthMm,
    heightMm,
  };
}

function getEffectivePadLocalY(
  localY: number,
  side: PcbLayerSide,
  footprintDefaultSide: PcbLayerSide,
): number {
  return side !== footprintDefaultSide && side === 'B.Cu' ? -localY : localY;
}

function instantiateComponent(params: {
  ref: string;
  value: string;
  libId: string;
  footprintName: string;
  side?: PcbLayerSide;
  x: number;
  y: number;
  rotationDeg?: number;
  lcsc?: string;
  mpn?: string;
  block: PcbComponentBlock;
  keyId?: string;
  pinNets: Record<string, string>;
  pcbOnly?: boolean;
  inBom?: boolean;
  onBoard?: boolean;
  allowEdgeOverhang?: boolean;
  getNetId: (netName: string) => number;
}): PcbComponentMetadata {
  const fp = getFootprintDef(params.footprintName);
  const sym = params.pcbOnly ? undefined : getSymbolDef(params.libId);
  const side = params.side ?? fp.defaultSide;
  const rotationDeg = roundCoord(params.rotationDeg ?? 0);
  const x = roundCoord(params.x);
  const y = roundCoord(params.y);

  const pads: PcbPad[] = fp.pads.map((pad) => {
    const localX = roundCoord(pad.x);
    const localY = roundCoord(getEffectivePadLocalY(pad.y, side, fp.defaultSide));
    const world = pcbLocalToWorld(x, y, localX, localY, rotationDeg);
    const netName = pad.number !== '' ? (params.pinNets[pad.number] ?? '') : '';
    const netId = netName !== '' ? params.getNetId(netName) : 0;
    const layers = pad.layers.map((l) => flipLayerForSide(l, side));
    return {
      number: pad.number,
      type: pad.type,
      shape: pad.shape,
      x: roundCoord(world.x),
      y: roundCoord(world.y),
      localX,
      localY,
      width: pad.width,
      height: pad.height,
      ...(pad.drill !== undefined ? { drill: pad.drill } : {}),
      ...(pad.roundrectRratio !== undefined ? { roundrectRratio: pad.roundrectRratio } : {}),
      rotationDeg: roundCoord((pad.rotationDeg ?? 0) + rotationDeg),
      layers,
      netId,
      netName,
    };
  });

  // Compute pinNets ensuring every symbol pin has an explicit entry ("" => no_connect).
  const fullPinNets: Record<string, string> = {};
  if (sym) {
    for (const pin of sym.pins) {
      fullPinNets[pin.number] = params.pinNets[pin.number] ?? '';
    }
  } else {
    Object.assign(fullPinNets, params.pinNets);
  }

  const localCrt: PcbBoundsMm =
    side !== fp.defaultSide && side === 'B.Cu'
      ? {
          minX: fp.courtyard.minX,
          minY: -fp.courtyard.maxY,
          maxX: fp.courtyard.maxX,
          maxY: -fp.courtyard.minY,
        }
      : fp.courtyard;

  const courtyard = computeRotatedBounds(x, y, localCrt, rotationDeg);
  const lcsc = params.lcsc ?? fp.lcsc ?? sym?.lcsc;
  const mpn = params.mpn ?? fp.mpn ?? sym?.mpn;

  return {
    ref: params.ref,
    value: params.value,
    libId: params.libId,
    footprintName: params.footprintName,
    side,
    x,
    y,
    rotationDeg,
    ...(lcsc ? { lcsc } : {}),
    ...(mpn ? { mpn } : {}),
    block: params.block,
    ...(params.keyId ? { keyId: params.keyId } : {}),
    pads,
    courtyard,
    inBom: params.inBom ?? (params.pcbOnly ? false : (sym?.inBom ?? true)),
    onBoard: params.onBoard ?? true,
    pinNets: fullPinNets,
    ...(params.pcbOnly ? { pcbOnly: true } : {}),
    ...(params.allowEdgeOverhang ? { allowEdgeOverhang: true } : {}),
  };
}

function computeRatsnest(
  nets: readonly PcbNet[],
  components: readonly PcbComponentMetadata[],
): PcbRatsnestEdge[] {
  const padLookup = new Map<string, { x: number; y: number }>();
  for (const comp of components) {
    for (const pad of comp.pads) {
      if (pad.number !== '') {
        padLookup.set(`${comp.ref}:${pad.number}`, { x: pad.x, y: pad.y });
      }
    }
  }

  const edges: PcbRatsnestEdge[] = [];
  for (const net of nets) {
    if (net.pins.length < 2) continue;
    const pts: Array<{ ref: string; pad: string; x: number; y: number }> = [];
    for (const p of net.pins) {
      const loc = padLookup.get(`${p.ref}:${p.pad}`);
      if (loc) {
        pts.push({ ref: p.ref, pad: p.pad, x: loc.x, y: loc.y });
      }
    }
    if (pts.length < 2) continue;

    // Prim's MST for minimal deterministic ratsnest length.
    const inTree = new Set<number>([0]);
    while (inTree.size < pts.length) {
      let bestFrom = -1;
      let bestTo = -1;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (const i of inTree) {
        const pi = pts[i];
        if (!pi) continue;
        for (let j = 0; j < pts.length; j++) {
          if (inTree.has(j)) continue;
          const pj = pts[j];
          if (!pj) continue;
          const dx = pj.x - pi.x;
          const dy = pj.y - pi.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestFrom = i;
            bestTo = j;
          }
        }
      }
      if (bestFrom < 0 || bestTo < 0) break;
      const a = pts[bestFrom];
      const b = pts[bestTo];
      if (!a || !b) break;
      inTree.add(bestTo);
      edges.push({
        netId: net.id,
        netName: net.name,
        fromRef: a.ref,
        fromPad: a.pad,
        fromX: a.x,
        fromY: a.y,
        toRef: b.ref,
        toPad: b.pad,
        toX: b.x,
        toY: b.y,
        lengthMm: roundCoord(Math.sqrt(bestDistSq), 3),
      });
    }
  }
  return edges;
}

/**
 * Generates the complete, collision-free intermediate PCB design (`PcbDesign`) from a project.
 * 100% deterministic and pure (zero Node built-ins, zero randomness).
 */
export function buildPcbDesign(project: KeyboardProject): PcbDesign {
  const warnings: PcbWarning[] = [];
  const plan = solveHardwarePlan(project.layout, project.hardware);
  const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
  const layoutGeometry = computeLayoutGeometry(project.layout, pitch);
  const plateStack = generatePlateStack(project);

  if (plan.pins.overflow > 0) {
    warnings.push({
      code: 'gpio-overflow',
      severity: 'warning',
      message: `${plan.controller.shortName} has ${plan.pins.overflow} unassigned GPIO overflow pin(s). Some signals are labeled virtually.`,
    });
  }

  // Deterministic net table builder (net 0 reserved for unconnected).
  const netIdMap = new Map<string, number>();
  const getNetId = (netName: string): number => {
    const trimmed = netName.trim();
    if (trimmed === '') return 0;
    const existing = netIdMap.get(trimmed);
    if (existing !== undefined) return existing;
    const id = netIdMap.size + 1;
    netIdMap.set(trimmed, id);
    return id;
  };
  // Always register GND early so GND receives a low deterministic net ID.
  getNetId('GND');

  // Compute KLE layout origin -> KiCad world offset placing top-left around (100, 100) mm.
  const rawBounds =
    project.layout.keys.length > 0
      ? layoutGeometry.boundingBoxMm
      : { minX: 0, minY: 0, maxX: 50, maxY: 30, widthMm: 50, heightMm: 30 };

  const originOffsetMm: Point2D = {
    x: roundCoord(BOARD_ORIGIN_X - rawBounds.minX + project.pcb.edgeMarginMm),
    y: roundCoord(BOARD_ORIGIN_Y - rawBounds.minY + project.pcb.edgeMarginMm),
  };

  const toWorld = (pt: Point2D): Point2D => ({
    x: roundCoord(pt.x + originOffsetMm.x),
    y: roundCoord(pt.y + originOffsetMm.y),
  });

  const keyById = new Map<string, PhysicalKey>(project.layout.keys.map((k) => [k.id, k]));
  const keyGeomById = new Map(layoutGeometry.keys.map((g) => [g.id, g]));

  const components: PcbComponentMetadata[] = [];
  const fixedObstacles: PlacedRect[] = [];
  const keepoutZones: PcbKeepoutZone[] = [];
  const hullPoints: Point2D[] = [];

  const switchFootprint = (() => {
    switch (project.hardware.switchType) {
      case 'mx-solder':
        return 'KeyForge:SW_MX_Solder';
      case 'mx-hotswap':
        return 'KeyForge:SW_MX_Hotswap';
      case 'choc-v1-solder':
        return 'KeyForge:SW_Choc_v1_Solder';
      case 'choc-v1-hotswap':
        return 'KeyForge:SW_Choc_v1_Hotswap';
    }
  })();

  const diodeFootprint =
    project.hardware.diodePackage === 'do-35' ? 'KeyForge:D_DO-35_P7.62mm' : 'KeyForge:D_SOD-123';
  const diodeLcsc = project.hardware.diodePackage === 'do-35' ? 'C25794' : 'C81598';
  const diodeMpn = project.hardware.diodePackage === 'do-35' ? '1N4148' : '1N4148W';

  const recordComponent = (comp: PcbComponentMetadata, asObstacle = true): void => {
    components.push(comp);
    if (asObstacle) {
      fixedObstacles.push({ ref: comp.ref, bounds: comp.courtyard });
    }
    hullPoints.push(
      { x: comp.courtyard.minX, y: comp.courtyard.minY },
      { x: comp.courtyard.maxX, y: comp.courtyard.minY },
      { x: comp.courtyard.maxX, y: comp.courtyard.maxY },
      { x: comp.courtyard.minX, y: comp.courtyard.maxY },
    );
  };

  // --- 1. Switches, Stabilizers, Matrix Diodes, Per-Key RGB ---
  const isDuplex = project.hardware.matrix.topology === 'duplex';
  const isRow2Col = project.hardware.matrixDirection === 'row2col';

  const computeMatrixNets = (
    row: number,
    col: number,
    duplexHalf: 0 | 1 | undefined,
    swIdx: number,
  ): { sw1: string; diodeNode: string; diodeCathode: string } => {
    const rowNet = `ROW_${row}`;
    const colNet = `COL_${col}`;
    const midNet = `SW_D_${swIdx}`;
    if (isDuplex) {
      if (duplexHalf === 1) {
        return { sw1: rowNet, diodeNode: midNet, diodeCathode: colNet };
      }
      return { sw1: colNet, diodeNode: midNet, diodeCathode: rowNet };
    }
    if (isRow2Col) {
      return { sw1: rowNet, diodeNode: midNet, diodeCathode: colNet };
    }
    return { sw1: colNet, diodeNode: midNet, diodeCathode: rowNet };
  };

  let switchCounter = 0;
  let diodeCounter = 0;
  let stabCounter = 0;
  let rgbCounter = 0;
  let prevRgbOutNet: string | null = null;
  let rgbLedGroupCount = 0;

  const matrixEntryByKeyId = new Map(plan.matrix.entries.map((e) => [e.keyId, e]));

  for (const key of project.layout.keys) {
    if (key.decal || key.role !== 'switch') continue;
    const geom = keyGeomById.get(key.id);
    if (!geom) continue;
    const entry = matrixEntryByKeyId.get(key.id);
    switchCounter += 1;
    diodeCounter += 1;

    const worldCenter = toWorld(geom.centerMm);
    const pcbRot = roundCoord(-key.rotationAngle);
    const nets = computeMatrixNets(
      entry?.row ?? 0,
      entry?.col ?? 0,
      entry?.duplexHalf,
      switchCounter,
    );

    const swRef = `SW${switchCounter}`;
    recordComponent(
      instantiateComponent({
        ref: swRef,
        value: key.labels.find((l) => l.trim().length > 0)?.replace(/\n/g, ' ') || swRef,
        libId: 'KeyForge:SW_Push',
        footprintName: switchFootprint,
        side: 'F.Cu',
        x: worldCenter.x,
        y: worldCenter.y,
        rotationDeg: pcbRot,
        block: 'matrix',
        keyId: key.id,
        pinNets: { '1': nets.sw1, '2': nets.diodeNode },
        getNetId,
      }),
    );

    // Diode offset in key-local frame (shifted south to +7.8 mm when per-key RGB occupies +4.85 mm).
    const diodeYOffset = project.hardware.peripherals.rgbPerKey ? 7.8 : 5.4;
    const diodePos = rotatePointMm(
      { x: geom.centerMm.x, y: geom.centerMm.y + diodeYOffset },
      geom.centerMm,
      key.rotationAngle,
    );
    const diodeWorld = toWorld(diodePos);
    recordComponent(
      instantiateComponent({
        ref: `D${diodeCounter}`,
        value: diodeMpn,
        libId: 'KeyForge:D_Small',
        footprintName: diodeFootprint,
        side: project.hardware.diodePackage === 'do-35' ? 'F.Cu' : 'B.Cu',
        x: diodeWorld.x,
        y: diodeWorld.y,
        rotationDeg: pcbRot,
        lcsc: diodeLcsc,
        mpn: diodeMpn,
        block: 'matrix',
        keyId: key.id,
        pinNets: { '1': nets.diodeCathode, '2': nets.diodeNode },
        getNetId,
      }),
    );

    // Cherry PCB-mount stabilizers (mechanical-only PCB footprints).
    if (project.hardware.stabilizerType === 'cherry-pcb' && geom.resolvedStabilizer) {
      stabCounter += 1;
      const stabFp = selectStabilizerFootprint(geom.resolvedStabilizer.size);
      const stabRot = roundCoord(
        pcbRot + (geom.resolvedStabilizer.orientation === 'vertical' ? 90 : 0),
      );
      recordComponent(
        instantiateComponent({
          ref: `STAB${stabCounter}`,
          value: `Stab_${geom.resolvedStabilizer.size}u`,
          libId: 'KeyForge:MountingHole',
          footprintName: stabFp,
          side: 'F.Cu',
          x: worldCenter.x,
          y: worldCenter.y,
          rotationDeg: stabRot,
          block: 'mechanical',
          keyId: key.id,
          pinNets: {},
          pcbOnly: true,
          inBom: false,
          onBoard: true,
          getNetId,
        }),
        false, // stabilizer holes straddle the key's own footprint cleanly
      );
    }

    // Per-key SK6812 MINI-E RGB LED offset (0, -5.0 mm) on B.Cu.
    if (project.hardware.peripherals.rgbPerKey) {
      rgbCounter += 1;
      rgbLedGroupCount += 1;
      const dinNet = prevRgbOutNet ?? 'RGB_DATA';
      const totalExpectedLeds = plan.matrix.switchCount + project.hardware.peripherals.rgbUnderglow;
      const isLast = rgbCounter === totalExpectedLeds;
      const doutNet = isLast ? '' : `RGB_${rgbCounter}_OUT`;
      prevRgbOutNet = doutNet || null;

      // South-facing SK6812 MINI-E offset (0, +4.85 mm) on B.Cu keeps full clearance from
      // Kailh MX hotswap north NPTH pin holes (-2.54 / -5.08 mm) and the center Ø4 mm hole.
      const ledPos = rotatePointMm(
        { x: geom.centerMm.x, y: geom.centerMm.y + 4.85 },
        geom.centerMm,
        key.rotationAngle,
      );
      const ledWorld = toWorld(ledPos);
      recordComponent(
        instantiateComponent({
          ref: `LED${rgbCounter}`,
          value: 'SK6812MINI-E',
          libId: 'KeyForge:LED_SK6812_MINI_E',
          footprintName: 'KeyForge:LED_SK6812_MINI_E',
          side: 'B.Cu',
          x: ledWorld.x,
          y: ledWorld.y,
          rotationDeg: pcbRot,
          block: 'rgb',
          keyId: key.id,
          pinNets: { '1': '+5V', '2': doutNet, '3': 'GND', '4': dinNet },
          getNetId,
        }),
      );
    }
  }

  // --- 2. Resolve Peripheral Zones & Keepout Zones ---
  let trackpadCenterWorld: Point2D | null = null;
  let trackpadBoundsWorld: PcbBoundsMm | null = null;
  let trackballCenterWorld: Point2D | null = null;
  let trackballBoundsWorld: PcbBoundsMm | null = null;
  let displayZoneWorld: Point2D | null = null;

  const { peripherals } = project.hardware;

  // Compute aggregate switch bounds before fallback positioning of unlinked peripherals.
  const firstObstacle = fixedObstacles[0];
  let switchContentBounds: PcbBoundsMm = firstObstacle
    ? fixedObstacles.reduce((acc, r) => expandBounds(acc, r.bounds), firstObstacle.bounds)
    : {
        minX: BOARD_ORIGIN_X,
        minY: BOARD_ORIGIN_Y,
        maxX: BOARD_ORIGIN_X + 60,
        maxY: BOARD_ORIGIN_Y + 40,
      };

  if (peripherals.display) {
    const key = peripherals.display.keyId ? keyById.get(peripherals.display.keyId) : undefined;
    const geom = key ? keyGeomById.get(key.id) : undefined;
    if (geom) {
      displayZoneWorld = toWorld(geom.centerMm);
    } else if (peripherals.display.xMm !== undefined && peripherals.display.yMm !== undefined) {
      displayZoneWorld = toWorld({ x: peripherals.display.xMm, y: peripherals.display.yMm });
    }
  }

  const keepoutLayers =
    project.pcb.layers === 4 ? ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] : ['F.Cu', 'B.Cu'];

  if (peripherals.trackpad) {
    const key = peripherals.trackpad.keyId ? keyById.get(peripherals.trackpad.keyId) : undefined;
    const geom = key ? keyGeomById.get(key.id) : undefined;
    const fpSpec: ModuleFootprintMm = MODULE_FOOTPRINTS_MM[peripherals.trackpad.model];
    const center = geom
      ? toWorld(geom.centerMm)
      : peripherals.trackpad.xMm !== undefined && peripherals.trackpad.yMm !== undefined
        ? toWorld({ x: peripherals.trackpad.xMm, y: peripherals.trackpad.yMm })
        : {
            x: roundCoord((switchContentBounds.minX + switchContentBounds.maxX) / 2),
            y: roundCoord(switchContentBounds.maxY + fpSpec.heightMm / 2 + 4),
          };
    trackpadCenterWorld = center;
    const poly =
      fpSpec.shape === 'circle'
        ? createCirclePolygon(center.x, center.y, (fpSpec.diameterMm ?? fpSpec.widthMm) / 2, 24)
        : [
            { x: center.x - fpSpec.widthMm / 2, y: center.y - fpSpec.heightMm / 2 },
            { x: center.x + fpSpec.widthMm / 2, y: center.y - fpSpec.heightMm / 2 },
            { x: center.x + fpSpec.widthMm / 2, y: center.y + fpSpec.heightMm / 2 },
            { x: center.x - fpSpec.widthMm / 2, y: center.y + fpSpec.heightMm / 2 },
          ];
    const b = polygonBounds(poly);
    trackpadBoundsWorld = {
      minX: roundCoord(b.minX),
      minY: roundCoord(b.minY),
      maxX: roundCoord(b.maxX),
      maxY: roundCoord(b.maxY),
    };
    keepoutZones.push({
      id: 'keepout-trackpad',
      name: `Keepout_Trackpad_${peripherals.trackpad.model}`,
      reason: 'trackpad',
      layers: [...keepoutLayers],
      polygon: poly.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) })),
      disallowTracks: true,
      disallowVias: true,
      disallowPads: true,
      disallowCopperPour: true,
      disallowFootprints: true,
    });
    fixedObstacles.push({ ref: 'KEEPOUT_TP', bounds: trackpadBoundsWorld });
    hullPoints.push(
      { x: trackpadBoundsWorld.minX, y: trackpadBoundsWorld.minY },
      { x: trackpadBoundsWorld.maxX, y: trackpadBoundsWorld.minY },
      { x: trackpadBoundsWorld.maxX, y: trackpadBoundsWorld.maxY },
      { x: trackpadBoundsWorld.minX, y: trackpadBoundsWorld.maxY },
    );
    switchContentBounds = expandBounds(switchContentBounds, trackpadBoundsWorld);
  }

  if (peripherals.trackball) {
    const key = peripherals.trackball.keyId ? keyById.get(peripherals.trackball.keyId) : undefined;
    const geom = key ? keyGeomById.get(key.id) : undefined;
    const fpSpec: ModuleFootprintMm = MODULE_FOOTPRINTS_MM[peripherals.trackball.model];
    const center = geom
      ? toWorld(geom.centerMm)
      : peripherals.trackball.xMm !== undefined && peripherals.trackball.yMm !== undefined
        ? toWorld({ x: peripherals.trackball.xMm, y: peripherals.trackball.yMm })
        : {
            x: roundCoord(switchContentBounds.maxX + fpSpec.widthMm / 2 + 4),
            y: roundCoord((switchContentBounds.minY + switchContentBounds.maxY) / 2),
          };
    trackballCenterWorld = center;
    const poly =
      fpSpec.shape === 'circle'
        ? createCirclePolygon(center.x, center.y, (fpSpec.diameterMm ?? fpSpec.widthMm) / 2, 24)
        : [
            { x: center.x - fpSpec.widthMm / 2, y: center.y - fpSpec.heightMm / 2 },
            { x: center.x + fpSpec.widthMm / 2, y: center.y - fpSpec.heightMm / 2 },
            { x: center.x + fpSpec.widthMm / 2, y: center.y + fpSpec.heightMm / 2 },
            { x: center.x - fpSpec.widthMm / 2, y: center.y + fpSpec.heightMm / 2 },
          ];
    const b = polygonBounds(poly);
    trackballBoundsWorld = {
      minX: roundCoord(b.minX),
      minY: roundCoord(b.minY),
      maxX: roundCoord(b.maxX),
      maxY: roundCoord(b.maxY),
    };
    keepoutZones.push({
      id: 'keepout-trackball',
      name: `Keepout_Trackball_${peripherals.trackball.model}`,
      reason: 'trackball',
      layers: [...keepoutLayers],
      polygon: poly.map((p) => ({ x: roundCoord(p.x), y: roundCoord(p.y) })),
      disallowTracks: true,
      disallowVias: true,
      disallowPads: true,
      disallowCopperPour: true,
      disallowFootprints: true,
    });
    fixedObstacles.push({ ref: 'KEEPOUT_TB', bounds: trackballBoundsWorld });
    hullPoints.push(
      { x: trackballBoundsWorld.minX, y: trackballBoundsWorld.minY },
      { x: trackballBoundsWorld.maxX, y: trackballBoundsWorld.minY },
      { x: trackballBoundsWorld.maxX, y: trackballBoundsWorld.maxY },
      { x: trackballBoundsWorld.minX, y: trackballBoundsWorld.maxY },
    );
    switchContentBounds = expandBounds(switchContentBounds, trackballBoundsWorld);
  }

  // --- 3. EC11 Rotary Encoders ---
  peripherals.encoders.forEach((encoder, idx) => {
    const n = idx + 1;
    const key = encoder.keyId ? keyById.get(encoder.keyId) : undefined;
    const geom = key ? keyGeomById.get(key.id) : undefined;
    const center = geom
      ? toWorld(geom.centerMm)
      : encoder.xMm !== undefined && encoder.yMm !== undefined
        ? toWorld({ x: encoder.xMm, y: encoder.yMm })
        : {
            x: roundCoord(switchContentBounds.maxX + 12 + idx * 18),
            y: roundCoord(switchContentBounds.minY + 10),
          };
    const pcbRot = key ? roundCoord(-key.rotationAngle) : 0;

    let pushS1 = '';
    let pushS2 = '';
    if (encoder.pushSwitch) {
      diodeCounter += 1;
      const entry = matrixEntryByKeyId.get(`enc-push:${encoder.id}`);
      const mNets = computeMatrixNets(
        entry?.row ?? 0,
        entry?.col ?? 0,
        entry?.duplexHalf,
        switchCounter + n,
      );
      pushS1 = mNets.sw1;
      pushS2 = mNets.diodeNode;

      const encDiodeWorld = {
        x: roundCoord(center.x),
        y: roundCoord(center.y + 10.6),
      };
      recordComponent(
        instantiateComponent({
          ref: `D${diodeCounter}`,
          value: diodeMpn,
          libId: 'KeyForge:D_Small',
          footprintName: diodeFootprint,
          side: project.hardware.diodePackage === 'do-35' ? 'F.Cu' : 'B.Cu',
          x: encDiodeWorld.x,
          y: encDiodeWorld.y,
          rotationDeg: pcbRot,
          lcsc: diodeLcsc,
          mpn: diodeMpn,
          block: 'peripherals',
          ...(key ? { keyId: key.id } : {}),
          pinNets: { '1': mNets.diodeCathode, '2': mNets.diodeNode },
          getNetId,
        }),
      );
    }

    const encComp = instantiateComponent({
      ref: `ENC${n}`,
      value: 'EC11',
      libId: 'KeyForge:RotaryEncoder_EC11',
      footprintName: 'KeyForge:RotaryEncoder_EC11',
      side: 'F.Cu',
      x: center.x,
      y: center.y,
      rotationDeg: pcbRot,
      block: 'peripherals',
      ...(key ? { keyId: key.id } : {}),
      pinNets: {
        A: `ENC${n}_A`,
        C: 'GND',
        B: `ENC${n}_B`,
        S1: pushS1,
        S2: pushS2,
      },
      getNetId,
    });
    recordComponent(encComp);
    switchContentBounds = expandBounds(switchContentBounds, encComp.courtyard);
  });

  // --- 4. Collision-Aware Auxiliary Component Placement Pool ---
  const placedAuxObstacles: PlacedRect[] = [];
  const allObstacles = (): PlacedRect[] => [...fixedObstacles, ...placedAuxObstacles];

  const isAreaClear = (candidate: PcbBoundsMm, gapMm = 0.8): boolean => {
    for (const obs of allObstacles()) {
      if (boundsOverlap(candidate, obs.bounds, gapMm)) {
        return false;
      }
    }
    const candPoly = buildPolygonFromBounds(candidate);
    for (const kz of keepoutZones) {
      if (polygonsIntersect(candPoly, kz.polygon, gapMm)) {
        return false;
      }
    }
    return true;
  };

  // Reserve a clean aux strip above (or below) the switch array for controller & core blocks.
  const ctrlFpName = (() => {
    switch (project.hardware.controller) {
      case 'promicro-rp2040':
        return 'KeyForge:Controller_ProMicro_RP2040';
      case 'nicenano-v2':
        return 'KeyForge:Controller_NiceNano_v2';
      case 'xiao-nrf52840':
      case 'xiao-rp2040':
        return 'KeyForge:Controller_Seeed_XIAO';
    }
  })();
  const ctrlLibId = (() => {
    switch (project.hardware.controller) {
      case 'promicro-rp2040':
        return 'KeyForge:ProMicro_RP2040';
      case 'nicenano-v2':
        return 'KeyForge:NiceNano_v2';
      case 'xiao-nrf52840':
        return 'KeyForge:Seeed_XIAO_nRF52840';
      case 'xiao-rp2040':
        return 'KeyForge:Seeed_XIAO_RP2040';
    }
  })();
  const ctrlFp = getFootprintDef(ctrlFpName);
  const ctrlHeight = ctrlFp.courtyard.maxY - ctrlFp.courtyard.minY;
  const ctrlWidth = ctrlFp.courtyard.maxX - ctrlFp.courtyard.minX;

  const isBottomPlacement =
    project.pcb.controllerPlacement === 'bottom-center' ||
    project.pcb.controllerPlacement === 'under-spacebar';

  // Ensure a spacious horizontal aux strip for controller + power/BMS/headers without hitting switches.
  const auxStripHeight = Math.max(ctrlHeight + 2.5, 22);
  const auxStripMinY = isBottomPlacement
    ? roundCoord(switchContentBounds.maxY + 2.5)
    : roundCoord(switchContentBounds.minY - auxStripHeight - 2.5);
  const auxStripMaxY = roundCoord(auxStripMinY + auxStripHeight);
  const auxSpanMinX = roundCoord(Math.min(switchContentBounds.minX, switchContentBounds.minX - 2));
  const auxSpanMaxX = roundCoord(Math.max(switchContentBounds.maxX, auxSpanMinX + ctrlWidth + 46));

  // Import plate-aligned mounting holes before placing aux components so aux routes around them.
  const mountingHoles: PcbMountingHole[] = [];
  const switchPlateLayer = plateStack.layers.find((l) => l.id === 'switch-plate');
  if (switchPlateLayer) {
    let hIdx = 0;
    for (const c of switchPlateLayer.cutouts) {
      if (c.kind !== 'mounting-hole' || !c.circle) continue;
      const hx = roundCoord(c.circle.cx + switchPlateLayer.originOffsetMm.x + originOffsetMm.x);
      const hy = roundCoord(c.circle.cy + switchPlateLayer.originOffsetMm.y + originOffsetMm.y);
      const diameterMm = roundCoord(c.circle.radius * 2, 3);
      const fpName = selectMountingHoleFootprint(diameterMm);
      const hFp = getFootprintDef(fpName);
      const candBounds = computeRotatedBounds(hx, hy, hFp.courtyard, 0);
      // Only include plate mounting holes that stay clear of switches & keepouts.
      if (!isAreaClear(candBounds, 0.35)) {
        continue;
      }
      hIdx += 1;
      const ref = `H${hIdx}`;
      mountingHoles.push({
        ref,
        x: hx,
        y: hy,
        diameterMm,
        footprintName: fpName,
        source: 'plate-aligned',
      });
      recordComponent(
        instantiateComponent({
          ref,
          value: `M${diameterMm >= 2.95 ? '3' : diameterMm >= 2.45 ? '2.5' : '2'}`,
          libId: 'KeyForge:MountingHole',
          footprintName: fpName,
          side: 'F.Cu',
          x: hx,
          y: hy,
          block: 'mechanical',
          inBom: false,
          onBoard: true,
          pinNets: { '1': '' },
          getNetId,
        }),
      );
    }
  }

  // Fallback corner mounting holes if plate stack produced none.
  if (mountingHoles.length === 0) {
    const holeDia = project.plate.mountingHoleDiameterMm;
    const fpName = selectMountingHoleFootprint(holeDia);
    const cornerOffsets: Array<[number, number]> = [
      [switchContentBounds.minX - 1, auxStripMinY + 3],
      [switchContentBounds.maxX + 1, auxStripMinY + 3],
      [switchContentBounds.minX - 1, switchContentBounds.maxY + 1],
      [switchContentBounds.maxX + 1, switchContentBounds.maxY + 1],
    ];
    cornerOffsets.forEach(([cx, cy], idx) => {
      const hFp = getFootprintDef(fpName);
      const cand = computeRotatedBounds(cx, cy, hFp.courtyard, 0);
      if (!isAreaClear(cand, 0.4)) return;
      const ref = `H${idx + 1}`;
      mountingHoles.push({
        ref,
        x: roundCoord(cx),
        y: roundCoord(cy),
        diameterMm: holeDia,
        footprintName: fpName,
        source: 'corner-fallback',
      });
      recordComponent(
        instantiateComponent({
          ref,
          value: `M${holeDia >= 2.95 ? '3' : holeDia >= 2.45 ? '2.5' : '2'}`,
          libId: 'KeyForge:MountingHole',
          footprintName: fpName,
          side: 'F.Cu',
          x: roundCoord(cx),
          y: roundCoord(cy),
          block: 'mechanical',
          inBom: false,
          onBoard: true,
          pinNets: { '1': '' },
          getNetId,
        }),
      );
    });
  }

  const placeInAux = (
    footprintName: string,
    side: PcbLayerSide,
    rotationDeg: number,
    preferredX: number,
    preferredY: number,
    gapMm = 0.8,
  ): { x: number; y: number } => {
    const fp = getFootprintDef(footprintName);
    const localCrt: PcbBoundsMm =
      side !== fp.defaultSide && side === 'B.Cu'
        ? {
            minX: fp.courtyard.minX,
            minY: -fp.courtyard.maxY,
            maxX: fp.courtyard.maxX,
            maxY: -fp.courtyard.minY,
          }
        : fp.courtyard;

    const testAt = (cx: number, cy: number): boolean => {
      const cand = computeRotatedBounds(cx, cy, localCrt, rotationDeg);
      return isAreaClear(cand, gapMm);
    };

    if (testAt(preferredX, preferredY)) {
      return { x: roundCoord(preferredX), y: roundCoord(preferredY) };
    }

    // Search expanding rings horizontally inside the aux strip, then spill outward vertically.
    const stepX = 3.0;
    const stepY = 3.0;
    for (let row = 0; row <= 18; row++) {
      const yOffsets =
        row === 0
          ? [0]
          : isBottomPlacement
            ? [row * stepY, -row * stepY]
            : [-row * stepY, row * stepY];
      for (const dy of yOffsets) {
        const cy = preferredY + dy;
        for (let col = 0; col <= 48; col++) {
          const xOffsets = col === 0 ? [0] : [col * stepX, -col * stepX];
          for (const dx of xOffsets) {
            const cx = preferredX + dx;
            if (cx < auxSpanMinX - 40 || cx > auxSpanMaxX + 40) continue;
            if (testAt(cx, cy)) {
              return { x: roundCoord(cx), y: roundCoord(cy) };
            }
          }
        }
      }
    }

    // Guaranteed clear fallback above/below the entire occupied vertical envelope.
    const allObs = allObstacles();
    const minObsY = Math.min(...allObs.map((o) => o.bounds.minY));
    const maxObsY = Math.max(...allObs.map((o) => o.bounds.maxY));
    const fallbackY = isBottomPlacement
      ? maxObsY - localCrt.minY + 3.0
      : minObsY - localCrt.maxY - 3.0;
    return { x: roundCoord(preferredX), y: roundCoord(fallbackY) };
  };

  const addAuxComponent = (
    params: Omit<Parameters<typeof instantiateComponent>[0], 'x' | 'y' | 'getNetId'> & {
      preferredX: number;
      preferredY: number;
      gapMm?: number;
    },
  ): PcbComponentMetadata => {
    const override = project.pcb.placementOverrides?.[params.ref];
    const fp = getFootprintDef(params.footprintName);
    const side = override?.side ?? params.side ?? fp.defaultSide;
    const rot = override?.rotationDeg ?? params.rotationDeg ?? 0;
    const preferredX = override
      ? roundCoord(params.preferredX + (override.dxMm ?? 0))
      : params.preferredX;
    const preferredY = override
      ? roundCoord(params.preferredY + (override.dyMm ?? 0))
      : params.preferredY;
    const pos = placeInAux(
      params.footprintName,
      side,
      rot,
      preferredX,
      preferredY,
      params.gapMm ?? 0.8,
    );
    const comp = instantiateComponent({
      ...params,
      side,
      rotationDeg: rot,
      x: pos.x,
      y: pos.y,
      getNetId,
    });
    components.push(comp);
    placedAuxObstacles.push({ ref: comp.ref, bounds: comp.courtyard });
    hullPoints.push(
      { x: comp.courtyard.minX, y: comp.courtyard.minY },
      { x: comp.courtyard.maxX, y: comp.courtyard.minY },
      { x: comp.courtyard.maxX, y: comp.courtyard.maxY },
      { x: comp.courtyard.minX, y: comp.courtyard.maxY },
    );
    return comp;
  };

  // --- 5. Controller (U1) ---
  const boardCenterX = roundCoord((switchContentBounds.minX + switchContentBounds.maxX) / 2);
  const ctrlPreferredX = (() => {
    switch (project.pcb.controllerPlacement) {
      case 'top-left':
        return roundCoord(switchContentBounds.minX + ctrlWidth / 2 + 2);
      case 'top-right':
        return roundCoord(switchContentBounds.maxX - ctrlWidth / 2 - 2);
      case 'top-center':
      case 'under-spacebar':
      case 'bottom-center':
        return boardCenterX;
    }
  })();
  const ctrlPreferredY = roundCoord((auxStripMinY + auxStripMaxY) / 2);

  const controllerPinNets: Record<string, string> = {};
  for (const assign of plan.pins.assignments) {
    const pinNum = getControllerPinNumber(plan.controller, assign.side, assign.position);
    if (assign.kind === 'gnd') {
      controllerPinNets[pinNum] = 'GND';
    } else if (assign.kind === 'power') {
      controllerPinNets[pinNum] = '+3V3';
    } else if (assign.kind === 'reset') {
      controllerPinNets[pinNum] = 'MCU_RESET';
    } else if (assign.kind === 'raw') {
      controllerPinNets[pinNum] =
        plan.controller.id === 'nicenano-v2' && project.hardware.power.enabled ? 'VBAT' : '+5V';
    } else if (assign.role !== 'free') {
      controllerPinNets[pinNum] = assign.signal;
    } else {
      controllerPinNets[pinNum] = '';
    }
  }

  const u1 = addAuxComponent({
    ref: 'U1',
    value: getSymbolDef(ctrlLibId).defaultValue,
    libId: ctrlLibId,
    footprintName: ctrlFpName,
    side: 'F.Cu',
    rotationDeg: 0,
    preferredX: ctrlPreferredX,
    preferredY: ctrlPreferredY,
    block: 'mcu',
    pinNets: controllerPinNets,
    gapMm: 1.0,
  });

  // Helper cursor for neat horizontal grouping in the aux strip away from U1.
  const auxAnchorX =
    project.pcb.controllerPlacement === 'top-right'
      ? roundCoord(u1.courtyard.minX - 10)
      : roundCoord(u1.courtyard.maxX + 10);
  const auxDir = project.pcb.controllerPlacement === 'top-right' ? -1 : 1;
  let auxSlot = 0;
  const nextAuxCoord = (row = 0): { x: number; y: number } => {
    const x = roundCoord(auxAnchorX + auxDir * auxSlot * 8);
    const y = roundCoord(auxStripMinY + 6 + row * 8);
    auxSlot += 1;
    return { x, y };
  };

  // --- 6. Reset Switch ---
  if (peripherals.resetSwitch) {
    const c = nextAuxCoord(0);
    addAuxComponent({
      ref: 'SW_RST',
      value: 'RESET',
      libId: 'KeyForge:SW_Reset',
      footprintName: 'KeyForge:SW_Reset_Tactile',
      side: 'B.Cu',
      preferredX: c.x,
      preferredY: c.y,
      block: 'peripherals',
      pinNets: { '1': 'MCU_RESET', '2': 'GND' },
    });
  }

  // --- 7. I2C Pull-Up Resistors (always emitted when I2C bus is enabled) ---
  if (plan.buses.i2c.enabled) {
    const c1 = nextAuxCoord(1);
    addAuxComponent({
      ref: 'R_SDA',
      value: '4.7k',
      libId: 'KeyForge:R_Small',
      footprintName: 'KeyForge:R_0603',
      side: 'B.Cu',
      lcsc: 'C25900',
      mpn: '0603WAF4701T5E',
      preferredX: c1.x,
      preferredY: c1.y,
      block: 'peripherals',
      pinNets: { '1': '+3V3', '2': 'I2C_SDA' },
    });
    const c2 = nextAuxCoord(1);
    addAuxComponent({
      ref: 'R_SCL',
      value: '4.7k',
      libId: 'KeyForge:R_Small',
      footprintName: 'KeyForge:R_0603',
      side: 'B.Cu',
      lcsc: 'C25900',
      mpn: '0603WAF4701T5E',
      preferredX: c2.x,
      preferredY: c2.y,
      block: 'peripherals',
      pinNets: { '1': '+3V3', '2': 'I2C_SCL' },
    });
  }

  // --- 8. Power / Charging / BMS / Fuel Gauge ---
  if (project.hardware.power.enabled) {
    const pwr = project.hardware.power;
    const batNegNet = pwr.bmsProtection ? 'BAT_NEG' : 'GND';
    const batPosNet = pwr.powerSwitch ? 'VBAT_RAW' : 'VBAT';

    const batConnFp =
      pwr.batteryConnector === 'jst-sh-2'
        ? 'KeyForge:Conn_JST_SH_2Pin'
        : pwr.batteryConnector === 'solder-pads'
          ? 'KeyForge:SolderPads_Batt_2Pin'
          : 'KeyForge:Conn_JST_PH_2Pin';

    const batC = nextAuxCoord(0);
    addAuxComponent({
      ref: 'J_BAT',
      value: pwr.batteryModel,
      libId: 'KeyForge:Conn_JST_2Pin',
      footprintName: batConnFp,
      side: 'B.Cu',
      preferredX: batC.x,
      preferredY: batC.y,
      block: 'power',
      pinNets: { '1': batPosNet, '2': batNegNet },
    });

    if (pwr.powerSwitch) {
      const swC = nextAuxCoord(0);
      addAuxComponent({
        ref: 'SW_PWR',
        value: 'PWR_SW',
        libId: 'KeyForge:SW_SPDT',
        footprintName: 'KeyForge:SW_SPDT_Slide',
        side: 'B.Cu',
        preferredX: swC.x,
        preferredY: swC.y,
        block: 'power',
        pinNets: { '1': '', '2': 'VBAT', '3': 'VBAT_RAW' },
      });
    }

    switch (pwr.chargerCircuit) {
      case 'controller-integrated':
        // VBAT feeds directly into Nice!Nano / XIAO charger pin.
        break;
      case 'mcp73831-onboard': {
        const chgC = nextAuxCoord(0);
        addAuxComponent({
          ref: 'U_CHG',
          value: 'MCP73831',
          libId: 'KeyForge:IC_MCP73831',
          footprintName: 'KeyForge:IC_MCP73831_SOT23-5',
          side: 'B.Cu',
          preferredX: chgC.x,
          preferredY: chgC.y,
          block: 'power',
          pinNets: {
            '1': 'CHG_STAT',
            '2': 'GND',
            '3': 'VBAT',
            '4': '+5V',
            '5': 'CHG_PROG',
          },
        });
        addAuxComponent({
          ref: 'R_PROG',
          value: '2k',
          libId: 'KeyForge:R_Small',
          footprintName: 'KeyForge:R_0603',
          side: 'B.Cu',
          lcsc: 'C25879',
          mpn: '0603WAF2001T5E',
          preferredX: chgC.x + 6,
          preferredY: chgC.y + 4,
          block: 'power',
          pinNets: { '1': 'CHG_PROG', '2': 'GND' },
        });
        addAuxComponent({
          ref: 'C_CHG_IN',
          value: '4.7uF',
          libId: 'KeyForge:C_Small',
          footprintName: 'KeyForge:C_0603',
          side: 'B.Cu',
          lcsc: 'C14663',
          mpn: 'CL10A475KP8NNNC',
          preferredX: chgC.x - 5,
          preferredY: chgC.y + 4,
          block: 'power',
          pinNets: { '1': '+5V', '2': 'GND' },
        });
        addAuxComponent({
          ref: 'C_CHG_OUT',
          value: '4.7uF',
          libId: 'KeyForge:C_Small',
          footprintName: 'KeyForge:C_0603',
          side: 'B.Cu',
          lcsc: 'C14663',
          mpn: 'CL10A475KP8NNNC',
          preferredX: chgC.x + 5,
          preferredY: chgC.y - 4,
          block: 'power',
          pinNets: { '1': 'VBAT', '2': 'GND' },
        });
        addAuxComponent({
          ref: 'LED_CHG',
          value: 'CHG_LED',
          libId: 'KeyForge:LED_Small',
          footprintName: 'KeyForge:LED_0603',
          side: 'B.Cu',
          lcsc: 'C2286',
          mpn: 'KT-0603R',
          preferredX: chgC.x,
          preferredY: chgC.y + 6,
          block: 'power',
          pinNets: { '1': 'CHG_STAT', '2': 'CHG_LED_A' },
        });
        addAuxComponent({
          ref: 'R_CHG_LED',
          value: '1k',
          libId: 'KeyForge:R_Small',
          footprintName: 'KeyForge:R_0603',
          side: 'B.Cu',
          lcsc: 'C25879',
          mpn: '0603WAF1001T5E',
          preferredX: chgC.x + 6,
          preferredY: chgC.y + 8,
          block: 'power',
          pinNets: { '1': 'VCHG', '2': 'CHG_LED_A' },
        });
        break;
      }
      case 'tp4056-module': {
        const c = nextAuxCoord(0);
        addAuxComponent({
          ref: 'U_CHG',
          value: 'TP4056_Module',
          libId: 'KeyForge:Module_TP4056',
          footprintName: 'KeyForge:Module_TP4056',
          side: 'F.Cu',
          preferredX: c.x,
          preferredY: c.y,
          block: 'power',
          pinNets: {
            '1': 'VCHG',
            '2': 'GND',
            '3': 'VBAT',
            '4': batNegNet,
            '5': '+5V',
            '6': 'GND',
          },
        });
        addAuxComponent({
          ref: 'C_CHG_OUT',
          value: '4.7uF',
          libId: 'KeyForge:C_Small',
          footprintName: 'KeyForge:C_0603',
          side: 'B.Cu',
          lcsc: 'C14663',
          mpn: 'CL10A475KP8NNNC',
          preferredX: c.x,
          preferredY: c.y + 5,
          block: 'power',
          pinNets: { '1': 'VBAT', '2': 'GND' },
        });
        break;
      }
      case 'bq24074-onboard': {
        const c = nextAuxCoord(0);
        addAuxComponent({
          ref: 'U_CHG',
          value: 'BQ24074_Module',
          libId: 'KeyForge:Module_BQ24074',
          footprintName: 'KeyForge:Module_BQ24074',
          side: 'F.Cu',
          preferredX: c.x,
          preferredY: c.y,
          block: 'power',
          pinNets: {
            '1': 'VCHG',
            '2': 'GND',
            '3': 'VBAT',
            '4': '+5V',
            '5': 'GND',
            '6': 'CHG_STAT',
          },
        });
        addAuxComponent({
          ref: 'C_CHG_OUT',
          value: '4.7uF',
          libId: 'KeyForge:C_Small',
          footprintName: 'KeyForge:C_0603',
          side: 'B.Cu',
          lcsc: 'C14663',
          mpn: 'CL10A475KP8NNNC',
          preferredX: c.x,
          preferredY: c.y + 5,
          block: 'power',
          pinNets: { '1': 'VBAT', '2': 'GND' },
        });
        break;
      }
      case 'ups-5v-3a-sbc': {
        const c = nextAuxCoord(0);
        addAuxComponent({
          ref: 'U_CHG',
          value: 'UPS_5V_3A',
          libId: 'KeyForge:Module_UPS_5V_3A',
          footprintName: 'KeyForge:Module_UPS_5V_3A',
          side: 'F.Cu',
          preferredX: c.x,
          preferredY: c.y,
          block: 'power',
          pinNets: {
            '1': 'VCHG',
            '2': 'GND',
            '3': '+5V',
            '4': 'VBAT',
          },
        });
        addAuxComponent({
          ref: 'C_CHG_OUT',
          value: '4.7uF',
          libId: 'KeyForge:C_Small',
          footprintName: 'KeyForge:C_0603',
          side: 'B.Cu',
          lcsc: 'C14663',
          mpn: 'CL10A475KP8NNNC',
          preferredX: c.x,
          preferredY: c.y + 5,
          block: 'power',
          pinNets: { '1': '+5V', '2': 'GND' },
        });
        break;
      }
    }

    if (pwr.bmsProtection) {
      const bmsC = nextAuxCoord(1);
      addAuxComponent({
        ref: 'U_BMS',
        value: 'DW01A',
        libId: 'KeyForge:IC_DW01A',
        footprintName: 'KeyForge:IC_DW01A_SOT23-6',
        side: 'B.Cu',
        preferredX: bmsC.x,
        preferredY: bmsC.y,
        block: 'power',
        pinNets: {
          '1': 'BMS_OD',
          '2': 'BMS_CS',
          '3': 'BMS_OC',
          '4': '',
          '5': 'BMS_VCC',
          '6': 'BAT_NEG',
        },
      });
      addAuxComponent({
        ref: 'Q_BMS',
        value: 'FS8205A',
        libId: 'KeyForge:IC_FS8205A',
        footprintName: 'KeyForge:IC_FS8205A_TSSOP-8',
        side: 'B.Cu',
        preferredX: bmsC.x + 8,
        preferredY: bmsC.y,
        block: 'power',
        pinNets: {
          '1': 'BMS_D',
          '2': 'BAT_NEG',
          '3': 'BAT_NEG',
          '4': 'BMS_OD',
          '5': 'BMS_OC',
          '6': 'GND',
          '7': 'GND',
          '8': 'BMS_D',
        },
      });
      addAuxComponent({
        ref: 'R_BMS_VCC',
        value: '100',
        libId: 'KeyForge:R_Small',
        footprintName: 'KeyForge:R_0603',
        side: 'B.Cu',
        lcsc: 'C25879',
        mpn: '0603WAF1000T5E',
        preferredX: bmsC.x - 6,
        preferredY: bmsC.y + 4,
        block: 'power',
        pinNets: { '1': 'VBAT', '2': 'BMS_VCC' },
      });
      addAuxComponent({
        ref: 'R_BMS_CS',
        value: '1k',
        libId: 'KeyForge:R_Small',
        footprintName: 'KeyForge:R_0603',
        side: 'B.Cu',
        lcsc: 'C25879',
        mpn: '0603WAF1001T5E',
        preferredX: bmsC.x,
        preferredY: bmsC.y + 5,
        block: 'power',
        pinNets: { '1': 'BMS_CS', '2': 'GND' },
      });
      addAuxComponent({
        ref: 'C_BMS',
        value: '0.1uF',
        libId: 'KeyForge:C_Small',
        footprintName: 'KeyForge:C_0603',
        side: 'B.Cu',
        lcsc: 'C15849',
        mpn: 'CL10B104KB8NNNC',
        preferredX: bmsC.x + 6,
        preferredY: bmsC.y + 5,
        block: 'power',
        pinNets: { '1': 'BMS_VCC', '2': 'BAT_NEG' },
      });
    }

    if (pwr.fuelGauge) {
      const fgC = nextAuxCoord(1);
      addAuxComponent({
        ref: 'U_FG',
        value: 'MAX17048',
        libId: 'KeyForge:IC_MAX17048',
        footprintName: 'KeyForge:IC_MAX17048_DFN-8',
        side: 'B.Cu',
        preferredX: fgC.x,
        preferredY: fgC.y,
        block: 'power',
        pinNets: {
          '1': 'GND',
          '2': 'VBAT',
          '3': 'VBAT',
          '4': 'GND',
          '5': '',
          '6': 'GND',
          '7': 'I2C_SCL',
          '8': 'I2C_SDA',
        },
      });
      addAuxComponent({
        ref: 'C_FG',
        value: '0.1uF',
        libId: 'KeyForge:C_Small',
        footprintName: 'KeyForge:C_0603',
        side: 'B.Cu',
        lcsc: 'C15849',
        mpn: 'CL10B104KB8NNNC',
        preferredX: fgC.x + 5,
        preferredY: fgC.y,
        block: 'power',
        pinNets: { '1': 'VBAT', '2': 'GND' },
      });
    }
  }

  // --- 9. Display, Trackpad FFC & Trackball Headers ---
  if (peripherals.display) {
    const dispPos = displayZoneWorld ?? nextAuxCoord(0);
    if (peripherals.display.model === 'nice-view') {
      addAuxComponent({
        ref: 'J_DISP',
        value: 'NICE_VIEW',
        libId: 'KeyForge:NiceView_5Pin',
        footprintName: 'KeyForge:NiceView_5Pin',
        side: 'F.Cu',
        preferredX: dispPos.x,
        preferredY: dispPos.y,
        block: 'peripherals',
        pinNets: {
          '1': 'SPI_MOSI',
          '2': 'SPI_SCK',
          '3': '+3V3',
          '4': 'GND',
          '5': 'DISPLAY_CS',
        },
      });
    } else {
      addAuxComponent({
        ref: 'J_DISP',
        value: 'OLED_SSD1306',
        libId: 'KeyForge:OLED_SSD1306_4Pin',
        footprintName: 'KeyForge:OLED_SSD1306_4Pin',
        side: 'F.Cu',
        preferredX: dispPos.x,
        preferredY: dispPos.y,
        block: 'peripherals',
        pinNets: {
          '1': 'GND',
          '2': '+3V3',
          '3': 'I2C_SCL',
          '4': 'I2C_SDA',
        },
      });
    }
  }

  if (peripherals.trackpad && trackpadCenterWorld && trackpadBoundsWorld) {
    const isAzoteq =
      peripherals.trackpad.model === 'azoteq-tps43' ||
      peripherals.trackpad.model === 'azoteq-tps65';
    const prefX = trackpadCenterWorld.x;
    const prefY = roundCoord(trackpadBoundsWorld.maxY + 4.5);

    if (isAzoteq) {
      addAuxComponent({
        ref: 'J_TP',
        value: peripherals.trackpad.model.toUpperCase(),
        libId: 'KeyForge:Conn_FFC_6Pin',
        footprintName: 'KeyForge:Conn_FFC_6Pin_0.5mm',
        side: 'B.Cu',
        preferredX: prefX,
        preferredY: prefY,
        block: 'peripherals',
        pinNets: {
          '1': '+3V3',
          '2': 'GND',
          '3': 'I2C_SDA',
          '4': 'I2C_SCL',
          '5': 'TPS_RDY',
          '6': 'MCU_RESET',
        },
      });
    } else {
      const isSpi = peripherals.trackpad.bus === 'spi';
      addAuxComponent({
        ref: 'J_TP',
        value: peripherals.trackpad.model.toUpperCase(),
        libId: 'KeyForge:Conn_FFC_12Pin',
        footprintName: 'KeyForge:Conn_FFC_12Pin_0.5mm',
        side: 'B.Cu',
        preferredX: prefX,
        preferredY: prefY,
        block: 'peripherals',
        pinNets: {
          '1': '+3V3',
          '2': 'GND',
          '3': isSpi ? 'SPI_MOSI' : 'I2C_SDA',
          '4': isSpi ? 'SPI_SCK' : 'I2C_SCL',
          '5': isSpi ? 'SPI_MISO' : '',
          '6': isSpi ? 'TRACKPAD_CS' : '',
          '7': 'CIRQUE_DR',
          '8': 'GND',
          '9': 'GND',
          '10': 'GND',
          '11': '',
          '12': '',
        },
      });
    }
  }

  if (peripherals.trackball && trackballCenterWorld && trackballBoundsWorld) {
    const isPimoroni = peripherals.trackball.model === 'pimoroni-i2c';
    const prefX = trackballCenterWorld.x;
    const prefY = roundCoord(trackballBoundsWorld.maxY + 4.0);
    if (isPimoroni) {
      addAuxComponent({
        ref: 'J_TB',
        value: 'PIMORONI_TB',
        libId: 'KeyForge:Header_Pimoroni_Trackball_5Pin',
        footprintName: 'KeyForge:Header_Pimoroni_Trackball_5Pin',
        side: 'F.Cu',
        preferredX: prefX,
        preferredY: prefY,
        block: 'peripherals',
        pinNets: {
          '1': '+3V3',
          '2': 'I2C_SDA',
          '3': 'I2C_SCL',
          '4': 'TB_INT',
          '5': 'GND',
        },
      });
    } else {
      addAuxComponent({
        ref: 'J_TB',
        value: peripherals.trackball.model.toUpperCase(),
        libId: 'KeyForge:Header_PMW3360_8Pin',
        footprintName: 'KeyForge:Header_PMW3360_8Pin',
        side: 'F.Cu',
        preferredX: prefX,
        preferredY: prefY,
        block: 'peripherals',
        pinNets: {
          '1': '+3V3',
          '2': 'GND',
          '3': 'SPI_MOSI',
          '4': 'SPI_MISO',
          '5': 'SPI_SCK',
          '6': 'TRACKBALL_CS',
          '7': 'PMW_MOTION',
          '8': 'MCU_RESET',
        },
      });
    }
  }

  // --- 10. RGB Underglow LEDs & Decoupling Caps ---
  if (peripherals.rgbUnderglow > 0) {
    const count = peripherals.rgbUnderglow;
    const spanMinX = switchContentBounds.minX + 6;
    const spanMaxX = Math.max(spanMinX + (count - 1) * 10, switchContentBounds.maxX - 6);
    const yRow = roundCoord(switchContentBounds.maxY + 4.5);
    const totalExpectedLeds = plan.matrix.switchCount * (peripherals.rgbPerKey ? 1 : 0) + count;

    for (let i = 0; i < count; i++) {
      rgbCounter += 1;
      rgbLedGroupCount += 1;
      const t = count === 1 ? 0.5 : i / (count - 1);
      const px = roundCoord(spanMinX + t * (spanMaxX - spanMinX));
      const dinNet = prevRgbOutNet ?? 'RGB_DATA';
      const isLast = rgbCounter === totalExpectedLeds;
      const doutNet = isLast ? '' : `RGB_${rgbCounter}_OUT`;
      prevRgbOutNet = doutNet || null;

      addAuxComponent({
        ref: `LED${rgbCounter}`,
        value: 'WS2812B',
        libId: 'KeyForge:LED_WS2812B',
        footprintName: 'KeyForge:LED_WS2812B',
        side: 'B.Cu',
        preferredX: px,
        preferredY: yRow,
        block: 'rgb',
        pinNets: { '1': '+5V', '2': doutNet, '3': 'GND', '4': dinNet },
      });
    }
  }

  if (rgbLedGroupCount > 0) {
    const decapCount = Math.max(1, Math.min(8, Math.ceil(rgbLedGroupCount / 8)));
    for (let i = 0; i < decapCount; i++) {
      const c = nextAuxCoord(1);
      addAuxComponent({
        ref: `C_RGB${i + 1}`,
        value: '0.1uF',
        libId: 'KeyForge:C_Small',
        footprintName: 'KeyForge:C_0603',
        side: 'B.Cu',
        lcsc: 'C15849',
        mpn: 'CL10B104KB8NNNC',
        preferredX: c.x,
        preferredY: c.y,
        block: 'rgb',
        pinNets: { '1': '+5V', '2': 'GND' },
      });
    }
  }

  // --- 11. SBC Link ---
  if (project.hardware.sbc.enabled) {
    if (project.hardware.sbc.keyboardLink === 'internal-usb-jst') {
      const c = nextAuxCoord(0);
      addAuxComponent({
        ref: 'J_SBC_USB',
        value: 'SBC_USB_4P',
        libId: 'KeyForge:Conn_JST_SH_4Pin_USB',
        footprintName: 'KeyForge:Conn_JST_SH_4Pin_USB',
        side: 'B.Cu',
        preferredX: c.x,
        preferredY: c.y,
        block: 'sbc',
        pinNets: {
          '1': '+5V',
          '2': 'USB_D-',
          '3': 'USB_D+',
          '4': 'GND',
        },
      });
      if (project.hardware.sbc.externalUsbPassThrough) {
        const selC = nextAuxCoord(0);
        addAuxComponent({
          ref: 'J_USB_SEL',
          value: 'USB_SEL',
          libId: 'KeyForge:Header_USB_Select_3Pin',
          footprintName: 'KeyForge:Header_USB_Select_3Pin',
          side: 'F.Cu',
          preferredX: selC.x,
          preferredY: selC.y,
          block: 'sbc',
          pinNets: {
            '1': 'USB_EXT_5V',
            '2': 'USB_BUS_5V',
            '3': 'USB_SBC_5V',
          },
        });
      }
    } else if (project.hardware.sbc.keyboardLink === 'uart') {
      const c = nextAuxCoord(0);
      addAuxComponent({
        ref: 'J_SBC_UART',
        value: 'SBC_UART_4P',
        libId: 'KeyForge:Header_UART_4Pin',
        footprintName: 'KeyForge:Header_UART_4Pin',
        side: 'F.Cu',
        preferredX: c.x,
        preferredY: c.y,
        block: 'sbc',
        pinNets: {
          '1': '+3V3',
          '2': 'UART_TX',
          '3': 'UART_RX',
          '4': 'GND',
        },
      });
    }
  }

  // --- 12. Compute Final Content Bounds & Edge.Cuts Outline ---
  let finalBounds: PcbBoundsMm = components[0]?.courtyard ?? {
    minX: BOARD_ORIGIN_X,
    minY: BOARD_ORIGIN_Y,
    maxX: BOARD_ORIGIN_X + 60,
    maxY: BOARD_ORIGIN_Y + 40,
  };
  for (const comp of components) {
    finalBounds = expandBounds(finalBounds, comp.courtyard);
  }
  for (const kz of keepoutZones) {
    const b = polygonBounds(kz.polygon);
    finalBounds = expandBounds(finalBounds, b);
  }

  const outline = createOutline(
    project.pcb.edgeCutShape,
    finalBounds,
    project.pcb.edgeMarginMm,
    project.pcb.cornerRadiusMm,
    hullPoints,
  );

  // --- 13. Build Structured Net Table ---
  const netPinsMap = new Map<string, Array<{ ref: string; pad: string }>>();
  for (const comp of components) {
    for (const pad of comp.pads) {
      if (pad.number === '' || pad.netName === '') continue;
      const list = netPinsMap.get(pad.netName) ?? [];
      list.push({ ref: comp.ref, pad: pad.number });
      netPinsMap.set(pad.netName, list);
    }
  }

  const nets: PcbNet[] = [];
  for (const [name, id] of [...netIdMap.entries()].sort((a, b) => a[1] - b[1])) {
    const isPower = POWER_NET_NAMES.has(name);
    nets.push({
      id,
      name,
      netClass: isPower ? 'Power' : 'Default',
      isPower,
      pins: netPinsMap.get(name) ?? [],
    });
  }

  const powerRails = nets.filter((n) => n.isPower && n.pins.length > 0).map((n) => n.name);

  // --- 14. Copper Zones (GND on B.Cu; + GND/In1.Cu & +3V3/In2.Cu for 4-layer) ---
  const zoneInsetPoly = offsetPolygonOutward(outline.polygon, -0.35).map((p) => ({
    x: roundCoord(p.x),
    y: roundCoord(p.y),
  }));
  const gndId = getNetId('GND');
  const copperZones: PcbCopperZone[] = [
    {
      id: 'zone-gnd-bcu',
      name: 'GND_B_Cu',
      netId: gndId,
      netName: 'GND',
      layer: 'B.Cu',
      clearanceMm: Math.max(0.25, project.pcb.routingRules.clearanceMm),
      minThicknessMm: 0.2,
      polygon: zoneInsetPoly,
    },
  ];
  if (project.pcb.layers === 4) {
    copperZones.push({
      id: 'zone-gnd-in1',
      name: 'GND_In1_Cu',
      netId: gndId,
      netName: 'GND',
      layer: 'In1.Cu',
      clearanceMm: Math.max(0.25, project.pcb.routingRules.clearanceMm),
      minThicknessMm: 0.2,
      polygon: zoneInsetPoly,
    });
    const pwr3v3Id = netIdMap.get('+3V3');
    if (pwr3v3Id !== undefined) {
      copperZones.push({
        id: 'zone-3v3-in2',
        name: 'PWR_3V3_In2_Cu',
        netId: pwr3v3Id,
        netName: '+3V3',
        layer: 'In2.Cu',
        clearanceMm: Math.max(0.25, project.pcb.routingRules.clearanceMm),
        minThicknessMm: 0.2,
        polygon: zoneInsetPoly,
      });
    }
  }

  // --- 15. Ratsnest & Stats ---
  const ratsnest = computeRatsnest(nets, components);
  const padCount = components.reduce((sum, c) => sum + c.pads.length, 0);
  const schematicComponentCount = components.filter((c) => !c.pcbOnly).length;
  const pcbFootprintCount = components.filter((c) => c.onBoard).length;
  const ratsnestLengthMm = roundCoord(
    ratsnest.reduce((sum, e) => sum + e.lengthMm, 0),
    2,
  );

  const stats: PcbStats = {
    componentCount: components.length,
    schematicComponentCount,
    pcbFootprintCount,
    switchCount: switchCounter,
    diodeCount: diodeCounter,
    stabilizerCount: stabCounter,
    ledCount: rgbCounter,
    netCount: nets.length,
    padCount,
    ratsnestCount: ratsnest.length,
    ratsnestLengthMm,
    keepoutCount: keepoutZones.length,
    copperZoneCount: copperZones.length,
    mountingHoleCount: mountingHoles.length,
    layerCount: project.pcb.layers,
    boardWidthMm: outline.widthMm,
    boardHeightMm: outline.heightMm,
    boardAreaMm2: roundCoord(outline.widthMm * outline.heightMm, 2),
  };

  return {
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    boardOriginMm: { x: BOARD_ORIGIN_X, y: BOARD_ORIGIN_Y },
    originOffsetMm,
    config: project.pcb,
    hardwarePlan: plan,
    outline,
    components,
    nets,
    ratsnest,
    keepoutZones,
    copperZones,
    mountingHoles,
    powerRails,
    warnings,
    stats,
  };
}
