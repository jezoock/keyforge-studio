import type { Point2D } from '@keyforge/core-model';
import { roundCoord } from '../library/index.js';
import type {
  PcbCopperLayer,
  PcbDesign,
  PcbPad,
  PcbRatsnestEdge,
  PcbTrack,
  PcbVia,
  RoutingOptions,
  RoutingResult,
} from '../types.js';
import { computeRemainingRatsnest, runPcbDrc } from './drc-checker.js';
import {
  distancePointToPad,
  distancePointToPadDrill,
  distancePointToPolygonBoundary,
  distanceSegmentToPad,
  distanceSegmentToPadDrill,
  distanceSegmentToPolygonBoundary,
  getPadWorldBounds,
  padTouchesLayer,
  pointInPolygon,
  pointToSegmentDistance,
  polygonBBox,
  SpatialHash,
  segmentIntersectsOrInsidePolygon,
  segmentToSegmentDistance,
} from './geometry.js';

const LAYER_NAMES: readonly [PcbCopperLayer, PcbCopperLayer] = ['F.Cu', 'B.Cu'];
const MIN_EDGE_CLEARANCE_MM = 0.3;
const MIN_HOLE_CLEARANCE_MM = 0.25;
const CLEARANCE_SAFETY_MM = 0.025;
const EDGE_SAFETY_MM = 0.06;
const HOLE_SAFETY_MM = 0.04;
const MAX_GRID_CELLS_PER_LAYER = 260_000;
const DEFAULT_GRID_STEP_MM = 0.5;
const DEFAULT_MAX_ITER_PER_EDGE = 45_000;

interface IndexedPad {
  key: string;
  ref: string;
  pad: PcbPad;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

class MinHeap {
  private nodes: Int32Array;
  private keys: Float32Array;
  private len = 0;

  constructor(initialCapacity = 1024) {
    this.nodes = new Int32Array(initialCapacity);
    this.keys = new Float32Array(initialCapacity);
  }

  get size(): number {
    return this.len;
  }

  clear(): void {
    this.len = 0;
  }

  push(node: number, key: number): void {
    if (this.len >= this.nodes.length) {
      const nextCap = this.nodes.length * 2;
      const nextNodes = new Int32Array(nextCap);
      const nextKeys = new Float32Array(nextCap);
      nextNodes.set(this.nodes);
      nextKeys.set(this.keys);
      this.nodes = nextNodes;
      this.keys = nextKeys;
    }
    let idx = this.len;
    this.len += 1;
    this.nodes[idx] = node;
    this.keys[idx] = key;
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      if ((this.keys[parentIdx] ?? 0) <= (this.keys[idx] ?? 0)) break;
      this.swap(idx, parentIdx);
      idx = parentIdx;
    }
  }

  pop(): number {
    const top = this.nodes[0] ?? -1;
    this.len -= 1;
    if (this.len > 0) {
      this.nodes[0] = this.nodes[this.len] ?? 0;
      this.keys[0] = this.keys[this.len] ?? 0;
      let idx = 0;
      while (true) {
        const left = (idx << 1) + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < this.len && (this.keys[left] ?? 0) < (this.keys[smallest] ?? 0)) {
          smallest = left;
        }
        if (right < this.len && (this.keys[right] ?? 0) < (this.keys[smallest] ?? 0)) {
          smallest = right;
        }
        if (smallest === idx) break;
        this.swap(idx, smallest);
        idx = smallest;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    const tn = this.nodes[a] ?? 0;
    const tk = this.keys[a] ?? 0;
    this.nodes[a] = this.nodes[b] ?? 0;
    this.keys[a] = this.keys[b] ?? 0;
    this.nodes[b] = tn;
    this.keys[b] = tk;
  }
}

const DIRS_8: ReadonlyArray<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

function getNetPriority(netName: string, isPower: boolean): number {
  if (netName.startsWith('SW_D_')) return 1;
  if (netName === 'USB_D+' || netName === 'USB_D-') return 2;
  if (netName.startsWith('RGB_')) return 2;
  if (isPower || netName === 'VBAT_RAW' || netName === 'BAT_NEG' || netName === 'BMS_VCC')
    return 2.5;
  if (netName.startsWith('ROW_') || netName.startsWith('COL_')) return 3;
  if (netName === 'GND') return 6;
  return 5;
}

function getNetPreferredWidth(
  netName: string,
  isPower: boolean,
  signalWidthMm: number,
  powerWidthMm: number,
): number {
  if (
    isPower ||
    netName === 'VBAT_RAW' ||
    netName === 'BAT_NEG' ||
    netName === 'BMS_VCC' ||
    netName === 'USB_EXT_5V' ||
    netName === 'USB_BUS_5V' ||
    netName === 'USB_SBC_5V'
  ) {
    return powerWidthMm;
  }
  return signalWidthMm;
}

function chooseGridStep(widthMm: number, heightMm: number, requested?: number): number {
  if (requested !== undefined && requested > 0) {
    return requested;
  }
  let step = DEFAULT_GRID_STEP_MM;
  while (Math.ceil(widthMm / step) * Math.ceil(heightMm / step) > MAX_GRID_CELLS_PER_LAYER) {
    step = roundCoord(step + 0.1, 2);
    if (step >= 1.2) break;
  }
  return step;
}

function simplifyCollinearPath(
  points: ReadonlyArray<{ x: number; y: number; layer: 0 | 1 }>,
): Array<{ start: Point2D; end: Point2D; layer: 0 | 1 }> {
  const segs: Array<{ start: Point2D; end: Point2D; layer: 0 | 1 }> = [];
  let i = 0;
  while (i < points.length - 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    if (!p0 || !p1) break;
    if (p0.layer !== p1.layer) {
      i += 1;
      continue;
    }
    const dx0 = p1.x - p0.x;
    const dy0 = p1.y - p0.y;
    if (dx0 * dx0 + dy0 * dy0 < 1e-8) {
      i += 1;
      continue;
    }
    const len0 = Math.hypot(dx0, dy0);
    const ux = dx0 / len0;
    const uy = dy0 / len0;
    let endIdx = i + 1;
    while (endIdx + 1 < points.length) {
      const cur = points[endIdx];
      const nxt = points[endIdx + 1];
      if (!cur || !nxt || nxt.layer !== p0.layer) break;
      const dx = nxt.x - cur.x;
      const dy = nxt.y - cur.y;
      const dLen = Math.hypot(dx, dy);
      if (dLen < 1e-6) {
        endIdx += 1;
        continue;
      }
      const dot = (dx / dLen) * ux + (dy / dLen) * uy;
      if (dot > 0.9999) {
        endIdx += 1;
      } else {
        break;
      }
    }
    const pEnd = points[endIdx];
    if (pEnd) {
      segs.push({
        start: { x: roundCoord(p0.x, 4), y: roundCoord(p0.y, 4) },
        end: { x: roundCoord(pEnd.x, 4), y: roundCoord(pEnd.y, 4) },
        layer: p0.layer,
      });
    }
    i = endIdx;
  }
  return segs;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Integrated deterministic 2-layer (+ 4-layer aware) PCB autorouter using a fast
 * generation-stamped grid A* search with dynamic obstacle updates, exact continuous
 * clearance verification, collinear simplification, power trace widening, and optional
 * GND stitching vias to the `B.Cu` ground pour.
 *
 * 100% pure TypeScript (browser + Web Worker + Node safe, zero Node built-ins).
 */
export function routePcbDesign(design: PcbDesign, options: RoutingOptions = {}): RoutingResult {
  const startTime = nowMs();
  const rules = design.config.routingRules;
  const clearanceMm = rules.clearanceMm;
  const signalWidthMm = Math.max(0.127, rules.signalWidthMm);
  const powerWidthMm = Math.max(signalWidthMm, rules.powerWidthMm);
  const viaDiaMm = Math.max(0.4, rules.viaDiameterMm);
  const viaDrillMm = Math.min(viaDiaMm - 0.2, Math.max(0.2, rules.viaDrillMm));
  const viaRadiusMm = viaDiaMm / 2;

  const outlinePoly = design.outline.polygon;
  const outlineBBox = design.outline.bounds;
  const gridStep = chooseGridStep(
    design.outline.widthMm,
    design.outline.heightMm,
    options.gridStepMm,
  );
  const maxIterPerEdge = options.maxIterationsPerEdge ?? DEFAULT_MAX_ITER_PER_EDGE;

  const hasBcuGndZone = design.copperZones.some((z) => z.netName === 'GND' && z.layer === 'B.Cu');
  const routeGround = options.routeGround ?? !hasBcuGndZone;

  const originX = outlineBBox.minX;
  const originY = outlineBBox.minY;
  const nx = Math.max(2, Math.ceil((outlineBBox.maxX - outlineBBox.minX) / gridStep) + 1);
  const ny = Math.max(2, Math.ceil((outlineBBox.maxY - outlineBBox.minY) / gridStep) + 1);
  const area = nx * ny;
  const totalCells = area * 2;

  const cellToWorldX = (gx: number): number => roundCoord(originX + gx * gridStep, 4);
  const cellToWorldY = (gy: number): number => roundCoord(originY + gy * gridStep, 4);
  const worldToGridX = (wx: number): number =>
    Math.max(0, Math.min(nx - 1, Math.round((wx - originX) / gridStep)));
  const worldToGridY = (wy: number): number =>
    Math.max(0, Math.min(ny - 1, Math.round((wy - originY) / gridStep)));

  // --- 1. Index Board Pads & Keepouts ---
  const padMap = new Map<string, IndexedPad>();
  const allPads: IndexedPad[] = [];
  const padHash = new SpatialHash<IndexedPad>(5.0);

  for (const comp of design.components) {
    if (!comp.onBoard) continue;
    for (const pad of comp.pads) {
      const bounds = getPadWorldBounds(pad);
      const ip: IndexedPad = {
        key: pad.number !== '' ? `${comp.ref}:${pad.number}` : `${comp.ref}:npth:${allPads.length}`,
        ref: comp.ref,
        pad,
        bounds,
      };
      allPads.push(ip);
      padHash.insert(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, ip);
      if (pad.number !== '') {
        padMap.set(ip.key, ip);
      }
    }
  }

  const netMetaMap = new Map(design.nets.map((n) => [n.id, n]));
  const keepoutEntries = design.keepoutZones.map((kz) => ({
    kz,
    bbox: polygonBBox(kz.polygon),
  }));

  // --- 2. Build 2-Layer Grid Obstacle Arrays ---
  const staticBlock = new Uint8Array(totalCells);
  const viaBlock = new Uint8Array(area);
  const copperNet = new Int32Array(totalCells);
  const haloNet = new Int32Array(totalCells);

  const trackEdgeMargin = MIN_EDGE_CLEARANCE_MM + EDGE_SAFETY_MM + signalWidthMm / 2;
  const viaEdgeMargin = MIN_EDGE_CLEARANCE_MM + EDGE_SAFETY_MM + viaRadiusMm;

  for (let gy = 0; gy < ny; gy++) {
    const wy = originY + gy * gridStep;
    for (let gx = 0; gx < nx; gx++) {
      const wx = originX + gx * gridStep;
      const cell = gy * nx + gx;
      const pt = { x: wx, y: wy };

      if (!pointInPolygon(pt, outlinePoly)) {
        staticBlock[cell] = 1;
        staticBlock[area + cell] = 1;
        viaBlock[cell] = 1;
        continue;
      }

      const dEdge = distancePointToPolygonBoundary(pt, outlinePoly);
      if (dEdge < trackEdgeMargin) {
        staticBlock[cell] = 1;
        staticBlock[area + cell] = 1;
      }
      if (dEdge < viaEdgeMargin) {
        viaBlock[cell] = 1;
      }
    }
  }

  // Paint keepout zones onto staticBlock & viaBlock.
  for (const { kz, bbox } of keepoutEntries) {
    const padMargin = Math.max(signalWidthMm / 2, viaRadiusMm) + CLEARANCE_SAFETY_MM;
    const gx0 = Math.max(0, Math.floor((bbox.minX - padMargin - originX) / gridStep));
    const gx1 = Math.min(nx - 1, Math.ceil((bbox.maxX + padMargin - originX) / gridStep));
    const gy0 = Math.max(0, Math.floor((bbox.minY - padMargin - originY) / gridStep));
    const gy1 = Math.min(ny - 1, Math.ceil((bbox.maxY + padMargin - originY) / gridStep));
    const blocksF = kz.disallowTracks && (kz.layers.includes('F.Cu') || kz.layers.includes('*.Cu'));
    const blocksB = kz.disallowTracks && (kz.layers.includes('B.Cu') || kz.layers.includes('*.Cu'));
    const blocksV =
      kz.disallowVias &&
      (kz.layers.includes('F.Cu') || kz.layers.includes('B.Cu') || kz.layers.includes('*.Cu'));

    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = originY + gy * gridStep;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = originX + gx * gridStep;
        const pt = { x: wx, y: wy };
        const cell = gy * nx + gx;
        const inside = pointInPolygon(pt, kz.polygon);
        const dist = inside ? 0 : distancePointToPolygonBoundary(pt, kz.polygon);
        if (dist < signalWidthMm / 2 + CLEARANCE_SAFETY_MM) {
          if (blocksF) staticBlock[cell] = 1;
          if (blocksB) staticBlock[area + cell] = 1;
        }
        if (blocksV && dist < viaRadiusMm + CLEARANCE_SAFETY_MM) {
          viaBlock[cell] = 1;
        }
      }
    }
  }

  const paintHaloCell = (idx: number, netId: number): void => {
    const existing = haloNet[idx] ?? 0;
    if (existing === 0) haloNet[idx] = netId;
    else if (existing !== netId) haloNet[idx] = -1;
  };

  const paintCopperCell = (idx: number, netId: number): void => {
    const existing = copperNet[idx] ?? 0;
    if (existing === 0) copperNet[idx] = netId;
    else if (existing !== netId) copperNet[idx] = -1;
  };

  // Paint all pads & NPTH drill holes onto grid arrays.
  const trackHaloMargin = clearanceMm + signalWidthMm / 2 + CLEARANCE_SAFETY_MM;
  for (const ip of allPads) {
    const { pad } = ip;
    if (pad.type === 'np_thru_hole') {
      const holeR = (pad.drill ?? pad.width) / 2;
      const blockR = holeR + MIN_HOLE_CLEARANCE_MM + HOLE_SAFETY_MM + signalWidthMm / 2;
      const viaBlockR = holeR + MIN_HOLE_CLEARANCE_MM + HOLE_SAFETY_MM + viaDrillMm / 2;
      const m = Math.max(blockR, viaBlockR);
      const gx0 = Math.max(0, Math.floor((pad.x - m - originX) / gridStep));
      const gx1 = Math.min(nx - 1, Math.ceil((pad.x + m - originX) / gridStep));
      const gy0 = Math.max(0, Math.floor((pad.y - m - originY) / gridStep));
      const gy1 = Math.min(ny - 1, Math.ceil((pad.y + m - originY) / gridStep));
      for (let gy = gy0; gy <= gy1; gy++) {
        const wy = originY + gy * gridStep;
        for (let gx = gx0; gx <= gx1; gx++) {
          const wx = originX + gx * gridStep;
          const d = Math.hypot(wx - pad.x, wy - pad.y);
          const cell = gy * nx + gx;
          if (d < blockR) {
            staticBlock[cell] = 1;
            staticBlock[area + cell] = 1;
          }
          if (d < viaBlockR) {
            viaBlock[cell] = 1;
          }
        }
      }
      continue;
    }

    const netId = pad.netId;
    const gx0 = Math.max(0, Math.floor((ip.bounds.minX - trackHaloMargin - originX) / gridStep));
    const gx1 = Math.min(
      nx - 1,
      Math.ceil((ip.bounds.maxX + trackHaloMargin - originX) / gridStep),
    );
    const gy0 = Math.max(0, Math.floor((ip.bounds.minY - trackHaloMargin - originY) / gridStep));
    const gy1 = Math.min(
      ny - 1,
      Math.ceil((ip.bounds.maxY + trackHaloMargin - originY) / gridStep),
    );
    const touchesF = padTouchesLayer(pad, 'F.Cu');
    const touchesB = padTouchesLayer(pad, 'B.Cu');

    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = originY + gy * gridStep;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = originX + gx * gridStep;
        const dPad = distancePointToPad({ x: wx, y: wy }, pad);
        const cell = gy * nx + gx;
        if (dPad <= 0.01) {
          if (netId > 0) {
            if (touchesF) paintCopperCell(cell, netId);
            if (touchesB) paintCopperCell(area + cell, netId);
          } else {
            if (touchesF) staticBlock[cell] = 1;
            if (touchesB) staticBlock[area + cell] = 1;
          }
        } else if (dPad < trackHaloMargin) {
          if (netId > 0) {
            if (touchesF) paintHaloCell(cell, netId);
            if (touchesB) paintHaloCell(area + cell, netId);
          } else {
            if (touchesF) staticBlock[cell] = 1;
            if (touchesB) staticBlock[area + cell] = 1;
          }
        }
      }
    }
  }

  // --- 3. Continuous Exact Clearance Verifier (Zero-Short Guarantee) ---
  const tracks: PcbTrack[] = [];
  const vias: PcbVia[] = [];
  const trackHashes: [SpatialHash<PcbTrack>, SpatialHash<PcbTrack>] = [
    new SpatialHash<PcbTrack>(5.0),
    new SpatialHash<PcbTrack>(5.0),
  ];
  const viaHash = new SpatialHash<PcbVia>(5.0);

  const isSegmentClear = (
    start: Point2D,
    end: Point2D,
    layerIdx: 0 | 1,
    widthMm: number,
    netId: number,
  ): boolean => {
    const hw = widthMm / 2;
    const layer = LAYER_NAMES[layerIdx];
    const reqEdge = MIN_EDGE_CLEARANCE_MM + EDGE_SAFETY_MM + hw;
    const reqClear = clearanceMm + CLEARANCE_SAFETY_MM;
    const reqHole = MIN_HOLE_CLEARANCE_MM + HOLE_SAFETY_MM + hw;

    if (!pointInPolygon(start, outlinePoly) || !pointInPolygon(end, outlinePoly)) return false;
    if (distanceSegmentToPolygonBoundary(start, end, outlinePoly) < reqEdge) return false;

    const minX = Math.min(start.x, end.x) - hw;
    const maxX = Math.max(start.x, end.x) + hw;
    const minY = Math.min(start.y, end.y) - hw;
    const maxY = Math.max(start.y, end.y) + hw;

    for (const { kz, bbox } of keepoutEntries) {
      if (!kz.disallowTracks) continue;
      if (!kz.layers.includes(layer) && !kz.layers.includes('*.Cu')) continue;
      if (maxX < bbox.minX || minX > bbox.maxX || maxY < bbox.minY || minY > bbox.maxY) continue;
      if (
        segmentIntersectsOrInsidePolygon(start, end, kz.polygon) ||
        distanceSegmentToPolygonBoundary(start, end, kz.polygon) < hw + CLEARANCE_SAFETY_MM
      ) {
        return false;
      }
    }

    const searchPad = Math.max(reqClear, MIN_HOLE_CLEARANCE_MM + HOLE_SAFETY_MM) + hw;
    const nearbyPads = padHash.query(
      minX - searchPad,
      minY - searchPad,
      maxX + searchPad,
      maxY + searchPad,
    );
    for (const ip of nearbyPads) {
      if (ip.pad.type === 'np_thru_hole') {
        if (distanceSegmentToPadDrill(start, end, ip.pad) < reqHole) return false;
        continue;
      }
      if (ip.pad.netId === netId) continue;
      if (padTouchesLayer(ip.pad, layer)) {
        if (distanceSegmentToPad(start, end, ip.pad) < hw + reqClear) return false;
      }
      if (ip.pad.type === 'thru_hole' && ip.pad.drill !== undefined) {
        if (distanceSegmentToPadDrill(start, end, ip.pad) < reqHole) return false;
      }
    }

    const nearbyTracks = trackHashes[layerIdx].query(
      minX - reqClear - 1.0,
      minY - reqClear - 1.0,
      maxX + reqClear + 1.0,
      maxY + reqClear + 1.0,
    );
    for (const other of nearbyTracks) {
      if (other.netId === netId) continue;
      if (
        segmentToSegmentDistance(start, end, other.start, other.end) <
        hw + other.widthMm / 2 + reqClear
      ) {
        return false;
      }
    }

    const nearbyVias = viaHash.query(
      minX - viaDiaMm - reqClear,
      minY - viaDiaMm - reqClear,
      maxX + viaDiaMm + reqClear,
      maxY + viaDiaMm + reqClear,
    );
    for (const via of nearbyVias) {
      if (via.netId === netId) continue;
      if (pointToSegmentDistance(via, start, end) < hw + via.diameterMm / 2 + reqClear) {
        return false;
      }
    }

    return true;
  };

  const isViaClear = (x: number, y: number, netId: number): boolean => {
    const pt = { x, y };
    const reqEdge = MIN_EDGE_CLEARANCE_MM + EDGE_SAFETY_MM + viaRadiusMm;
    const reqClear = clearanceMm + CLEARANCE_SAFETY_MM;
    const reqHole = MIN_HOLE_CLEARANCE_MM + HOLE_SAFETY_MM + viaDrillMm / 2;

    if (!pointInPolygon(pt, outlinePoly)) return false;
    if (distancePointToPolygonBoundary(pt, outlinePoly) < reqEdge) return false;

    for (const { kz, bbox } of keepoutEntries) {
      if (!kz.disallowVias) continue;
      if (
        !kz.layers.includes('F.Cu') &&
        !kz.layers.includes('B.Cu') &&
        !kz.layers.includes('*.Cu')
      ) {
        continue;
      }
      if (
        x + viaRadiusMm < bbox.minX ||
        x - viaRadiusMm > bbox.maxX ||
        y + viaRadiusMm < bbox.minY ||
        y - viaRadiusMm > bbox.maxY
      ) {
        continue;
      }
      if (
        pointInPolygon(pt, kz.polygon) ||
        distancePointToPolygonBoundary(pt, kz.polygon) < viaRadiusMm + CLEARANCE_SAFETY_MM
      ) {
        return false;
      }
    }

    const searchPad = viaRadiusMm + Math.max(reqClear, MIN_HOLE_CLEARANCE_MM + HOLE_SAFETY_MM);
    const nearbyPads = padHash.query(x - searchPad, y - searchPad, x + searchPad, y + searchPad);
    for (const ip of nearbyPads) {
      if (ip.pad.type === 'np_thru_hole') {
        if (distancePointToPadDrill(pt, ip.pad) < reqHole) return false;
        continue;
      }
      if (ip.pad.netId === netId) continue;
      if (distancePointToPad(pt, ip.pad) < viaRadiusMm + reqClear) return false;
    }

    for (let li = 0 as 0 | 1; li <= 1; li = (li + 1) as 0 | 1) {
      const nearbyTracks = trackHashes[li].query(
        x - viaRadiusMm - reqClear - 1.0,
        y - viaRadiusMm - reqClear - 1.0,
        x + viaRadiusMm + reqClear + 1.0,
        y + viaRadiusMm + reqClear + 1.0,
      );
      for (const tr of nearbyTracks) {
        if (tr.netId === netId) continue;
        if (
          pointToSegmentDistance(pt, tr.start, tr.end) <
          viaRadiusMm + tr.widthMm / 2 + reqClear
        ) {
          return false;
        }
      }
    }

    const nearbyVias = viaHash.query(
      x - viaDiaMm - reqClear - 0.5,
      y - viaDiaMm - reqClear - 0.5,
      x + viaDiaMm + reqClear + 0.5,
      y + viaDiaMm + reqClear + 0.5,
    );
    for (const other of nearbyVias) {
      if (other.netId === netId) continue;
      if (Math.hypot(x - other.x, y - other.y) < viaRadiusMm + other.diameterMm / 2 + reqClear) {
        return false;
      }
    }

    return true;
  };

  const paintCommittedSegment = (
    start: Point2D,
    end: Point2D,
    layerIdx: 0 | 1,
    widthMm: number,
    netId: number,
  ): void => {
    const hw = widthMm / 2;
    const haloR = hw + clearanceMm + CLEARANCE_SAFETY_MM;
    const gx0 = Math.max(0, Math.floor((Math.min(start.x, end.x) - haloR - originX) / gridStep));
    const gx1 = Math.min(
      nx - 1,
      Math.ceil((Math.max(start.x, end.x) + haloR - originX) / gridStep),
    );
    const gy0 = Math.max(0, Math.floor((Math.min(start.y, end.y) - haloR - originY) / gridStep));
    const gy1 = Math.min(
      ny - 1,
      Math.ceil((Math.max(start.y, end.y) + haloR - originY) / gridStep),
    );
    const base = layerIdx * area;
    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = originY + gy * gridStep;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = originX + gx * gridStep;
        const d = pointToSegmentDistance({ x: wx, y: wy }, start, end);
        const idx = base + gy * nx + gx;
        if (d <= hw + gridStep * 0.15) {
          paintCopperCell(idx, netId);
        } else if (d < haloR) {
          paintHaloCell(idx, netId);
        }
      }
    }
  };

  const paintCommittedVia = (x: number, y: number, netId: number): void => {
    const haloR = viaRadiusMm + clearanceMm + CLEARANCE_SAFETY_MM;
    const gx0 = Math.max(0, Math.floor((x - haloR - originX) / gridStep));
    const gx1 = Math.min(nx - 1, Math.ceil((x + haloR - originX) / gridStep));
    const gy0 = Math.max(0, Math.floor((y - haloR - originY) / gridStep));
    const gy1 = Math.min(ny - 1, Math.ceil((y + haloR - originY) / gridStep));
    for (let gy = gy0; gy <= gy1; gy++) {
      const wy = originY + gy * gridStep;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = originX + gx * gridStep;
        const d = Math.hypot(wx - x, wy - y);
        const cell = gy * nx + gx;
        if (d <= viaRadiusMm + gridStep * 0.15) {
          paintCopperCell(cell, netId);
          paintCopperCell(area + cell, netId);
        } else if (d < haloR) {
          paintHaloCell(cell, netId);
          paintHaloCell(area + cell, netId);
        }
      }
    }
  };

  const commitSegmentsAndVias = (
    netId: number,
    netName: string,
    widthMm: number,
    segs: ReadonlyArray<{ start: Point2D; end: Point2D; layer: 0 | 1 }>,
    viaPts: readonly Point2D[],
  ): void => {
    for (const seg of segs) {
      const dx = seg.end.x - seg.start.x;
      const dy = seg.end.y - seg.start.y;
      if (dx * dx + dy * dy < 1e-6) continue;
      const track: PcbTrack = {
        id: `trk-${String(tracks.length + 1).padStart(5, '0')}`,
        netId,
        netName,
        layer: LAYER_NAMES[seg.layer],
        widthMm,
        start: { x: roundCoord(seg.start.x, 4), y: roundCoord(seg.start.y, 4) },
        end: { x: roundCoord(seg.end.x, 4), y: roundCoord(seg.end.y, 4) },
      };
      tracks.push(track);
      const hw = widthMm / 2;
      trackHashes[seg.layer].insert(
        Math.min(track.start.x, track.end.x) - hw,
        Math.min(track.start.y, track.end.y) - hw,
        Math.max(track.start.x, track.end.x) + hw,
        Math.max(track.start.y, track.end.y) + hw,
        track,
      );
      paintCommittedSegment(track.start, track.end, seg.layer, widthMm, netId);
    }

    for (const vp of viaPts) {
      const via: PcbVia = {
        id: `via-${String(vias.length + 1).padStart(5, '0')}`,
        netId,
        netName,
        x: roundCoord(vp.x, 4),
        y: roundCoord(vp.y, 4),
        diameterMm: viaDiaMm,
        drillMm: viaDrillMm,
        layers: ['F.Cu', 'B.Cu'],
      };
      vias.push(via);
      viaHash.insert(
        via.x - viaRadiusMm,
        via.y - viaRadiusMm,
        via.x + viaRadiusMm,
        via.y + viaRadiusMm,
        via,
      );
      paintCommittedVia(via.x, via.y, netId);
    }
  };

  // --- 4. Direct / 1-Bend Fast Path ---
  const tryDirectPath = (
    fromPad: PcbPad,
    toPad: PcbPad,
    netId: number,
    netName: string,
    widthMm: number,
  ): boolean => {
    const a: Point2D = { x: fromPad.x, y: fromPad.y };
    const b: Point2D = { x: toPad.x, y: toPad.y };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4) return true;
    // Skip straight-line fast path for long nets so they use layer-separated A* instead of
    // slashing diagonally across the board and trapping nearby pads.
    if (dist > 22) return false;

    const layers: Array<0 | 1> = [];
    if (padTouchesLayer(fromPad, 'F.Cu') && padTouchesLayer(toPad, 'F.Cu')) layers.push(0);
    if (padTouchesLayer(fromPad, 'B.Cu') && padTouchesLayer(toPad, 'B.Cu')) layers.push(1);

    // Prefer B.Cu for short local switch-to-diode traces so F.Cu stays clean for matrix buses,
    // and prefer F.Cu for row traces or B.Cu for col traces.
    if (netName.startsWith('SW_D_') && layers.includes(1) && layers[0] !== 1) {
      layers.reverse();
    } else if (netName.startsWith('COL_') && layers.includes(1) && layers[0] !== 1) {
      layers.reverse();
    }

    for (const li of layers) {
      if (isSegmentClear(a, b, li, widthMm, netId)) {
        commitSegmentsAndVias(netId, netName, widthMm, [{ start: a, end: b, layer: li }], []);
        return true;
      }
    }

    // Try tidy 45-degree dogleg or orthogonal L-bend for short connections (<= 22 mm).
    if (dist <= 22) {
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);
      const diag = Math.min(adx, ady);
      const sx = Math.sign(dx);
      const sy = Math.sign(dy);
      const corners: Point2D[] = [
        { x: roundCoord(a.x + sx * diag, 4), y: roundCoord(a.y + sy * diag, 4) },
        { x: roundCoord(b.x - sx * diag, 4), y: roundCoord(b.y - sy * diag, 4) },
        { x: a.x, y: b.y },
        { x: b.x, y: a.y },
      ];
      for (const li of layers) {
        for (const c of corners) {
          if (
            isSegmentClear(a, c, li, widthMm, netId) &&
            isSegmentClear(c, b, li, widthMm, netId)
          ) {
            commitSegmentsAndVias(
              netId,
              netName,
              widthMm,
              [
                { start: a, end: c, layer: li },
                { start: c, end: b, layer: li },
              ],
              [],
            );
            return true;
          }
        }
      }
    }

    return false;
  };

  // --- 5. Generation-Stamped 2-Layer Grid A* Router ---
  const seenStamp = new Uint32Array(totalCells);
  const closedStamp = new Uint32Array(totalCells);
  const targetStamp = new Uint32Array(totalCells);
  const tempBlockStamp = new Uint32Array(totalCells);
  const tempViaBlockStamp = new Uint32Array(area);
  const gScore = new Float32Array(totalCells);
  const parent = new Int32Array(totalCells);
  const heap = new MinHeap(2048);
  let stamp = 0;
  let edgeRejectStamp = 0;

  const collectPadGridCandidates = (
    pad: PcbPad,
    netId: number,
  ): Array<{ gx: number; gy: number; layer: 0 | 1 }> => {
    const out: Array<{ gx: number; gy: number; layer: 0 | 1 }> = [];
    const seen = new Set<number>();
    const layers: Array<0 | 1> = [];
    if (padTouchesLayer(pad, 'F.Cu')) layers.push(0);
    if (padTouchesLayer(pad, 'B.Cu')) layers.push(1);

    const cx = worldToGridX(pad.x);
    const cy = worldToGridY(pad.y);
    const rad = Math.max(1, Math.ceil(Math.max(pad.width, pad.height) / (2 * gridStep)) + 1);
    for (const li of layers) {
      const centerIdx = li * area + cy * nx + cx;
      if (!seen.has(centerIdx)) {
        seen.add(centerIdx);
        out.push({ gx: cx, gy: cy, layer: li });
      }
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const gx = cx + dx;
          const gy = cy + dy;
          if (gx < 0 || gx >= nx || gy < 0 || gy >= ny) continue;
          const wx = cellToWorldX(gx);
          const wy = cellToWorldY(gy);
          const d = distancePointToPad({ x: wx, y: wy }, pad);
          if (d <= gridStep * 1.15) {
            const idx = li * area + gy * nx + gx;
            if (!seen.has(idx) && staticBlock[idx] === 0) {
              const cn = copperNet[idx] ?? 0;
              if (cn === 0 || cn === netId) {
                seen.add(idx);
                out.push({ gx, gy, layer: li });
              }
            }
          }
        }
      }
    }
    return out;
  };

  const runAStarAttempt = (
    fromPad: PcbPad,
    toPad: PcbPad,
    netId: number,
    netName: string,
    widthMm: number,
    strictHalo: boolean,
    rejectStamp: number,
  ): 'routed' | 'retry' | 'no_path' => {
    stamp += 1;
    const curStamp = stamp;
    heap.clear();

    const startPt: Point2D = { x: fromPad.x, y: fromPad.y };
    const endPt: Point2D = { x: toPad.x, y: toPad.y };
    const goalX = worldToGridX(endPt.x);
    const goalY = worldToGridY(endPt.y);

    const isRow = netName.startsWith('ROW_');
    const isCol = netName.startsWith('COL_');
    const viaCost = 2.8 / gridStep; // encourage clean layer hops over long detours

    const heuristicWeight = strictHalo ? 1.15 : 1.3;
    const edgeMaxIters = strictHalo ? maxIterPerEdge : Math.min(maxIterPerEdge, 12_000);
    const escapeDistSq = (3.0 / gridStep) * (3.0 / gridStep);
    const startGx = worldToGridX(startPt.x);
    const startGy = worldToGridY(startPt.y);

    const isAllowedRelaxed = (idx: number, gxCell: number, gyCell: number): boolean => {
      if (staticBlock[idx] !== 0) return false;
      if (tempBlockStamp[idx] === rejectStamp) return false;
      const cn = copperNet[idx] ?? 0;
      if (cn !== 0 && cn !== netId) return false;
      if (strictHalo) {
        const hn = haloNet[idx] ?? 0;
        return hn === 0 || hn === netId;
      }
      // On relaxed pass, bypass contested halo cells near start/end pads for fine-pitch escape
      // while avoiding illegal crossings across the rest of the board.
      const hn = haloNet[idx] ?? 0;
      if (hn === 0 || hn === netId) return true;
      const dStartSq =
        (gxCell - startGx) * (gxCell - startGx) + (gyCell - startGy) * (gyCell - startGy);
      const dGoalSq = (gxCell - goalX) * (gxCell - goalX) + (gyCell - goalY) * (gyCell - goalY);
      return dStartSq <= escapeDistSq || dGoalSq <= escapeDistSq;
    };

    const targetCells = collectPadGridCandidates(toPad, netId);
    if (targetCells.length === 0) return 'no_path';
    for (const tc of targetCells) {
      targetStamp[tc.layer * area + tc.gy * nx + tc.gx] = curStamp;
    }

    const startCells = collectPadGridCandidates(fromPad, netId);
    for (const sc of startCells) {
      const idx = sc.layer * area + sc.gy * nx + sc.gx;
      if (tempBlockStamp[idx] === rejectStamp) continue;
      const sx = cellToWorldX(sc.gx);
      const sy = cellToWorldY(sc.gy);
      if (!isSegmentClear(startPt, { x: sx, y: sy }, sc.layer, widthMm, netId)) continue;
      if (targetStamp[idx] === curStamp) {
        if (isSegmentClear(startPt, endPt, sc.layer, widthMm, netId)) {
          commitSegmentsAndVias(
            netId,
            netName,
            widthMm,
            [{ start: startPt, end: endPt, layer: sc.layer }],
            [],
          );
          return 'routed';
        }
      }
      const stubCost = Math.hypot(sx - startPt.x, sy - startPt.y) / gridStep;
      if (seenStamp[idx] !== curStamp || stubCost < (gScore[idx] ?? Number.POSITIVE_INFINITY)) {
        seenStamp[idx] = curStamp;
        gScore[idx] = stubCost;
        parent[idx] = -1;
        const h = Math.hypot(sc.gx - goalX, sc.gy - goalY);
        heap.push(idx, stubCost + h * heuristicWeight);
      }
    }

    let foundIdx = -1;
    let iters = 0;

    while (heap.size > 0 && iters < edgeMaxIters) {
      iters += 1;
      const curIdx = heap.pop();
      if (closedStamp[curIdx] === curStamp) continue;
      closedStamp[curIdx] = curStamp;

      if (targetStamp[curIdx] === curStamp) {
        foundIdx = curIdx;
        break;
      }

      const layer: 0 | 1 = curIdx >= area ? 1 : 0;
      const cell = layer === 1 ? curIdx - area : curIdx;
      const gy = Math.floor(cell / nx);
      const gx = cell - gy * nx;
      const curG = gScore[curIdx] ?? 0;

      // Expand 8 planar neighbors.
      for (const [dx, dy, dist] of DIRS_8) {
        const ngx = gx + dx;
        const ngy = gy + dy;
        if (ngx < 0 || ngx >= nx || ngy < 0 || ngy >= ny) continue;
        const nIdx = layer * area + ngy * nx + ngx;
        if (closedStamp[nIdx] === curStamp) continue;

        const isGoal = targetStamp[nIdx] === curStamp;
        if (!isGoal && !isAllowedRelaxed(nIdx, ngx, ngy)) continue;

        // Avoid X-corner diagonal crossing through opposing copper cells.
        if (dx !== 0 && dy !== 0) {
          const adj1 = layer * area + gy * nx + ngx;
          const adj2 = layer * area + ngy * nx + gx;
          if (!isAllowedRelaxed(adj1, ngx, gy) && !isAllowedRelaxed(adj2, gx, ngy)) {
            continue;
          }
        }

        // Soft directional layer preference (orthogonal matrix separation).
        let dirMult = 1.0;
        if (isRow) {
          if (layer === 0 && dy === 0) dirMult = 0.96;
          else if (layer === 0) dirMult = 1.15;
          else if (dx === 0) dirMult = 1.1;
          else dirMult = 1.32;
        } else if (isCol) {
          if (layer === 1 && dx === 0) dirMult = 0.96;
          else if (layer === 1) dirMult = 1.15;
          else if (dy === 0) dirMult = 1.1;
          else dirMult = 1.32;
        } else {
          dirMult = layer === 0 ? 1.0 : 1.06;
        }

        const tentativeG = curG + dist * dirMult;
        if (
          seenStamp[nIdx] !== curStamp ||
          tentativeG < (gScore[nIdx] ?? Number.POSITIVE_INFINITY)
        ) {
          seenStamp[nIdx] = curStamp;
          gScore[nIdx] = tentativeG;
          parent[nIdx] = curIdx;
          const h = Math.hypot(ngx - goalX, ngy - goalY);
          heap.push(nIdx, tentativeG + h * heuristicWeight);
        }
      }

      // Expand via transition to the opposite copper layer.
      if (viaBlock[cell] === 0 && tempViaBlockStamp[cell] !== rejectStamp) {
        const otherLayer: 0 | 1 = layer === 0 ? 1 : 0;
        const otherIdx = otherLayer * area + cell;
        if (
          closedStamp[otherIdx] !== curStamp &&
          (isAllowedRelaxed(otherIdx, gx, gy) || targetStamp[otherIdx] === curStamp)
        ) {
          const tentativeG = curG + viaCost;
          if (
            seenStamp[otherIdx] !== curStamp ||
            tentativeG < (gScore[otherIdx] ?? Number.POSITIVE_INFINITY)
          ) {
            seenStamp[otherIdx] = curStamp;
            gScore[otherIdx] = tentativeG;
            parent[otherIdx] = curIdx;
            const h = Math.hypot(gx - goalX, gy - goalY);
            heap.push(otherIdx, tentativeG + h * heuristicWeight);
          }
        }
      }
    }

    if (foundIdx < 0) return 'no_path';

    // Reconstruct grid path (start -> goal).
    const rawPath: Array<{ x: number; y: number; layer: 0 | 1 }> = [];
    let cursor = foundIdx;
    while (cursor >= 0) {
      const layer: 0 | 1 = cursor >= area ? 1 : 0;
      const cell = layer === 1 ? cursor - area : cursor;
      const gy = Math.floor(cell / nx);
      const gx = cell - gy * nx;
      rawPath.push({ x: cellToWorldX(gx), y: cellToWorldY(gy), layer });
      cursor = parent[cursor] ?? -1;
    }
    rawPath.reverse();
    if (rawPath.length === 0) return 'no_path';

    const first = rawPath[0];
    const last = rawPath[rawPath.length - 1];
    if (!first || !last) return 'no_path';

    // Collect via coordinates where consecutive points swap copper layers.
    const viaPts: Point2D[] = [];
    for (let i = 0; i < rawPath.length - 1; i++) {
      const a = rawPath[i];
      const b = rawPath[i + 1];
      if (a && b && a.layer !== b.layer) {
        viaPts.push({ x: a.x, y: a.y });
      }
    }

    // Simplify collinear segments and prepend/append exact pad center stubs.
    const simplified = simplifyCollinearPath(rawPath);
    const finalSegs: Array<{ start: Point2D; end: Point2D; layer: 0 | 1 }> = [
      { start: startPt, end: { x: first.x, y: first.y }, layer: first.layer },
      ...simplified,
      { start: { x: last.x, y: last.y }, end: endPt, layer: last.layer },
    ];

    // Drop degenerate zero-length stubs.
    const nonEmptySegs = finalSegs.filter((s) => {
      const dx = s.end.x - s.start.x;
      const dy = s.end.y - s.start.y;
      return dx * dx + dy * dy >= 1e-6;
    });

    // Final exact continuous safety check before committing (guarantees zero shorts!).
    // If a quantized segment or via grazes an obstacle, stamp just that offending cell
    // so the retry loop immediately routes cleanly around it!
    for (const seg of nonEmptySegs) {
      if (!isSegmentClear(seg.start, seg.end, seg.layer, widthMm, netId)) {
        const steps = Math.max(
          1,
          Math.ceil(Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y) / gridStep),
        );
        let stampedAny = false;
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const px = seg.start.x + (seg.end.x - seg.start.x) * t;
          const py = seg.start.y + (seg.end.y - seg.start.y) * t;
          const gx = worldToGridX(px);
          const gy = worldToGridY(py);
          const segSubStart =
            k === 0
              ? seg.start
              : {
                  x: seg.start.x + ((seg.end.x - seg.start.x) * Math.max(0, k - 1)) / steps,
                  y: seg.start.y + ((seg.end.y - seg.start.y) * Math.max(0, k - 1)) / steps,
                };
          const segSubEnd = { x: px, y: py };
          if (!isSegmentClear(segSubStart, segSubEnd, seg.layer, widthMm, netId)) {
            const idx = seg.layer * area + gy * nx + gx;
            if (tempBlockStamp[idx] !== rejectStamp) {
              tempBlockStamp[idx] = rejectStamp;
              stampedAny = true;
            }
          }
        }
        return stampedAny ? 'retry' : 'no_path';
      }
    }
    for (const vp of viaPts) {
      if (!isViaClear(vp.x, vp.y, netId)) {
        const gx = worldToGridX(vp.x);
        const gy = worldToGridY(vp.y);
        const cell = gy * nx + gx;
        if (tempViaBlockStamp[cell] === rejectStamp) {
          return 'no_path';
        }
        tempViaBlockStamp[cell] = rejectStamp;
        return 'retry';
      }
    }

    commitSegmentsAndVias(netId, netName, widthMm, nonEmptySegs, viaPts);
    return 'routed';
  };

  const runAStar = (
    fromPad: PcbPad,
    toPad: PcbPad,
    netId: number,
    netName: string,
    widthMm: number,
    strictHalo: boolean,
  ): boolean => {
    edgeRejectStamp += 1;
    const rejectStamp = edgeRejectStamp;
    const maxAttempts = strictHalo ? 12 : 10;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const outcome = runAStarAttempt(
        fromPad,
        toPad,
        netId,
        netName,
        widthMm,
        strictHalo,
        rejectStamp,
      );
      if (outcome === 'routed') return true;
      if (outcome === 'no_path') return false;
    }
    return false;
  };

  // --- 6. Sort Edges Deterministically & Route ---
  const edgesToRoute = design.ratsnest
    .filter((edge) => routeGround || edge.netName !== 'GND')
    .sort((a, b) => {
      const netA = netMetaMap.get(a.netId);
      const netB = netMetaMap.get(b.netId);
      const prioA = getNetPriority(a.netName, netA?.isPower ?? false);
      const prioB = getNetPriority(b.netName, netB?.isPower ?? false);
      if (prioA !== prioB) return prioA - prioB;
      if (a.lengthMm !== b.lengthMm) return a.lengthMm - b.lengthMm;
      if (a.netName !== b.netName) return a.netName.localeCompare(b.netName);
      if (a.fromRef !== b.fromRef) return a.fromRef.localeCompare(b.fromRef);
      if (a.fromPad !== b.fromPad) return a.fromPad.localeCompare(b.fromPad);
      if (a.toRef !== b.toRef) return a.toRef.localeCompare(b.toRef);
      return a.toPad.localeCompare(b.toPad);
    });

  let routedCount = 0;
  let failedCount = 0;
  const totalEdges = edgesToRoute.length;

  for (let i = 0; i < totalEdges; i++) {
    const edge = edgesToRoute[i] as PcbRatsnestEdge;
    const fromIp = padMap.get(`${edge.fromRef}:${edge.fromPad}`);
    const toIp = padMap.get(`${edge.toRef}:${edge.toPad}`);
    if (!fromIp || !toIp) {
      failedCount += 1;
      options.onProgress?.({
        completedEdges: i + 1,
        totalEdges,
        currentNet: edge.netName,
        routedCount,
        failedCount,
      });
      continue;
    }

    const netMeta = netMetaMap.get(edge.netId);
    const preferredWidth = getNetPreferredWidth(
      edge.netName,
      netMeta?.isPower ?? false,
      signalWidthMm,
      powerWidthMm,
    );

    const candidateWidths =
      preferredWidth > signalWidthMm ? [preferredWidth, signalWidthMm] : [preferredWidth];

    let routed = false;
    for (const widthMm of candidateWidths) {
      if (tryDirectPath(fromIp.pad, toIp.pad, edge.netId, edge.netName, widthMm)) {
        routed = true;
        break;
      }
      if (runAStar(fromIp.pad, toIp.pad, edge.netId, edge.netName, widthMm, true)) {
        routed = true;
        break;
      }
      if (runAStar(fromIp.pad, toIp.pad, edge.netId, edge.netName, widthMm, false)) {
        routed = true;
        break;
      }
    }

    if (routed) routedCount += 1;
    else failedCount += 1;

    options.onProgress?.({
      completedEdges: i + 1,
      totalEdges,
      currentNet: edge.netName,
      routedCount,
      failedCount,
    });
  }

  // --- 7. GND Stitching Vias for F.Cu-only SMD GND Pads ---
  if (!routeGround && hasBcuGndZone) {
    const gndZone = design.copperZones.find((z) => z.netName === 'GND' && z.layer === 'B.Cu');
    const gndNet = design.nets.find((n) => n.name === 'GND');
    if (gndZone && gndNet) {
      for (const ip of allPads) {
        if (ip.pad.netId !== gndNet.id) continue;
        if (padTouchesLayer(ip.pad, 'B.Cu')) continue;
        // Try placing a stitching via nearby on F.Cu reaching the B.Cu GND plane.
        const viaCandidates: Point2D[] = [{ x: ip.pad.x, y: ip.pad.y }];
        for (const radius of [1.2, 1.8, 2.4, 3.2]) {
          for (let k = 0; k < 12; k++) {
            const ang = (k / 12) * Math.PI * 2;
            viaCandidates.push({
              x: roundCoord(ip.pad.x + Math.cos(ang) * radius, 3),
              y: roundCoord(ip.pad.y + Math.sin(ang) * radius, 3),
            });
          }
        }
        for (const vp of viaCandidates) {
          if (!pointInPolygon(vp, gndZone.polygon)) continue;
          if (!isViaClear(vp.x, vp.y, gndNet.id)) continue;
          const segs: Array<{ start: Point2D; end: Point2D; layer: 0 | 1 }> = [];
          const dx = vp.x - ip.pad.x;
          const dy = vp.y - ip.pad.y;
          if (dx * dx + dy * dy >= 1e-6) {
            if (!isSegmentClear(ip.pad, vp, 0, signalWidthMm, gndNet.id)) continue;
            segs.push({ start: { x: ip.pad.x, y: ip.pad.y }, end: vp, layer: 0 });
          }
          commitSegmentsAndVias(gndNet.id, gndNet.name, signalWidthMm, segs, [vp]);
          break;
        }
      }
    }
  }

  // --- 8. Final DRC & Summary Stats ---
  const drc = runPcbDrc(design, { tracks, vias });
  const unroutedEdges = computeRemainingRatsnest(design, tracks, vias);
  const totalLengthMm = roundCoord(
    tracks.reduce((sum, t) => sum + Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y), 0),
    2,
  );
  const durationMs = roundCoord(Math.max(0, nowMs() - startTime), 1);

  return {
    tracks,
    vias,
    unroutedEdges,
    drc,
    stats: {
      trackCount: tracks.length,
      viaCount: vias.length,
      totalLengthMm,
      completionPct: drc.completionPct,
      durationMs,
    },
  };
}
