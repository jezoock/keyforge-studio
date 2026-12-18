import type { HardwarePlanResult, PcbConfig, Point2D } from '@keyforge/core-model';

export type PcbLayerSide = 'F.Cu' | 'B.Cu';

export type PcbComponentBlock =
  'matrix' | 'mcu' | 'power' | 'peripherals' | 'rgb' | 'sbc' | 'mechanical';

export type PcbPadType = 'smd' | 'thru_hole' | 'np_thru_hole';

export type PcbPadShape = 'rect' | 'roundrect' | 'circle' | 'oval';

export interface PcbBoundsMm {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PcbPad {
  /** Pad identifier matching schematic symbol pin number (empty string for mechanical-only NPTH). */
  number: string;
  type: PcbPadType;
  shape: PcbPadShape;
  /** World PCB coordinates in mm (board already translated to boardOriginMm). */
  x: number;
  y: number;
  /** Local pad offset relative to footprint origin (before component rotation/mirror). */
  localX: number;
  localY: number;
  width: number;
  height: number;
  drill?: number;
  roundrectRratio?: number;
  rotationDeg: number;
  layers: string[];
  netId: number;
  netName: string;
}

export interface PcbComponentMetadata {
  ref: string;
  value: string;
  libId: string;
  footprintName: string;
  side: PcbLayerSide;
  x: number;
  y: number;
  rotationDeg: number;
  lcsc?: string;
  mpn?: string;
  block: PcbComponentBlock;
  keyId?: string;
  pads: PcbPad[];
  courtyard: PcbBoundsMm;
  inBom: boolean;
  onBoard: boolean;
  /** Schematic pin -> net name mapping (empty string = explicit no_connect). */
  pinNets: Record<string, string>;
  /** True when the footprint lives only on PCB (e.g. PCB stabilizer mechanical holes). */
  pcbOnly?: boolean;
  /** Optional connector edge-overhang allowance for placement checks. */
  allowEdgeOverhang?: boolean;
}

/** Alias retained for readability across renderer and router packages. */
export type PcbComponent = PcbComponentMetadata;

export interface PcbNet {
  id: number;
  name: string;
  netClass: 'Default' | 'Power';
  isPower: boolean;
  pins: Array<{ ref: string; pad: string }>;
}

export interface PcbRatsnestEdge {
  netId: number;
  netName: string;
  fromRef: string;
  fromPad: string;
  fromX: number;
  fromY: number;
  toRef: string;
  toPad: string;
  toX: number;
  toY: number;
  lengthMm: number;
}

export interface PcbKeepoutZone {
  id: string;
  name: string;
  reason: 'trackpad' | 'trackball' | 'antenna' | 'mounting';
  layers: string[];
  polygon: Point2D[];
  disallowTracks: boolean;
  disallowVias: boolean;
  disallowPads: boolean;
  disallowCopperPour: boolean;
  disallowFootprints: boolean;
}

export interface PcbCopperZone {
  id: string;
  name: string;
  netId: number;
  netName: string;
  layer: string;
  clearanceMm: number;
  minThicknessMm: number;
  polygon: Point2D[];
}

export type PcbOutlineSegment =
  | {
      kind: 'line';
      start: Point2D;
      end: Point2D;
    }
  | {
      kind: 'arc';
      start: Point2D;
      mid: Point2D;
      end: Point2D;
    };

export interface PcbOutline {
  shape: PcbConfig['edgeCutShape'];
  polygon: Point2D[];
  segments: PcbOutlineSegment[];
  bounds: PcbBoundsMm;
  widthMm: number;
  heightMm: number;
}

export interface PcbMountingHole {
  ref: string;
  x: number;
  y: number;
  diameterMm: number;
  footprintName: string;
  source: 'plate-aligned' | 'corner-fallback';
}

export type PcbWarningSeverity = 'info' | 'warning' | 'error';

export interface PcbWarning {
  code: string;
  severity: PcbWarningSeverity;
  message: string;
  ref?: string;
}

export interface PcbStats {
  componentCount: number;
  schematicComponentCount: number;
  pcbFootprintCount: number;
  switchCount: number;
  diodeCount: number;
  stabilizerCount: number;
  ledCount: number;
  netCount: number;
  padCount: number;
  ratsnestCount: number;
  ratsnestLengthMm: number;
  keepoutCount: number;
  copperZoneCount: number;
  mountingHoleCount: number;
  layerCount: 2 | 4;
  boardWidthMm: number;
  boardHeightMm: number;
  boardAreaMm2: number;
}

export type PcbCopperLayer = 'F.Cu' | 'B.Cu' | 'In1.Cu' | 'In2.Cu';

export interface PcbTrack {
  id: string;
  netId: number;
  netName: string;
  layer: PcbCopperLayer;
  widthMm: number;
  start: Point2D;
  end: Point2D;
}

export interface PcbVia {
  id: string;
  netId: number;
  netName: string;
  x: number;
  y: number;
  diameterMm: number;
  drillMm: number;
  layers: [PcbCopperLayer, PcbCopperLayer];
}

export interface PcbDrcViolation {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  layer?: string;
  x?: number;
  y?: number;
  netNames?: string[];
}

export interface PcbDrcReport {
  passed: boolean;
  errorCount: number;
  warningCount: number;
  violations: PcbDrcViolation[];
  routedEdgeCount: number;
  unroutedEdgeCount: number;
  completionPct: number;
}

export interface RoutingProgress {
  completedEdges: number;
  totalEdges: number;
  currentNet: string;
  routedCount: number;
  failedCount: number;
}

export interface RoutingOptions {
  gridStepMm?: number;
  maxIterationsPerEdge?: number;
  routeGround?: boolean;
  onProgress?: (progress: RoutingProgress) => void;
}

export interface RoutingStats {
  trackCount: number;
  viaCount: number;
  totalLengthMm: number;
  completionPct: number;
  durationMs: number;
}

export interface RoutingResult {
  tracks: PcbTrack[];
  vias: PcbVia[];
  unroutedEdges: PcbRatsnestEdge[];
  drc: PcbDrcReport;
  stats: RoutingStats;
}

export interface PcbDesign {
  projectId: string;
  projectSlug: string;
  projectName: string;
  /** World KiCad sheet origin offset (typically (100, 100) mm). */
  boardOriginMm: Point2D;
  /** Offset from KLE layout mm coordinates to KiCad world coordinates. */
  originOffsetMm: Point2D;
  config: PcbConfig;
  hardwarePlan: HardwarePlanResult;
  outline: PcbOutline;
  components: PcbComponentMetadata[];
  nets: PcbNet[];
  ratsnest: PcbRatsnestEdge[];
  keepoutZones: PcbKeepoutZone[];
  copperZones: PcbCopperZone[];
  mountingHoles: PcbMountingHole[];
  powerRails: string[];
  warnings: PcbWarning[];
  stats: PcbStats;
  /** Routed copper track segments (attached by autorouter or Specctra SES import). */
  tracks?: PcbTrack[];
  /** Routed plated through vias (attached by autorouter or Specctra SES import). */
  vias?: PcbVia[];
}

export interface KiCadProjectFiles {
  projectJson: string;
  schematic: string;
  pcb: string;
  design: PcbDesign;
}

export interface KiCadValidationIssue {
  code: string;
  file: 'project' | 'schematic' | 'pcb' | 'cross-check';
  message: string;
}

export interface KiCadValidationReport {
  isValid: boolean;
  errors: KiCadValidationIssue[];
  warnings: KiCadValidationIssue[];
  summary: {
    schematicSymbols: number;
    schematicPowerSymbols: number;
    schematicFloatingPins: number;
    pcbFootprints: number;
    pcbNets: number;
    pcbEdgeCutSegments: number;
    pcbKeepoutZones: number;
    pcbCopperZones: number;
    pcbTracks: number;
    pcbVias: number;
  };
}
