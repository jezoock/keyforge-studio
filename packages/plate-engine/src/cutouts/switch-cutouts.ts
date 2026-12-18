import type { PlateCutoutStandard, ResolvedStabilizer, StabilizerType } from '@keyforge/core-model';
import {
  createRectPolygon,
  ensureWinding,
  offsetPolygonOutward,
  transformPolygon,
} from '../geometry/polygon-2d.js';
import type { PlateCutout, Point2D, Polygon2D } from '../types.js';

export const MX_CUTOUT_MM = 14.0;
export const MX_TABS_OUTER_WIDTH_MM = 15.6;
export const CHOC_V1_CUTOUT_MM = 13.8;
export const CHOC_V2_CUTOUT_MM = 14.0;

export const CHERRY_PCB_STAB_WIDTH_MM = 6.75;
export const CHERRY_PCB_STAB_TOP_Y_MM = -6.77;
export const CHERRY_PCB_STAB_BOTTOM_Y_MM = 8.23;

export const CHERRY_PLATE_STAB_WIDTH_MM = 6.65;
export const CHERRY_PLATE_STAB_HEIGHT_MM = 12.3;

export const COSTAR_STAB_WIDTH_MM = 3.3;
export const COSTAR_STAB_HEIGHT_MM = 14.0;

export const CHOC_STAB_WIDTH_MM = 5.5;
export const CHOC_STAB_HEIGHT_MM = 10.6;

export interface SwitchCutoutRequest {
  keyId: string;
  center: Point2D;
  rotationAngleDeg: number;
  cutoutStandard: PlateCutoutStandard;
  stabilizer: ResolvedStabilizer | null;
  stabilizerType: StabilizerType;
  kerfCompensationMm: number;
  /** Additional outward clearance per edge (e.g., +0.2 mm for switch plate foam). */
  clearanceOffsetMm?: number;
}

export function getStabilizerCenterOffsetMm(
  size: number,
  cutoutStandard: PlateCutoutStandard,
): number {
  const isChoc = cutoutStandard === 'choc-v1' || cutoutStandard === 'choc-v2';
  if (size >= 7) return 57.15;
  if (size >= 6.25) return 50.0;
  if (size >= 6) return 38.1;
  return isChoc ? 12.0 : 11.938;
}

function createMxTabsPolygonLocal(): Polygon2D {
  // Exact 20-vertex Cherry MX switch-top-opening profile (14.00×14.00 mm core, 15.60 mm over tabs).
  return [
    { x: -7.0, y: -7.0 },
    { x: 7.0, y: -7.0 },
    { x: 7.0, y: -6.0 },
    { x: 7.8, y: -6.0 },
    { x: 7.8, y: -2.9 },
    { x: 7.0, y: -2.9 },
    { x: 7.0, y: 2.9 },
    { x: 7.8, y: 2.9 },
    { x: 7.8, y: 6.0 },
    { x: 7.0, y: 6.0 },
    { x: 7.0, y: 7.0 },
    { x: -7.0, y: 7.0 },
    { x: -7.0, y: 6.0 },
    { x: -7.8, y: 6.0 },
    { x: -7.8, y: 2.9 },
    { x: -7.0, y: 2.9 },
    { x: -7.0, y: -2.9 },
    { x: -7.8, y: -2.9 },
    { x: -7.8, y: -6.0 },
    { x: -7.0, y: -6.0 },
  ];
}

export function createBaseSwitchPolygonLocal(cutoutStandard: PlateCutoutStandard): Polygon2D {
  switch (cutoutStandard) {
    case 'mx-14mm':
      return createRectPolygon(-7.0, -7.0, MX_CUTOUT_MM, MX_CUTOUT_MM);
    case 'mx-14mm-tabs':
      return createMxTabsPolygonLocal();
    case 'choc-v1':
      return createRectPolygon(
        -CHOC_V1_CUTOUT_MM / 2,
        -CHOC_V1_CUTOUT_MM / 2,
        CHOC_V1_CUTOUT_MM,
        CHOC_V1_CUTOUT_MM,
      );
    case 'choc-v2':
      return createRectPolygon(
        -CHOC_V2_CUTOUT_MM / 2,
        -CHOC_V2_CUTOUT_MM / 2,
        CHOC_V2_CUTOUT_MM,
        CHOC_V2_CUTOUT_MM,
      );
  }
}

function createMergedCherryPcb2uPolygonLocal(
  distanceMm: number,
  includeMxTabs: boolean,
): Polygon2D {
  const hw = CHERRY_PCB_STAB_WIDTH_MM / 2;
  const innerRight = distanceMm - hw;
  const outerRight = distanceMm + hw;
  const innerLeft = -distanceMm + hw;
  const outerLeft = -distanceMm - hw;
  const yTop = CHERRY_PCB_STAB_TOP_Y_MM;
  const yBot = CHERRY_PCB_STAB_BOTTOM_Y_MM;
  // Recessed wire/clip bridge leaving safe vertical shoulders for kerf offsetting up to ±0.5 mm.
  const bridgeTop = -2.0;
  const bridgeBot = 7.0;

  const rightUpperNotch: Polygon2D = includeMxTabs
    ? [
        { x: 7.0, y: -6.0 },
        { x: 7.8, y: -6.0 },
        { x: 7.8, y: -2.9 },
        { x: 7.0, y: -2.9 },
      ]
    : [];

  const leftUpperNotch: Polygon2D = includeMxTabs
    ? [
        { x: -7.0, y: -2.9 },
        { x: -7.8, y: -2.9 },
        { x: -7.8, y: -6.0 },
        { x: -7.0, y: -6.0 },
      ]
    : [];

  return [
    { x: -7.0, y: -7.0 },
    { x: 7.0, y: -7.0 },
    ...rightUpperNotch,
    { x: 7.0, y: bridgeTop },
    { x: innerRight, y: bridgeTop },
    { x: innerRight, y: yTop },
    { x: outerRight, y: yTop },
    { x: outerRight, y: yBot },
    { x: innerRight, y: yBot },
    { x: innerRight, y: bridgeBot },
    { x: innerLeft, y: bridgeBot },
    { x: innerLeft, y: yBot },
    { x: outerLeft, y: yBot },
    { x: outerLeft, y: yTop },
    { x: innerLeft, y: yTop },
    { x: innerLeft, y: bridgeTop },
    { x: -7.0, y: bridgeTop },
    ...leftUpperNotch,
  ];
}

function createCherryPcbHousingLocal(cx: number): Polygon2D {
  const hw = CHERRY_PCB_STAB_WIDTH_MM / 2;
  return createRectPolygon(
    cx - hw,
    CHERRY_PCB_STAB_TOP_Y_MM,
    CHERRY_PCB_STAB_WIDTH_MM,
    CHERRY_PCB_STAB_BOTTOM_Y_MM - CHERRY_PCB_STAB_TOP_Y_MM,
  );
}

function createCherryPlateHousingLocal(cx: number): Polygon2D {
  const hw = CHERRY_PLATE_STAB_WIDTH_MM / 2;
  const clipHw = 1.525;
  const yTop = -5.6;
  const yMainBot = yTop + CHERRY_PLATE_STAB_HEIGHT_MM; // +6.70 mm
  const yClipBot = 7.9;
  return [
    { x: cx - hw, y: yTop },
    { x: cx + hw, y: yTop },
    { x: cx + hw, y: yMainBot },
    { x: cx + clipHw, y: yMainBot },
    { x: cx + clipHw, y: yClipBot },
    { x: cx - clipHw, y: yClipBot },
    { x: cx - clipHw, y: yMainBot },
    { x: cx - hw, y: yMainBot },
  ];
}

function createCostarSlotLocal(cx: number): Polygon2D {
  return createRectPolygon(
    cx - COSTAR_STAB_WIDTH_MM / 2,
    -COSTAR_STAB_HEIGHT_MM / 2,
    COSTAR_STAB_WIDTH_MM,
    COSTAR_STAB_HEIGHT_MM,
  );
}

function createChocStabPocketLocal(cx: number): Polygon2D {
  return createRectPolygon(
    cx - CHOC_STAB_WIDTH_MM / 2,
    -CHOC_STAB_HEIGHT_MM / 2,
    CHOC_STAB_WIDTH_MM,
    CHOC_STAB_HEIGHT_MM,
  );
}

function finalizePolygon(
  localPoly: Polygon2D,
  offsetMm: number,
  center: Point2D,
  angleDeg: number,
): Polygon2D {
  const winding = ensureWinding(localPoly, true);
  const compensated = offsetPolygonOutward(winding, offsetMm);
  return transformPolygon(compensated, center, angleDeg);
}

export function generateSwitchCutouts(request: SwitchCutoutRequest): PlateCutout[] {
  const {
    keyId,
    center,
    rotationAngleDeg,
    cutoutStandard,
    stabilizer,
    stabilizerType,
    kerfCompensationMm,
    clearanceOffsetMm = 0,
  } = request;

  // Inner cutout shrinks by half the beam width when kerf > 0, expands when kerf < 0.
  const edgeOffset = clearanceOffsetMm - kerfCompensationMm * 0.5;
  const isChoc = cutoutStandard === 'choc-v1' || cutoutStandard === 'choc-v2';
  const orientationOffsetDeg = stabilizer?.orientation === 'vertical' ? 90 : 0;
  const totalAngleDeg = rotationAngleDeg + orientationOffsetDeg;

  if (!stabilizer) {
    return [
      {
        id: `sw-${keyId}`,
        kind: 'switch',
        keyId,
        polygon: finalizePolygon(
          createBaseSwitchPolygonLocal(cutoutStandard),
          edgeOffset,
          center,
          totalAngleDeg,
        ),
      },
    ];
  }

  const distanceMm = getStabilizerCenterOffsetMm(stabilizer.size, cutoutStandard);

  // Merge 2u/2.25u/2.75u/3u Cherry PCB-mount stabilizers with the MX switch cutout into one simple polygon.
  if (!isChoc && stabilizerType === 'cherry-pcb' && distanceMm < 20) {
    const merged = createMergedCherryPcb2uPolygonLocal(
      distanceMm,
      cutoutStandard === 'mx-14mm-tabs',
    );
    return [
      {
        id: `sw-${keyId}`,
        kind: 'switch',
        label: `MX + ${stabilizer.size}u Cherry PCB stab`,
        keyId,
        polygon: finalizePolygon(merged, edgeOffset, center, totalAngleDeg),
      },
    ];
  }

  const cutouts: PlateCutout[] = [
    {
      id: `sw-${keyId}`,
      kind: 'switch',
      keyId,
      polygon: finalizePolygon(
        createBaseSwitchPolygonLocal(cutoutStandard),
        edgeOffset,
        center,
        totalAngleDeg,
      ),
    },
  ];

  const makeStabLocal = (cx: number): Polygon2D => {
    if (isChoc) {
      return createChocStabPocketLocal(cx);
    }
    switch (stabilizerType) {
      case 'cherry-pcb':
        return createCherryPcbHousingLocal(cx);
      case 'cherry-plate':
        return createCherryPlateHousingLocal(cx);
      case 'costar':
        return createCostarSlotLocal(cx);
    }
  };

  cutouts.push(
    {
      id: `stab-${keyId}-a`,
      kind: 'stabilizer',
      label: `${stabilizer.size}u ${isChoc ? 'choc' : stabilizerType} stab`,
      keyId,
      polygon: finalizePolygon(makeStabLocal(-distanceMm), edgeOffset, center, totalAngleDeg),
    },
    {
      id: `stab-${keyId}-b`,
      kind: 'stabilizer',
      label: `${stabilizer.size}u ${isChoc ? 'choc' : stabilizerType} stab`,
      keyId,
      polygon: finalizePolygon(makeStabLocal(distanceMm), edgeOffset, center, totalAngleDeg),
    },
  );

  return cutouts;
}
