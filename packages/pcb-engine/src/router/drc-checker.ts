import { roundCoord } from '../library/index.js';
import type {
  PcbCopperLayer,
  PcbDesign,
  PcbDrcReport,
  PcbDrcViolation,
  PcbPad,
  PcbRatsnestEdge,
  PcbTrack,
  PcbVia,
} from '../types.js';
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
  UnionFind,
} from './geometry.js';

const MIN_TRACK_WIDTH_MM = 0.127;
const MIN_VIA_DRILL_MM = 0.2;
const MIN_VIA_ANNULAR_MM = 0.1;
const MIN_EDGE_CLEARANCE_MM = 0.3;
const MIN_HOLE_CLEARANCE_MM = 0.25;
const DRC_EPS_MM = 0.01;
const CONNECT_TOL_MM = 0.05;
const MAX_UNROUTED_WARNINGS = 50;

interface IndexedPad {
  ref: string;
  pad: PcbPad;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function viaTouchesLayer(via: PcbVia, layer: PcbCopperLayer): boolean {
  // Standard through-hole vias span from F.Cu to B.Cu (and any inner layers between them).
  const [l0, l1] = via.layers;
  if (l0 === layer || l1 === layer) return true;
  if ((l0 === 'F.Cu' && l1 === 'B.Cu') || (l0 === 'B.Cu' && l1 === 'F.Cu')) {
    return true;
  }
  return false;
}

function viaSharesLayerWith(a: PcbVia, b: PcbVia): boolean {
  const candidates: PcbCopperLayer[] = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];
  for (const layer of candidates) {
    if (viaTouchesLayer(a, layer) && viaTouchesLayer(b, layer)) return true;
  }
  return false;
}

function keepoutAppliesToLayer(layers: readonly string[], layer: PcbCopperLayer): boolean {
  return layers.includes(layer) || layers.includes('*.Cu');
}

function keepoutAppliesToVia(layers: readonly string[], via: PcbVia): boolean {
  if (layers.includes('*.Cu')) return true;
  for (const l of layers) {
    if (
      (l === 'F.Cu' || l === 'B.Cu' || l === 'In1.Cu' || l === 'In2.Cu') &&
      viaTouchesLayer(via, l)
    ) {
      return true;
    }
  }
  return false;
}

function buildPadLookup(design: PcbDesign): IndexedPad[] {
  const items: IndexedPad[] = [];
  for (const comp of design.components) {
    if (!comp.onBoard) continue;
    for (const pad of comp.pads) {
      items.push({
        ref: comp.ref,
        pad,
        bounds: getPadWorldBounds(pad),
      });
    }
  }
  return items;
}

/**
 * Computes remaining unconnected ratsnest edges per net after accounting for routed tracks,
 * vias, and copper pour zones (such as the `B.Cu` `GND` plane).
 */
export function computeRemainingRatsnest(
  design: PcbDesign,
  tracks: readonly PcbTrack[],
  vias: readonly PcbVia[],
): PcbRatsnestEdge[] {
  const padsByNet = new Map<number, IndexedPad[]>();
  for (const comp of design.components) {
    if (!comp.onBoard) continue;
    for (const pad of comp.pads) {
      if (pad.number === '' || pad.netId <= 0) continue;
      const list = padsByNet.get(pad.netId) ?? [];
      list.push({ ref: comp.ref, pad, bounds: getPadWorldBounds(pad) });
      padsByNet.set(pad.netId, list);
    }
  }

  const tracksByNet = new Map<number, PcbTrack[]>();
  for (const t of tracks) {
    if (t.netId <= 0) continue;
    const list = tracksByNet.get(t.netId) ?? [];
    list.push(t);
    tracksByNet.set(t.netId, list);
  }

  const viasByNet = new Map<number, PcbVia[]>();
  for (const v of vias) {
    if (v.netId <= 0) continue;
    const list = viasByNet.get(v.netId) ?? [];
    list.push(v);
    viasByNet.set(v.netId, list);
  }

  const pourLayersByNet = new Map<number, Set<PcbCopperLayer>>();
  for (const zone of design.copperZones) {
    if (
      zone.layer === 'F.Cu' ||
      zone.layer === 'B.Cu' ||
      zone.layer === 'In1.Cu' ||
      zone.layer === 'In2.Cu'
    ) {
      const set = pourLayersByNet.get(zone.netId) ?? new Set<PcbCopperLayer>();
      set.add(zone.layer);
      pourLayersByNet.set(zone.netId, set);
    }
  }

  const remaining: PcbRatsnestEdge[] = [];

  for (const net of design.nets) {
    const pads = padsByNet.get(net.id);
    if (!pads || pads.length < 2) continue;

    const netTracks = tracksByNet.get(net.id) ?? [];
    const netVias = viasByNet.get(net.id) ?? [];
    const pourLayers = pourLayersByNet.get(net.id);

    // Node layout: [0..P-1] pads, [P..P+T-1] tracks, [P+T..P+T+V-1] vias, optional [zoneNode] per pour layer.
    const P = pads.length;
    const T = netTracks.length;
    const V = netVias.length;
    const zoneLayerList = pourLayers ? [...pourLayers] : [];
    const Z = zoneLayerList.length;
    const uf = new UnionFind(P + T + V + Z);

    // Connect tracks to pads they touch on a shared copper layer.
    for (let ti = 0; ti < T; ti++) {
      const tr = netTracks[ti];
      if (!tr) continue;
      const tMinX = Math.min(tr.start.x, tr.end.x) - tr.widthMm / 2 - CONNECT_TOL_MM;
      const tMaxX = Math.max(tr.start.x, tr.end.x) + tr.widthMm / 2 + CONNECT_TOL_MM;
      const tMinY = Math.min(tr.start.y, tr.end.y) - tr.widthMm / 2 - CONNECT_TOL_MM;
      const tMaxY = Math.max(tr.start.y, tr.end.y) + tr.widthMm / 2 + CONNECT_TOL_MM;

      for (let pi = 0; pi < P; pi++) {
        const ip = pads[pi];
        if (!ip || !padTouchesLayer(ip.pad, tr.layer)) continue;
        if (
          ip.bounds.maxX < tMinX ||
          ip.bounds.minX > tMaxX ||
          ip.bounds.maxY < tMinY ||
          ip.bounds.minY > tMaxY
        ) {
          continue;
        }
        if (distanceSegmentToPad(tr.start, tr.end, ip.pad) <= tr.widthMm / 2 + CONNECT_TOL_MM) {
          uf.union(pi, P + ti);
        }
      }
    }

    // Connect touching same-net tracks on the same layer.
    for (let i = 0; i < T; i++) {
      const a = netTracks[i];
      if (!a) continue;
      const aMinX = Math.min(a.start.x, a.end.x) - a.widthMm / 2 - CONNECT_TOL_MM;
      const aMaxX = Math.max(a.start.x, a.end.x) + a.widthMm / 2 + CONNECT_TOL_MM;
      const aMinY = Math.min(a.start.y, a.end.y) - a.widthMm / 2 - CONNECT_TOL_MM;
      const aMaxY = Math.max(a.start.y, a.end.y) + a.widthMm / 2 + CONNECT_TOL_MM;
      for (let j = i + 1; j < T; j++) {
        const b = netTracks[j];
        if (!b || a.layer !== b.layer) continue;
        const bMinX = Math.min(b.start.x, b.end.x) - b.widthMm / 2 - CONNECT_TOL_MM;
        const bMaxX = Math.max(b.start.x, b.end.x) + b.widthMm / 2 + CONNECT_TOL_MM;
        const bMinY = Math.min(b.start.y, b.end.y) - b.widthMm / 2 - CONNECT_TOL_MM;
        const bMaxY = Math.max(b.start.y, b.end.y) + b.widthMm / 2 + CONNECT_TOL_MM;
        if (aMaxX < bMinX || aMinX > bMaxX || aMaxY < bMinY || aMinY > bMaxY) continue;
        if (
          segmentToSegmentDistance(a.start, a.end, b.start, b.end) <=
          (a.widthMm + b.widthMm) / 2 + CONNECT_TOL_MM
        ) {
          uf.union(P + i, P + j);
        }
      }
    }

    // Connect vias to touching pads, tracks, and other vias.
    for (let vi = 0; vi < V; vi++) {
      const via = netVias[vi];
      if (!via) continue;
      const r = via.diameterMm / 2;
      for (let pi = 0; pi < P; pi++) {
        const ip = pads[pi];
        if (!ip) continue;
        const sharesLayer =
          (padTouchesLayer(ip.pad, 'F.Cu') && viaTouchesLayer(via, 'F.Cu')) ||
          (padTouchesLayer(ip.pad, 'B.Cu') && viaTouchesLayer(via, 'B.Cu')) ||
          (padTouchesLayer(ip.pad, 'In1.Cu') && viaTouchesLayer(via, 'In1.Cu')) ||
          (padTouchesLayer(ip.pad, 'In2.Cu') && viaTouchesLayer(via, 'In2.Cu'));
        if (!sharesLayer) continue;
        if (distancePointToPad(via, ip.pad) <= r + CONNECT_TOL_MM) {
          uf.union(pi, P + T + vi);
        }
      }
      for (let ti = 0; ti < T; ti++) {
        const tr = netTracks[ti];
        if (!tr || !viaTouchesLayer(via, tr.layer)) continue;
        if (pointToSegmentDistance(via, tr.start, tr.end) <= r + tr.widthMm / 2 + CONNECT_TOL_MM) {
          uf.union(P + ti, P + T + vi);
        }
      }
      for (let vj = vi + 1; vj < V; vj++) {
        const other = netVias[vj];
        if (!other || !viaSharesLayerWith(via, other)) continue;
        if (
          Math.hypot(via.x - other.x, via.y - other.y) <=
          r + other.diameterMm / 2 + CONNECT_TOL_MM
        ) {
          uf.union(P + T + vi, P + T + vj);
        }
      }
    }

    // Connect pads/vias on a copper pour layer to the pour zone node (outside disallowCopperPour keepouts).
    for (let zi = 0; zi < Z; zi++) {
      const layer = zoneLayerList[zi];
      if (!layer) continue;
      const zoneNode = P + T + V + zi;
      const zone = design.copperZones.find((z) => z.netId === net.id && z.layer === layer);
      if (!zone) continue;

      const blockedByPourKeepout = (x: number, y: number): boolean => {
        for (const kz of design.keepoutZones) {
          if (kz.disallowCopperPour && keepoutAppliesToLayer(kz.layers, layer)) {
            if (pointInPolygon({ x, y }, kz.polygon)) return true;
          }
        }
        return false;
      };

      for (let pi = 0; pi < P; pi++) {
        const ip = pads[pi];
        if (!ip || !padTouchesLayer(ip.pad, layer)) continue;
        if (pointInPolygon(ip.pad, zone.polygon) && !blockedByPourKeepout(ip.pad.x, ip.pad.y)) {
          uf.union(pi, zoneNode);
        }
      }
      for (let vi = 0; vi < V; vi++) {
        const via = netVias[vi];
        if (!via || !viaTouchesLayer(via, layer)) continue;
        if (pointInPolygon(via, zone.polygon) && !blockedByPourKeepout(via.x, via.y)) {
          uf.union(P + T + vi, zoneNode);
        }
      }
    }

    // Group pads by connected component root.
    const compMap = new Map<number, IndexedPad[]>();
    for (let pi = 0; pi < P; pi++) {
      const ip = pads[pi];
      if (!ip) continue;
      const root = uf.find(pi);
      const list = compMap.get(root) ?? [];
      list.push(ip);
      compMap.set(root, list);
    }

    const components = [...compMap.values()];
    if (components.length <= 1) continue;

    // Connect disconnected components via Prim's MST between closest pad pairs.
    const inTree = new Set<number>([0]);
    while (inTree.size < components.length) {
      let bestDistSq = Number.POSITIVE_INFINITY;
      let bestToComp = -1;
      let bestA: IndexedPad | undefined;
      let bestB: IndexedPad | undefined;

      for (const ci of inTree) {
        const groupA = components[ci];
        if (!groupA) continue;
        for (let cj = 0; cj < components.length; cj++) {
          if (inTree.has(cj)) continue;
          const groupB = components[cj];
          if (!groupB) continue;
          for (const a of groupA) {
            for (const b of groupB) {
              const dx = b.pad.x - a.pad.x;
              const dy = b.pad.y - a.pad.y;
              const dSq = dx * dx + dy * dy;
              if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestToComp = cj;
                bestA = a;
                bestB = b;
              }
            }
          }
        }
      }

      if (bestToComp < 0 || !bestA || !bestB) break;
      inTree.add(bestToComp);
      remaining.push({
        netId: net.id,
        netName: net.name,
        fromRef: bestA.ref,
        fromPad: bestA.pad.number,
        fromX: bestA.pad.x,
        fromY: bestA.pad.y,
        toRef: bestB.ref,
        toPad: bestB.pad.number,
        toX: bestB.pad.x,
        toY: bestB.pad.y,
        lengthMm: roundCoord(Math.sqrt(bestDistSq), 3),
      });
    }
  }

  return remaining;
}

/**
 * Returns a new `PcbDesign` with routed tracks and vias attached and `ratsnest` updated to
 * only the remaining unconnected pad pairs.
 */
export function applyRoutingToDesign(
  design: PcbDesign,
  routing: { tracks: PcbTrack[]; vias: PcbVia[] },
): PcbDesign {
  const remaining = computeRemainingRatsnest(design, routing.tracks, routing.vias);
  const ratsnestLengthMm = roundCoord(
    remaining.reduce((sum, e) => sum + e.lengthMm, 0),
    2,
  );
  return {
    ...design,
    tracks: [...routing.tracks],
    vias: [...routing.vias],
    ratsnest: remaining,
    stats: {
      ...design.stats,
      ratsnestCount: remaining.length,
      ratsnestLengthMm,
    },
  };
}

/**
 * Runs the embedded geometric PCB Design Rule Check (DRC) matching KiCad 8/9 defaults.
 * Verifies track/via clearances, pad/hole clearances, keepouts, Edge.Cuts containment & clearance,
 * minimum trace width / via drill / annular ring, and connectivity completion.
 */
export function runPcbDrc(
  design: PcbDesign,
  routing?: { tracks: readonly PcbTrack[]; vias: readonly PcbVia[] },
): PcbDrcReport {
  const tracks = routing?.tracks ?? design.tracks ?? [];
  const vias = routing?.vias ?? design.vias ?? [];
  const clearanceMm = design.config.routingRules.clearanceMm;
  const outlinePoly = design.outline.polygon;

  const violations: PcbDrcViolation[] = [];
  let errorCount = 0;
  let warningCount = 0;

  const addViolation = (v: PcbDrcViolation): void => {
    violations.push(v);
    if (v.severity === 'error') errorCount += 1;
    else warningCount += 1;
  };

  // Pre-index keepout bounding boxes.
  const keepoutEntries = design.keepoutZones.map((kz) => ({
    kz,
    bbox: polygonBBox(kz.polygon),
  }));

  // Pre-index board pads into spatial hash for fast clearance checks.
  const indexedPads = buildPadLookup(design);
  const padHash = new SpatialHash<IndexedPad>(5.0);
  for (const ip of indexedPads) {
    padHash.insert(ip.bounds.minX, ip.bounds.minY, ip.bounds.maxX, ip.bounds.maxY, ip);
  }

  // Track spatial hash by layer.
  const trackHashes = new Map<PcbCopperLayer, SpatialHash<PcbTrack>>();
  const getTrackHash = (layer: PcbCopperLayer): SpatialHash<PcbTrack> => {
    let h = trackHashes.get(layer);
    if (!h) {
      h = new SpatialHash<PcbTrack>(5.0);
      trackHashes.set(layer, h);
    }
    return h;
  };

  // --- 1. Check Tracks ---
  const checkedTrackPairs = new Set<string>();
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (!t) continue;
    const hw = t.widthMm / 2;
    const midX = roundCoord((t.start.x + t.end.x) / 2, 2);
    const midY = roundCoord((t.start.y + t.end.y) / 2, 2);

    if (t.widthMm < MIN_TRACK_WIDTH_MM - 0.001) {
      addViolation({
        code: 'TRACK_WIDTH_TOO_SMALL',
        severity: 'error',
        message: `Track ${t.id} width ${t.widthMm} mm is below minimum ${MIN_TRACK_WIDTH_MM} mm.`,
        layer: t.layer,
        x: midX,
        y: midY,
        netNames: [t.netName],
      });
    }

    // Board outline containment & copper-to-edge clearance.
    if (outlinePoly.length >= 3) {
      const startIn = pointInPolygon(t.start, outlinePoly);
      const endIn = pointInPolygon(t.end, outlinePoly);
      if (!startIn || !endIn) {
        addViolation({
          code: 'TRACK_OUTSIDE_BOARD',
          severity: 'error',
          message: `Track ${t.id} (${t.netName}) lies outside Edge.Cuts outline.`,
          layer: t.layer,
          x: midX,
          y: midY,
          netNames: [t.netName],
        });
      } else {
        const edgeDist = distanceSegmentToPolygonBoundary(t.start, t.end, outlinePoly);
        if (edgeDist < MIN_EDGE_CLEARANCE_MM + hw - DRC_EPS_MM) {
          addViolation({
            code: 'TRACK_EDGE_CLEARANCE',
            severity: 'error',
            message: `Track ${t.id} (${t.netName}) edge clearance ${roundCoord(edgeDist - hw, 3)} mm < ${MIN_EDGE_CLEARANCE_MM} mm.`,
            layer: t.layer,
            x: midX,
            y: midY,
            netNames: [t.netName],
          });
        }
      }
    }

    const tMinX = Math.min(t.start.x, t.end.x) - hw;
    const tMaxX = Math.max(t.start.x, t.end.x) + hw;
    const tMinY = Math.min(t.start.y, t.end.y) - hw;
    const tMaxY = Math.max(t.start.y, t.end.y) + hw;

    // Keepout zone checks.
    for (const { kz, bbox } of keepoutEntries) {
      if (!kz.disallowTracks || !keepoutAppliesToLayer(kz.layers, t.layer)) continue;
      if (
        tMaxX < bbox.minX - DRC_EPS_MM ||
        tMinX > bbox.maxX + DRC_EPS_MM ||
        tMaxY < bbox.minY - DRC_EPS_MM ||
        tMinY > bbox.maxY + DRC_EPS_MM
      ) {
        continue;
      }
      if (
        segmentIntersectsOrInsidePolygon(t.start, t.end, kz.polygon) ||
        distanceSegmentToPolygonBoundary(t.start, t.end, kz.polygon) < hw - DRC_EPS_MM
      ) {
        addViolation({
          code: 'TRACK_IN_KEEPOUT',
          severity: 'error',
          message: `Track ${t.id} (${t.netName}) enters keepout zone "${kz.name}".`,
          layer: t.layer,
          x: midX,
          y: midY,
          netNames: [t.netName],
        });
      }
    }

    // Pad & NPTH hole clearance checks.
    const padSearchMargin = Math.max(clearanceMm, MIN_HOLE_CLEARANCE_MM) + hw;
    const nearbyPads = padHash.query(
      tMinX - padSearchMargin,
      tMinY - padSearchMargin,
      tMaxX + padSearchMargin,
      tMaxY + padSearchMargin,
    );
    for (const ip of nearbyPads) {
      if (ip.pad.type === 'np_thru_hole') {
        const dHole = distanceSegmentToPadDrill(t.start, t.end, ip.pad);
        if (dHole < hw + MIN_HOLE_CLEARANCE_MM - DRC_EPS_MM) {
          addViolation({
            code: 'TRACK_HOLE_CLEARANCE',
            severity: 'error',
            message: `Track ${t.id} (${t.netName}) violates NPTH clearance to ${ip.ref} (${roundCoord(dHole - hw, 3)} mm).`,
            layer: t.layer,
            x: midX,
            y: midY,
            netNames: [t.netName],
          });
        }
        continue;
      }

      if (ip.pad.netId === t.netId) continue;

      if (padTouchesLayer(ip.pad, t.layer)) {
        const dPad = distanceSegmentToPad(t.start, t.end, ip.pad);
        if (dPad < hw + clearanceMm - DRC_EPS_MM) {
          const isShort = dPad < hw - DRC_EPS_MM;
          addViolation({
            code: isShort ? 'SHORT_TRACK_PAD' : 'TRACK_PAD_CLEARANCE',
            severity: 'error',
            message: `Track ${t.id} (${t.netName}) too close to pad ${ip.ref}.${ip.pad.number} (${ip.pad.netName || 'unconnected'}): ${roundCoord(dPad - hw, 3)} mm.`,
            layer: t.layer,
            x: midX,
            y: midY,
            netNames: [t.netName, ip.pad.netName].filter((n) => n !== ''),
          });
        }
      }
      if (ip.pad.type === 'thru_hole' && ip.pad.drill !== undefined) {
        const dHole = distanceSegmentToPadDrill(t.start, t.end, ip.pad);
        if (dHole < hw + MIN_HOLE_CLEARANCE_MM - DRC_EPS_MM) {
          addViolation({
            code: 'TRACK_HOLE_CLEARANCE',
            severity: 'error',
            message: `Track ${t.id} (${t.netName}) violates drill clearance to ${ip.ref}.${ip.pad.number} (${ip.pad.netName}).`,
            layer: t.layer,
            x: midX,
            y: midY,
            netNames: [t.netName, ip.pad.netName].filter((n) => n !== ''),
          });
        }
      }
    }

    // Track-to-track clearance on same copper layer.
    const layerHash = getTrackHash(t.layer);
    const nearbyTracks = layerHash.query(
      tMinX - clearanceMm - 1.0,
      tMinY - clearanceMm - 1.0,
      tMaxX + clearanceMm + 1.0,
      tMaxY + clearanceMm + 1.0,
    );
    for (const other of nearbyTracks) {
      if (other.netId === t.netId) continue;
      const pairKey = t.id < other.id ? `${t.id}|${other.id}` : `${other.id}|${t.id}`;
      if (checkedTrackPairs.has(pairKey)) continue;
      checkedTrackPairs.add(pairKey);

      const d = segmentToSegmentDistance(t.start, t.end, other.start, other.end);
      const minRequired = hw + other.widthMm / 2 + clearanceMm;
      if (d < minRequired - DRC_EPS_MM) {
        const isShort = d < hw + other.widthMm / 2 - DRC_EPS_MM;
        addViolation({
          code: isShort ? 'SHORT_TRACK_TRACK' : 'TRACK_CLEARANCE',
          severity: 'error',
          message: `Track ${t.id} (${t.netName}) vs ${other.id} (${other.netName}) on ${t.layer}: gap ${roundCoord(d - hw - other.widthMm / 2, 3)} mm < ${clearanceMm} mm.`,
          layer: t.layer,
          x: midX,
          y: midY,
          netNames: [t.netName, other.netName],
        });
      }
    }

    layerHash.insert(tMinX, tMinY, tMaxX, tMaxY, t);
  }

  // --- 2. Check Vias ---
  const viaHash = new SpatialHash<PcbVia>(5.0);
  for (const via of vias) {
    const r = via.diameterMm / 2;
    const annular = (via.diameterMm - via.drillMm) / 2;

    if (via.drillMm < MIN_VIA_DRILL_MM - 0.001) {
      addViolation({
        code: 'VIA_DRILL_TOO_SMALL',
        severity: 'error',
        message: `Via ${via.id} drill ${via.drillMm} mm is below minimum ${MIN_VIA_DRILL_MM} mm.`,
        x: via.x,
        y: via.y,
        netNames: [via.netName],
      });
    }
    if (annular < MIN_VIA_ANNULAR_MM - 0.001) {
      addViolation({
        code: 'VIA_ANNULAR_RING_TOO_SMALL',
        severity: 'error',
        message: `Via ${via.id} annular ring ${roundCoord(annular, 3)} mm is below minimum ${MIN_VIA_ANNULAR_MM} mm.`,
        x: via.x,
        y: via.y,
        netNames: [via.netName],
      });
    }

    // Board outline check.
    if (outlinePoly.length >= 3) {
      if (!pointInPolygon(via, outlinePoly)) {
        addViolation({
          code: 'VIA_OUTSIDE_BOARD',
          severity: 'error',
          message: `Via ${via.id} (${via.netName}) lies outside Edge.Cuts outline.`,
          x: via.x,
          y: via.y,
          netNames: [via.netName],
        });
      } else {
        const edgeDist = distancePointToPolygonBoundary(via, outlinePoly);
        if (edgeDist < MIN_EDGE_CLEARANCE_MM + r - DRC_EPS_MM) {
          addViolation({
            code: 'VIA_EDGE_CLEARANCE',
            severity: 'error',
            message: `Via ${via.id} (${via.netName}) edge clearance ${roundCoord(edgeDist - r, 3)} mm < ${MIN_EDGE_CLEARANCE_MM} mm.`,
            x: via.x,
            y: via.y,
            netNames: [via.netName],
          });
        }
      }
    }

    // Keepout zone checks.
    for (const { kz, bbox } of keepoutEntries) {
      if (!kz.disallowVias || !keepoutAppliesToVia(kz.layers, via)) continue;
      if (
        via.x + r < bbox.minX - DRC_EPS_MM ||
        via.x - r > bbox.maxX + DRC_EPS_MM ||
        via.y + r < bbox.minY - DRC_EPS_MM ||
        via.y - r > bbox.maxY + DRC_EPS_MM
      ) {
        continue;
      }
      if (
        pointInPolygon(via, kz.polygon) ||
        distancePointToPolygonBoundary(via, kz.polygon) < r - DRC_EPS_MM
      ) {
        addViolation({
          code: 'VIA_IN_KEEPOUT',
          severity: 'error',
          message: `Via ${via.id} (${via.netName}) enters keepout zone "${kz.name}".`,
          x: via.x,
          y: via.y,
          netNames: [via.netName],
        });
      }
    }

    // Via-to-pad / hole clearance.
    const margin = Math.max(clearanceMm, MIN_HOLE_CLEARANCE_MM) + r;
    const nearbyPads = padHash.query(
      via.x - margin,
      via.y - margin,
      via.x + margin,
      via.y + margin,
    );
    for (const ip of nearbyPads) {
      if (ip.pad.type === 'np_thru_hole') {
        const dHole = distancePointToPadDrill(via, ip.pad);
        if (dHole < via.drillMm / 2 + MIN_HOLE_CLEARANCE_MM - DRC_EPS_MM) {
          addViolation({
            code: 'VIA_HOLE_CLEARANCE',
            severity: 'error',
            message: `Via ${via.id} (${via.netName}) violates NPTH clearance to ${ip.ref}.`,
            x: via.x,
            y: via.y,
            netNames: [via.netName],
          });
        }
        continue;
      }
      if (ip.pad.netId === via.netId) continue;
      const dPad = distancePointToPad(via, ip.pad);
      if (dPad < r + clearanceMm - DRC_EPS_MM) {
        addViolation({
          code: dPad < r - DRC_EPS_MM ? 'SHORT_VIA_PAD' : 'VIA_PAD_CLEARANCE',
          severity: 'error',
          message: `Via ${via.id} (${via.netName}) too close to pad ${ip.ref}.${ip.pad.number} (${ip.pad.netName || 'unconnected'}).`,
          x: via.x,
          y: via.y,
          netNames: [via.netName, ip.pad.netName].filter((n) => n !== ''),
        });
      }
    }

    // Via-to-track clearance on shared layers.
    for (const [layer, hash] of trackHashes.entries()) {
      if (!viaTouchesLayer(via, layer)) continue;
      const nearbyTracks = hash.query(
        via.x - r - clearanceMm - 1.0,
        via.y - r - clearanceMm - 1.0,
        via.x + r + clearanceMm + 1.0,
        via.y + r + clearanceMm + 1.0,
      );
      for (const tr of nearbyTracks) {
        if (tr.netId === via.netId) continue;
        const d = pointToSegmentDistance(via, tr.start, tr.end);
        const minReq = r + tr.widthMm / 2 + clearanceMm;
        if (d < minReq - DRC_EPS_MM) {
          addViolation({
            code: d < r + tr.widthMm / 2 - DRC_EPS_MM ? 'SHORT_VIA_TRACK' : 'VIA_TRACK_CLEARANCE',
            severity: 'error',
            message: `Via ${via.id} (${via.netName}) too close to track ${tr.id} (${tr.netName}) on ${layer}.`,
            layer,
            x: via.x,
            y: via.y,
            netNames: [via.netName, tr.netName],
          });
        }
      }
    }

    // Via-to-via clearance.
    const nearbyVias = viaHash.query(
      via.x - via.diameterMm - clearanceMm - 1.0,
      via.y - via.diameterMm - clearanceMm - 1.0,
      via.x + via.diameterMm + clearanceMm + 1.0,
      via.y + via.diameterMm + clearanceMm + 1.0,
    );
    for (const other of nearbyVias) {
      if (other.netId === via.netId || !viaSharesLayerWith(via, other)) continue;
      const d = Math.hypot(via.x - other.x, via.y - other.y);
      const minReq = r + other.diameterMm / 2 + clearanceMm;
      if (d < minReq - DRC_EPS_MM) {
        addViolation({
          code: 'VIA_CLEARANCE',
          severity: 'error',
          message: `Via ${via.id} (${via.netName}) too close to via ${other.id} (${other.netName}).`,
          x: via.x,
          y: via.y,
          netNames: [via.netName, other.netName],
        });
      }
    }

    viaHash.insert(via.x - r, via.y - r, via.x + r, via.y + r, via);
  }

  // --- 3. Connectivity / Unrouted Nets ---
  const remaining = computeRemainingRatsnest(design, tracks, vias);
  const totalOriginalEdges = design.ratsnest.length;
  const unroutedEdgeCount = remaining.length;
  const routedEdgeCount = Math.max(0, totalOriginalEdges - unroutedEdgeCount);
  const completionPct =
    totalOriginalEdges === 0
      ? 100
      : roundCoord(Math.min(100, (routedEdgeCount / totalOriginalEdges) * 100), 1);

  const limit = Math.min(remaining.length, MAX_UNROUTED_WARNINGS);
  for (let i = 0; i < limit; i++) {
    const edge = remaining[i];
    if (!edge) continue;
    addViolation({
      code: 'UNROUTED_NET',
      severity: 'warning',
      message: `Unrouted connection on net "${edge.netName}" (${edge.fromRef}.${edge.fromPad} -> ${edge.toRef}.${edge.toPad}, ${edge.lengthMm} mm).`,
      x: roundCoord((edge.fromX + edge.toX) / 2, 2),
      y: roundCoord((edge.fromY + edge.toY) / 2, 2),
      netNames: [edge.netName],
    });
  }
  if (remaining.length > MAX_UNROUTED_WARNINGS) {
    addViolation({
      code: 'UNROUTED_NET_SUMMARY',
      severity: 'warning',
      message: `${remaining.length - MAX_UNROUTED_WARNINGS} additional unrouted connection(s) omitted.`,
    });
  }

  return {
    passed: errorCount === 0,
    errorCount,
    warningCount,
    violations,
    routedEdgeCount,
    unroutedEdgeCount,
    completionPct,
  };
}
