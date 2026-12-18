import type { BoundingBoxMm, Point2D } from '@keyforge/core-model';

export type { BoundingBoxMm, Point2D };

/** Closed simple 2D ring without a duplicate closing vertex. */
export type Polygon2D = Point2D[];

export interface CircleCutout {
  cx: number;
  cy: number;
  radius: number;
}

export type PlateCutoutKind =
  | 'switch'
  | 'stabilizer'
  | 'encoder'
  | 'display'
  | 'trackpad'
  | 'trackball'
  | 'ffc-slot'
  | 'mounting-hole'
  | 'sbc-mounting-hole'
  | 'relief-cut'
  | 'reset-hole'
  | 'bezel-window'
  | 'spacer-cavity'
  | 'io-slot';

export interface PlateCutout {
  id: string;
  kind: PlateCutoutKind;
  label?: string;
  polygon: Polygon2D;
  circle?: CircleCutout;
  keyId?: string;
}

export type PlateLayerId =
  'switch-plate' | 'top-bezel' | 'middle-spacer' | 'bottom-plate' | 'plate-foam' | 'case-foam';

export interface PlateLayer {
  id: PlateLayerId;
  name: string;
  description: string;
  thicknessMm: number;
  recommended: boolean;
  quantity: number;
  materialHint: string;
  widthMm: number;
  heightMm: number;
  originOffsetMm: Point2D;
  outerContour: Polygon2D;
  cutouts: PlateCutout[];
  bounds: BoundingBoxMm;
  areaMm2: number;
}

export type PlateWarningSeverity = 'info' | 'warning' | 'error';

export interface PlateWarning {
  code: string;
  severity: PlateWarningSeverity;
  message: string;
  layerId?: PlateLayerId;
  keyId?: string;
}

export interface PlateStackSummary {
  widthMm: number;
  heightMm: number;
  switchCutouts: number;
  stabilizerCutouts: number;
  peripheralCutouts: number;
  mountingHoles: number;
  totalThicknessMm: number;
  layerCount: number;
}

export interface PlateStackResult {
  layers: PlateLayer[];
  warnings: PlateWarning[];
  summary: PlateStackSummary;
}

export interface SvgExportOptions {
  mode?: 'preview' | 'laser';
  includeDimensions?: boolean;
  includeMetadata?: boolean;
  strokeWidthMm?: number;
}

export interface DxfExportOptions {
  decimalPlaces?: number;
}

export interface StlExportOptions {
  headerText?: string;
  circleSegments?: number;
}

export interface StlBoundingBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  widthMm: number;
  heightMm: number;
  depthMm: number;
}

export interface StlValidationReport {
  isValid: boolean;
  isWatertight: boolean;
  triangleCount: number;
  openEdges: number;
  nonManifoldEdges: number;
  invertedEdges: number;
  nonFiniteVertices: number;
  invalidNormals: number;
  signedVolumeMm3: number;
  boundingBox: StlBoundingBox;
  errors: string[];
}
