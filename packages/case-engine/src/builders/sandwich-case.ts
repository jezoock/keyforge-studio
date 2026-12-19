import type { Shape3D } from 'replicad';
import {
  dropToZeroZ,
  extrudeRoundedRectWorld,
  makeVerticalCylinder,
  safeCutAll,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePartSolidEntry, CasePlan } from '../types.js';
import { buildBatteryBayCutouts } from './battery-bay.js';
import { buildResetHoleCutout, buildRgbDiffuserCutouts, buildUsbCutout } from './cutouts.js';
import { buildSbcBayCutouts } from './sbc-bay.js';
import { buildWristRestPart } from './tray-case.js';

function getSandwichBoltCoords(plan: CasePlan): Array<{ x: number; y: number }> {
  const bx = Math.max(8, plan.outerWidthMm * 0.5 - Math.max(2.6, plan.wallThicknessMm * 0.5 + 1.2));
  const by = Math.max(8, plan.outerDepthMm * 0.5 - Math.max(2.6, plan.wallThicknessMm * 0.5 + 1.2));
  const coords = [
    { x: -bx, y: -by },
    { x: bx, y: -by },
    { x: bx, y: by },
    { x: -bx, y: by },
  ];
  if (plan.outerWidthMm >= 180) {
    coords.push({ x: 0, y: -by });
    coords.push({ x: 0, y: by });
  }
  return coords;
}

/**
 * Builds a stacked sandwich enclosure (`mountStyle === 'sandwich'`):
 * - `bottom-case`: flat base plate with perimeter bolt holes & reset pinhole
 * - `spacer-frame`: hollow perimeter spacer ring with USB-C / SBC I/O cutouts & bolt holes
 * - `top-case`: flat top bezel frame with keywell opening & matching bolt holes
 */
export function buildSandwichCase(plan: CasePlan, disposer: CadDisposer): CasePartSolidEntry[] {
  const parts: CasePartSolidEntry[] = [];
  const warnings = plan.warnings;
  const bolts = getSandwichBoltCoords(plan);
  const boltR = plan.insertSpec.screwThroughDiameterMm * 0.5;
  const baseThick = Math.max(2.0, plan.bottomThicknessMm);
  const spacerThick = Math.max(
    6.0,
    plan.internalClearanceMm + plan.pcbThicknessMm + plan.switchToPcbGapMm,
  );
  const topThick = Math.max(2.5, plan.bezelLipMm > 0 ? plan.bezelLipMm : 3.0);

  // 1. Bottom plate
  let bottomPlate = extrudeRoundedRectWorld(
    0,
    0,
    0,
    baseThick,
    plan.outerWidthMm,
    plan.outerDepthMm,
    plan.cornerRadiusMm,
    disposer,
  );
  const bottomCutters: Shape3D[] = [];
  for (const b of bolts) {
    bottomCutters.push(makeVerticalCylinder(b.x, b.y, -1, baseThick + 1, boltR, disposer));
  }
  const resetHole = buildResetHoleCutout(plan, disposer);
  if (resetHole) {
    bottomCutters.push(resetHole);
  }
  bottomPlate = safeCutAll(bottomPlate, bottomCutters, disposer, warnings, 'sandwich-bottom');

  parts.push({
    id: 'bottom-case',
    name: 'Sandwich Bottom Plate',
    role: 'shell-bottom',
    materialHint: plan.materialHint,
    colorHex: plan.colorHex,
    explodedOffsetMm: [0, 0, -28],
    solid: dropToZeroZ(bottomPlate, disposer),
  });

  // 2. Middle spacer frame
  const spacerZ0 = baseThick;
  const spacerZ1 = spacerZ0 + spacerThick;
  const spacerWall = Math.max(plan.wallThicknessMm, 4.5);
  const spacerInnerW = Math.max(12, plan.outerWidthMm - spacerWall * 2);
  const spacerInnerD = Math.max(12, plan.outerDepthMm - spacerWall * 2);

  let spacerFrame = extrudeRoundedRectWorld(
    0,
    0,
    spacerZ0,
    spacerZ1,
    plan.outerWidthMm,
    plan.outerDepthMm,
    plan.cornerRadiusMm,
    disposer,
  );
  const spacerCutters: Shape3D[] = [
    extrudeRoundedRectWorld(
      0,
      0,
      spacerZ0 - 1,
      spacerZ1 + 1,
      spacerInnerW,
      spacerInnerD,
      Math.max(0.5, plan.cornerRadiusMm - spacerWall),
      disposer,
    ),
  ];
  for (const b of bolts) {
    spacerCutters.push(makeVerticalCylinder(b.x, b.y, spacerZ0 - 1, spacerZ1 + 1, boltR, disposer));
  }

  // Re-center USB-C, power switch, and SBC I/O cutouts vertically within the flat spacer frame.
  const flatPlan: CasePlan = {
    ...plan,
    usbPort: {
      ...plan.usbPort,
      centerZ: spacerZ0 + spacerThick * 0.5,
    },
    seamFrontZ: spacerZ1,
  };
  spacerCutters.push(buildUsbCutout(flatPlan, disposer));
  spacerCutters.push(...buildRgbDiffuserCutouts(flatPlan, disposer));
  spacerCutters.push(...buildBatteryBayCutouts(flatPlan, disposer));
  spacerCutters.push(...buildSbcBayCutouts(flatPlan, disposer));
  spacerFrame = safeCutAll(spacerFrame, spacerCutters, disposer, warnings, 'sandwich-spacer');

  parts.push({
    id: 'spacer-frame',
    name: 'Sandwich Middle Spacer Frame',
    role: 'spacer',
    materialHint: plan.materialHint,
    colorHex: '#334155',
    explodedOffsetMm: [0, 0, 0],
    solid: spacerFrame,
  });

  // 3. Top bezel frame
  const topZ0 = spacerZ1;
  const topZ1 = topZ0 + topThick;
  let topFrame = extrudeRoundedRectWorld(
    0,
    0,
    topZ0,
    topZ1,
    plan.outerWidthMm,
    plan.outerDepthMm,
    plan.cornerRadiusMm,
    disposer,
  );
  const topCutters: Shape3D[] = [
    extrudeRoundedRectWorld(
      0,
      plan.deckCenterY + plan.keywellOffsetY,
      topZ0 - 1,
      topZ1 + 1,
      Math.min(spacerInnerW, plan.keywellWidthMm),
      Math.min(spacerInnerD, plan.keywellDepthMm),
      1.6,
      disposer,
    ),
  ];
  for (const b of bolts) {
    topCutters.push(makeVerticalCylinder(b.x, b.y, topZ0 - 1, topZ1 + 1, boltR, disposer));
  }
  // Encoder knob cutouts if present on top bezel.
  for (const p of plan.peripherals) {
    const wy = p.deckY + plan.deckCenterY;
    if (p.kind === 'encoder') {
      topCutters.push(makeVerticalCylinder(p.deckX, wy, topZ0 - 1, topZ1 + 1, 9.5, disposer));
    } else if (p.kind === 'display') {
      topCutters.push(
        extrudeRoundedRectWorld(
          p.deckX,
          wy,
          topZ0 - 1,
          topZ1 + 1,
          p.widthMm,
          p.depthMm,
          0.8,
          disposer,
        ),
      );
    }
  }
  topFrame = safeCutAll(topFrame, topCutters, disposer, warnings, 'sandwich-top');

  parts.push({
    id: 'top-case',
    name: 'Sandwich Top Bezel',
    role: 'shell-top',
    materialHint: plan.materialHint,
    colorHex: plan.colorHex,
    explodedOffsetMm: [0, 0, 28],
    solid: topFrame,
  });

  if (plan.includeWristRest) {
    parts.push(buildWristRestPart(plan, disposer));
  }

  return parts;
}
