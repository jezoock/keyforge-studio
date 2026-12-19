import type {
  CaseMountStyle,
  CaseProfile,
  HeatSetInsertSize,
  SbcCooling,
  SbcPlacement,
} from '@keyforge/core-model';
import type { Shape3D } from 'replicad';

export type CasePartId =
  | 'bottom-case'
  | 'bottom-case-left'
  | 'bottom-case-right'
  | 'top-case'
  | 'top-case-left'
  | 'top-case-right'
  | 'spacer-frame'
  | 'trackball-cup'
  | 'trackball-ring'
  | 'sbc-access-cover'
  | 'wrist-rest';

export type CasePartRole =
  | 'shell-bottom'
  | 'shell-top'
  | 'spacer'
  | 'trackball-socket'
  | 'trackball-retainer'
  | 'access-cover'
  | 'wrist-rest';

export interface CasePartMesh {
  vertices: Float32Array;
  normals: Float32Array;
  triangles: Uint32Array;
  edgeLines: Float32Array;
  triangleCount: number;
}

export interface CaseBox3D {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

export interface CaseInternalMockup {
  id: string;
  kind:
    | 'pcb'
    | 'plate'
    | 'battery'
    | 'sbc'
    | 'sbc-cooling'
    | 'trackpad'
    | 'trackball'
    | 'display'
    | 'encoder';
  label: string;
  centerMm: [number, number, number];
  sizeMm: [number, number, number];
  tiltAngleDeg: number;
  rotationZDeg?: number;
  colorHex: string;
  shape: 'box' | 'cylinder' | 'sphere';
  radiusMm?: number;
  metadata?: Record<string, string | number | boolean>;
}

export interface CaseCollisionIssue {
  code: string;
  severity: 'warning' | 'error';
  partA: string;
  partB: string;
  message: string;
  overlapMm?: number;
}

export interface CaseWarning {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface PrintBedReport {
  fits220: boolean;
  fits256: boolean;
  fits300: boolean;
  maxPartWidthMm: number;
  maxPartDepthMm: number;
  maxPartHeightMm: number;
  recommendedSplit: boolean;
  isSplit: boolean;
  oversizedPartIds: string[];
}

export interface SplitForPrintBedOptions {
  enabled: boolean;
  bedWidthMm?: number;
  bedDepthMm?: number;
}

export interface CaseBuildOptions {
  wasmUrl?: string;
  wasmBinary?: Uint8Array | ArrayBuffer;
  meshTolerance?: number;
  meshAngularTolerance?: number;
  splitForPrintBed?: SplitForPrintBedOptions;
  includeStep?: boolean;
  includeStl?: boolean;
  include3mf?: boolean;
}

export interface CasePartArtifact {
  id: CasePartId;
  name: string;
  role: CasePartRole;
  materialHint: string;
  colorHex: string;
  explodedOffsetMm: [number, number, number];
  boundingBox: CaseBox3D;
  volumeMm3: number;
  mesh: CasePartMesh;
  stlBytes?: Uint8Array;
  stepBytes?: Uint8Array;
}

export interface CaseModelResult {
  projectId: string;
  projectSlug: string;
  projectName: string;
  mountStyle: CaseMountStyle;
  profile: CaseProfile;
  typingAngleDeg: number;
  outerBounds: CaseBox3D;
  parts: CasePartArtifact[];
  internalMockups: CaseInternalMockup[];
  warnings: CaseWarning[];
  collisions: CaseCollisionIssue[];
  printBed: PrintBedReport;
  assemblyStepBytes?: Uint8Array;
  assembly3mfBytes?: Uint8Array;
  buildTimeMs: number;
}

export interface CasePartSolidEntry {
  id: CasePartId;
  name: string;
  role: CasePartRole;
  materialHint: string;
  colorHex: string;
  explodedOffsetMm: [number, number, number];
  solid: Shape3D;
}

export interface HeatSetInsertSpec {
  size: HeatSetInsertSize;
  bossDiameterMm: number;
  pocketDiameterMm: number;
  pocketDepthMm: number;
  screwThroughDiameterMm: number;
  counterboreDiameterMm: number;
  counterboreDepthMm: number;
}

export interface CasePoint2D {
  x: number;
  y: number;
}

export interface CaseRectPlan {
  id: string;
  centerX: number;
  centerY: number;
  widthMm: number;
  depthMm: number;
  angleDeg: number;
  cornerRadiusMm: number;
}

export interface CasePeripheralPlan {
  id: string;
  kind: 'encoder' | 'display' | 'trackpad' | 'trackball';
  model: string;
  /** Center in world XY coordinates relative to deck center (0, 0). */
  deckX: number;
  deckY: number;
  angleDeg: number;
  widthMm: number;
  depthMm: number;
  diameterMm?: number;
  bearingType?: 'ceramic-2.5mm' | 'btu' | 'none';
}

export interface CaseMountingBossPlan {
  id: string;
  /** Position in deck local XY coordinates (projected to world XY for flat-bottom standoffs). */
  deckX: number;
  deckY: number;
  source: 'plate-aligned' | 'corner-fallback';
}

export interface CaseBatteryPlan {
  enabled: boolean;
  model: string;
  formFactor: 'pouch' | 'cylindrical' | 'custom';
  cellLengthMm: number;
  cellWidthMm: number;
  cellHeightMm: number;
  bayLengthMm: number;
  bayWidthMm: number;
  bayHeightMm: number;
  centerX: number;
  centerY: number;
  floorZ: number;
  powerSwitch: boolean;
  switchSide: 'rear' | 'right' | 'left';
  switchPosMm: number;
  chargeLedHole: boolean;
  bounds: CaseBox3D;
}

export interface CaseSbcPortCutoutPlan {
  id: string;
  type: string;
  side: 'left' | 'right' | 'top' | 'bottom' | 'front' | 'rear';
  /** World X center along front/rear wall or world Y center along left/right wall. */
  centerAlongWallMm: number;
  /** Center Z relative to desk Z = 0. */
  centerZ: number;
  widthMm: number;
  heightMm: number;
}

export interface CaseSbcPlan {
  enabled: boolean;
  model: string;
  name: string;
  placement: SbcPlacement;
  cooling: SbcCooling;
  exposeGpioSlot: boolean;
  pcbWidthMm: number;
  pcbLengthMm: number;
  pcbThicknessMm: number;
  maxComponentHeightMm: number;
  coolingHeightMm: number;
  mountingHoleSpacingX: number;
  mountingHoleSpacingY: number;
  mountingHoleDiameterMm: number;
  centerX: number;
  centerY: number;
  standoffTopZ: number;
  floorZ: number;
  bayWidthMm: number;
  bayLengthMm: number;
  bayHeightMm: number;
  ports: CaseSbcPortCutoutPlan[];
  bounds: CaseBox3D;
}

export interface CasePlan {
  projectId: string;
  projectSlug: string;
  projectName: string;
  mountStyle: CaseMountStyle;
  profile: CaseProfile;
  materialHint: string;
  colorHex: string;
  typingAngleDeg: number;
  typingAngleRad: number;
  tanAngle: number;
  cosAngle: number;
  sinAngle: number;
  wallThicknessMm: number;
  bottomThicknessMm: number;
  bezelWidthMm: number;
  bezelLipMm: number;
  cornerRadiusMm: number;
  internalClearanceMm: number;
  frontHeightMm: number;
  rearHeightMm: number;
  /** Width of keyboard plate (X). */
  plateWidthMm: number;
  /** Depth of keyboard plate (Y). */
  plateDepthMm: number;
  /** Offset from plate origin (minX, minY) in KLE coordinates. */
  plateOriginOffsetMm: CasePoint2D;
  plateThicknessMm: number;
  pcbThicknessMm: number;
  switchToPcbGapMm: number;
  /** Inner main cavity width/depth in world XY. */
  innerWidthMm: number;
  innerDepthMm: number;
  /** Outer enclosure footprint in world XY (centered around X=0, Y=0). */
  outerWidthMm: number;
  outerDepthMm: number;
  /** Keyboard deck center in world XY (shifted toward front when rear SBC bay exists). */
  deckCenterY: number;
  /** Height Z of the bottom face of the switch plate at deckCenterY (world coordinates). */
  deckPlateBottomZ: number;
  /** Height Z of the top face of the PCB at deckCenterY (world coordinates). */
  deckPcbTopZ: number;
  /** Height Z of the top of the bottom-case / seam plane at deckCenterY (world coordinates). */
  seamCenterZ: number;
  /** Height Z of the outer top rim at Y = -outerDepthMm / 2 (front edge). */
  rimFrontZ: number;
  /** Height Z of the outer top rim at Y = +outerDepthMm / 2 (rear edge). */
  rimRearZ: number;
  /** Height Z of the seam plane at Y = -outerDepthMm / 2 (front edge). */
  seamFrontZ: number;
  /** Keywell opening rectangle in deck local coordinates. */
  keywellWidthMm: number;
  keywellDepthMm: number;
  keywellOffsetY: number;
  /** Switch plate mounting ledge / gasket parameters. */
  gasketTabCount: number;
  insertSpec: HeatSetInsertSpec;
  mountingBosses: CaseMountingBossPlan[];
  peripherals: CasePeripheralPlan[];
  battery: CaseBatteryPlan | null;
  sbc: CaseSbcPlan | null;
  /** Controller USB-C port world coordinates. */
  usbPort: {
    side: 'top' | 'left' | 'right';
    centerX: number;
    centerY: number;
    centerZ: number;
    widthMm: number;
    heightMm: number;
  };
  resetHole: {
    enabled: boolean;
    x: number;
    y: number;
    diameterMm: number;
  };
  rgbUnderglowCount: number;
  includeWristRest: boolean;
  wristRestDepthMm: number;
  rearBayDepthMm: number;
  rearBayStartY: number;
  internalMockups: CaseInternalMockup[];
  collisions: CaseCollisionIssue[];
  warnings: CaseWarning[];
}

export interface CaseAssemblyHandle {
  plan: CasePlan;
  parts: CasePartSolidEntry[];
  dispose: () => void;
}
