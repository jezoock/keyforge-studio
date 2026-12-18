import { makeCylinder, makeSphere, type Plane, type Shape3D } from 'replicad';
import {
  extrudeCylinderOnPlane,
  extrudeRoundedRectWorld,
  makeCenteredBox,
  makeVerticalCylinder,
  safeCutAll,
  safeFuseAll,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePartSolidEntry, CasePeripheralPlan, CasePlan, CaseWarning } from '../types.js';
import { rotateThenPlaceOnPlane } from './cutouts.js';

const TRACKPAD_PRINT_TOLERANCE_MM = 0.25;
const TRACKPAD_SHOULDER_MM = 1.0;

/**
 * Generates top-bezel flush recess pocket, retaining shoulder aperture, and FFC ribbon slot
 * for Azoteq TPS43/TPS65 and Cirque 23/35/40mm trackpads.
 */
export function buildTrackpadCutouts(
  peripheral: CasePeripheralPlan,
  plan: CasePlan,
  deckPlane: Plane,
  disposer: CadDisposer,
): Shape3D[] {
  const cutters: Shape3D[] = [];
  const isCircle =
    peripheral.model === 'cirque-23' ||
    peripheral.model === 'cirque-35' ||
    peripheral.model === 'cirque-40';

  const topZ = plan.bezelLipMm + 12.0;
  const throughMin = -10.0;
  const recessBottom = Math.max(0.5, plan.bezelLipMm - 2.2);

  if (isCircle) {
    const nominalD = peripheral.diameterMm ?? peripheral.widthMm;
    const pocketR = (nominalD + TRACKPAD_PRINT_TOLERANCE_MM) * 0.5;
    const apertureR = Math.max(4.0, pocketR - TRACKPAD_SHOULDER_MM);

    // Top flush pocket recess.
    cutters.push(
      extrudeCylinderOnPlane(
        deckPlane,
        peripheral.deckX,
        peripheral.deckY,
        recessBottom,
        topZ - recessBottom,
        pocketR,
        disposer,
      ),
    );
    // Through aperture leaving a 1.0 mm retaining shoulder lip.
    cutters.push(
      extrudeCylinderOnPlane(
        deckPlane,
        peripheral.deckX,
        peripheral.deckY,
        throughMin,
        topZ - throughMin,
        apertureR,
        disposer,
      ),
    );
  } else {
    const pocketW = peripheral.widthMm + TRACKPAD_PRINT_TOLERANCE_MM;
    const pocketD = peripheral.depthMm + TRACKPAD_PRINT_TOLERANCE_MM;
    const apertureW = Math.max(6.0, pocketW - TRACKPAD_SHOULDER_MM * 2);
    const apertureD = Math.max(6.0, pocketD - TRACKPAD_SHOULDER_MM * 2);

    const pocketOrigin = extrudeRoundedRectWorld(
      0,
      0,
      recessBottom,
      topZ,
      pocketW,
      pocketD,
      2.2,
      disposer,
    );
    cutters.push(
      rotateThenPlaceOnPlane(
        pocketOrigin,
        deckPlane,
        peripheral.deckX,
        peripheral.deckY,
        peripheral.angleDeg,
        disposer,
      ),
    );

    const apertureOrigin = extrudeRoundedRectWorld(
      0,
      0,
      throughMin,
      topZ,
      apertureW,
      apertureD,
      1.4,
      disposer,
    );
    cutters.push(
      rotateThenPlaceOnPlane(
        apertureOrigin,
        deckPlane,
        peripheral.deckX,
        peripheral.deckY,
        peripheral.angleDeg,
        disposer,
      ),
    );
  }

  // FFC ribbon pass-through slot beneath the rear edge of the trackpad pocket.
  const ffcOffsetY = (peripheral.diameterMm ?? peripheral.depthMm) * 0.5 + 3.0;
  const ffcOrigin = extrudeRoundedRectWorld(
    0,
    ffcOffsetY,
    throughMin,
    recessBottom + 1.0,
    12.0,
    3.0,
    0.7,
    disposer,
  );
  cutters.push(
    rotateThenPlaceOnPlane(
      ffcOrigin,
      deckPlane,
      peripheral.deckX,
      peripheral.deckY,
      peripheral.angleDeg,
      disposer,
    ),
  );

  return cutters;
}

/**
 * Generates top-bezel cutout geometry for a trackball (optical cup aperture or Pimoroni breakout).
 */
export function buildTrackballCaseCutouts(
  peripheral: CasePeripheralPlan,
  plan: CasePlan,
  deckPlane: Plane,
  disposer: CadDisposer,
): Shape3D[] {
  const cutters: Shape3D[] = [];
  const throughMin = -14.0;
  const topZ = plan.bezelLipMm + 16.0;

  if (peripheral.model === 'pimoroni-i2c') {
    // Pimoroni breakout recess pocket (25.4 × 22.4 mm), Ø9.5 mm ball aperture, and 4 M2.5 holes.
    const pocket = extrudeRoundedRectWorld(
      0,
      0,
      throughMin,
      Math.max(0.8, plan.bezelLipMm - 1.6),
      25.4,
      22.4,
      2.0,
      disposer,
    );
    cutters.push(
      rotateThenPlaceOnPlane(
        pocket,
        deckPlane,
        peripheral.deckX,
        peripheral.deckY,
        peripheral.angleDeg,
        disposer,
      ),
    );
    cutters.push(
      extrudeCylinderOnPlane(
        deckPlane,
        peripheral.deckX,
        peripheral.deckY,
        throughMin,
        topZ - throughMin,
        4.75,
        disposer,
      ),
    );
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        cutters.push(
          extrudeCylinderOnPlane(
            deckPlane,
            peripheral.deckX + sx * 10.0,
            peripheral.deckY + sy * 8.5,
            throughMin,
            topZ - throughMin,
            1.25,
            disposer,
          ),
        );
      }
    }
    return cutters;
  }

  // Optical PMW3360/PMW3389 cup aperture.
  const ballD = peripheral.diameterMm ?? 34;
  const ballRadius = ballD * 0.5;
  const innerR = ballRadius + 0.6;
  const outerR = innerR + 2.4;
  const apertureR = outerR + 0.25;
  cutters.push(
    extrudeCylinderOnPlane(
      deckPlane,
      peripheral.deckX,
      peripheral.deckY,
      throughMin,
      topZ - throughMin,
      apertureR,
      disposer,
    ),
  );

  // 4 M2.5 mounting holes for the cup flange.
  const boltCircleR = outerR + 2.6;
  for (let i = 0; i < 4; i++) {
    const theta = ((45 + i * 90 + peripheral.angleDeg) * Math.PI) / 180;
    cutters.push(
      extrudeCylinderOnPlane(
        deckPlane,
        peripheral.deckX + Math.cos(theta) * boltCircleR,
        peripheral.deckY + Math.sin(theta) * boltCircleR,
        throughMin,
        topZ - throughMin,
        1.45,
        disposer,
      ),
    );
  }

  return cutters;
}

/**
 * Generates standalone printable B-Rep `trackball-cup` and `trackball-ring` solids for
 * optical trackball modules (`pmw3360-*`, `pmw3389-*`).
 */
export function buildTrackballSocketParts(
  peripheral: CasePeripheralPlan,
  plan: CasePlan,
  deckPlane: Plane,
  disposer: CadDisposer,
  warnings?: CaseWarning[],
): CasePartSolidEntry[] {
  if (peripheral.model === 'pimoroni-i2c') {
    return [];
  }

  const ballD = peripheral.diameterMm ?? 34;
  const ballR = ballD * 0.5;
  const innerR = ballR + 0.6;
  const wallMm = 2.4;
  const outerR = innerR + wallMm;
  const cupRimZ = ballR * 0.2;
  const cupBaseZ = -(outerR + 1.8);
  const flangeThickness = 2.6;
  const flangeOuterR = outerR + 5.2;
  const boltCircleR = outerR + 2.6;

  // --- 1. Build trackball-cup in local coordinates centered on ball center (0, 0, 0) ---
  const outerSphere = disposer.track(makeSphere(outerR));
  const sensorBoss = makeVerticalCylinder(0, 0, cupBaseZ, -ballR * 0.35, 13.0, disposer);
  const flangeRing = makeVerticalCylinder(
    0,
    0,
    cupRimZ - flangeThickness,
    cupRimZ,
    flangeOuterR,
    disposer,
  );

  let cupBody: Shape3D = safeFuseAll(
    outerSphere,
    [sensorBoss, flangeRing],
    disposer,
    warnings,
    'trackball-cup',
  );

  // Clip top above cupRimZ and bottom below cupBaseZ.
  const topClip = makeCenteredBox(
    0,
    0,
    cupRimZ,
    outerR + 20,
    flangeOuterR * 3,
    flangeOuterR * 3,
    disposer,
  );
  const bottomClip = makeCenteredBox(
    0,
    0,
    cupBaseZ - 20,
    cupBaseZ,
    flangeOuterR * 3,
    flangeOuterR * 3,
    disposer,
  );
  cupBody = safeCutAll(cupBody, [topClip, bottomClip], disposer, warnings, 'trackball-cup-clip');

  const cupCutters: Shape3D[] = [];

  // Spherical ball cavity.
  const innerSphere = disposer.track(makeSphere(innerR));
  cupCutters.push(innerSphere);

  // Bottom optical sensor aperture well (12 × 12 mm) + 2 M2 sensor mounting holes.
  cupCutters.push(makeCenteredBox(0, 0, cupBaseZ - 2.0, -innerR * 0.72, 12.0, 12.0, disposer));
  for (const sx of [-1, 1]) {
    cupCutters.push(
      makeVerticalCylinder(sx * 9.0, 0, cupBaseZ - 2.0, cupBaseZ + 4.5, 1.15, disposer),
    );
  }

  // 3 bearing pockets at 120° azimuth, ~35° below equator.
  const bearingType = peripheral.bearingType ?? 'ceramic-2.5mm';
  if (bearingType !== 'none') {
    const bearingR = bearingType === 'btu' ? 4.0 : 1.3; // Ø8.0 mm BTU housing vs Ø2.6 mm ceramic ball pocket.
    const bearingDepth = bearingType === 'btu' ? 6.5 : 3.2;
    const elevRad = (-35 * Math.PI) / 180;
    const cosE = Math.cos(elevRad);
    const sinE = Math.sin(elevRad);

    for (let i = 0; i < 3; i++) {
      const azimRad = (i * 120 * Math.PI) / 180;
      const dx = Math.cos(azimRad) * cosE;
      const dy = Math.sin(azimRad) * cosE;
      const dz = sinE;
      // Start pocket slightly inside inner sphere surface and drill outward through housing wall.
      const startDist = innerR - 0.8;
      const pocket = disposer.track(
        makeCylinder(
          bearingR,
          bearingDepth + 0.8,
          [dx * startDist, dy * startDist, dz * startDist],
          [dx, dy, dz],
        ),
      );
      cupCutters.push(pocket);
    }
  }

  // 4 M2.5 mounting holes through cup flange.
  for (let i = 0; i < 4; i++) {
    const theta = ((45 + i * 90) * Math.PI) / 180;
    cupCutters.push(
      makeVerticalCylinder(
        Math.cos(theta) * boltCircleR,
        Math.sin(theta) * boltCircleR,
        cupRimZ - flangeThickness - 1.5,
        cupRimZ + 1.5,
        1.35,
        disposer,
      ),
    );
  }

  cupBody = safeCutAll(cupBody, cupCutters, disposer, warnings, 'trackball-cup');

  // --- 2. Build removable trackball-ring retainer collar ---
  const ringHeight = 3.6;
  const ringLipInnerR = ballD * 0.44; // ~0.88 × ballDiameter inner retention lip.
  const ringOuterR = flangeOuterR;
  let ringBody: Shape3D = makeVerticalCylinder(
    0,
    0,
    cupRimZ,
    cupRimZ + ringHeight,
    ringOuterR,
    disposer,
  );

  const ringCutters: Shape3D[] = [
    makeVerticalCylinder(0, 0, cupRimZ - 1.0, cupRimZ + ringHeight + 1.0, ringLipInnerR, disposer),
    disposer.track(makeSphere(innerR + 0.1)),
  ];
  for (let i = 0; i < 4; i++) {
    const theta = ((45 + i * 90) * Math.PI) / 180;
    ringCutters.push(
      makeVerticalCylinder(
        Math.cos(theta) * boltCircleR,
        Math.sin(theta) * boltCircleR,
        cupRimZ - 1.0,
        cupRimZ + ringHeight + 1.0,
        1.45,
        disposer,
      ),
    );
  }
  ringBody = safeCutAll(ringBody, ringCutters, disposer, warnings, 'trackball-ring');

  // Transform cup & ring into the tilted keyboard deck position at the trackball center.
  const ballCenterLocalZ = plan.plateThicknessMm + ballR * 0.15;
  const worldAnchor = deckPlane.toWorldCoords([
    peripheral.deckX,
    peripheral.deckY,
    ballCenterLocalZ,
  ]);
  disposer.track(worldAnchor);

  const placeOnDeck = (shape: Shape3D): Shape3D => {
    const tilted =
      Math.abs(plan.typingAngleDeg) > 1e-4
        ? disposer.track(shape.rotate(plan.typingAngleDeg, [0, 0, 0], [1, 0, 0]))
        : shape;
    return disposer.track(tilted.translate([worldAnchor.x, worldAnchor.y, worldAnchor.z]));
  };

  const placedCup = placeOnDeck(cupBody);
  const placedRing = placeOnDeck(ringBody);

  return [
    {
      id: 'trackball-cup',
      name: `Trackball Cup (Ø${ballD} mm)`,
      role: 'trackball-socket',
      materialHint: 'PLA / PETG / Resin (0.12–0.16 mm layer height)',
      colorHex: '#475569',
      explodedOffsetMm: [0, 0, 18],
      solid: placedCup,
    },
    {
      id: 'trackball-ring',
      name: `Trackball Retaining Ring (Ø${ballD} mm)`,
      role: 'trackball-retainer',
      materialHint: 'PLA / PETG / Resin',
      colorHex: '#64748b',
      explodedOffsetMm: [0, 0, 40],
      solid: placedRing,
    },
  ];
}
