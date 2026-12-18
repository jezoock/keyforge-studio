import type { Shape3D } from 'replicad';
import {
  clipShapeWithTiltedPlane,
  createDeckPlane,
  createTiltedPlane,
  deckLocalToWorldXY,
  dropToZeroZ,
  extrudeRoundedRectOnPlane,
  extrudeRoundedRectWorld,
  makeVerticalCylinder,
  safeCutAll,
  safeFuseAll,
  tiltedPlaneZAtY,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePartSolidEntry, CasePlan } from '../types.js';
import { buildBatteryBayAdditions, buildBatteryBayCutouts } from './battery-bay.js';
import {
  buildResetHoleCutout,
  buildRgbDiffuserCutouts,
  buildTopPeripheralCutouts,
  buildUsbCutout,
} from './cutouts.js';
import {
  buildTrackballCaseCutouts,
  buildTrackballSocketParts,
  buildTrackpadCutouts,
} from './pointing-mounts.js';
import { buildSbcAccessCover, buildSbcBayAdditions, buildSbcBayCutouts } from './sbc-bay.js';
import { buildWristRestPart } from './tray-case.js';

interface CaseCornerBoltCoord {
  x: number;
  y: number;
}

function getCornerBoltCoords(plan: CasePlan): CaseCornerBoltCoord[] {
  const bx = Math.max(8, plan.innerWidthMm * 0.5 - plan.insertSpec.bossDiameterMm * 0.5 - 0.8);
  const by = Math.max(8, plan.innerDepthMm * 0.5 - plan.insertSpec.bossDiameterMm * 0.5 - 0.8);
  const coords: CaseCornerBoltCoord[] = [
    { x: -bx, y: -by },
    { x: bx, y: -by },
    { x: bx, y: by },
    { x: -bx, y: by },
  ];
  if (plan.outerWidthMm >= 220) {
    coords.push({ x: 0, y: -by });
    coords.push({ x: 0, y: by });
  }
  return coords;
}

/**
 * Builds two-piece enclosures for `'top-mount'`, `'gasket'`, and `'cyberdeck-clamshell'`:
 * - `bottom-case`: sloped seam, corner heat-set insert bosses, alignment lip, battery/SBC bays, I/O cutouts
 * - `top-case`: matching sloped bezel frame, keywell opening, plate ledges or Poron gasket channels,
 *               top peripheral cutouts, and mating screw counterbores
 * - optional `sbc-access-cover` and `wrist-rest`
 */
export function buildTwoPieceCase(plan: CasePlan, disposer: CadDisposer): CasePartSolidEntry[] {
  const parts: CasePartSolidEntry[] = [];
  const warnings = plan.warnings;
  const isGasket = plan.mountStyle === 'gasket';
  const isCyberdeck = plan.mountStyle === 'cyberdeck-clamshell';

  const seamPlane = disposer.track(
    createTiltedPlane(-plan.outerDepthMm * 0.5, plan.seamFrontZ, plan.sinAngle, plan.cosAngle),
  );
  const rimPlane = disposer.track(
    createTiltedPlane(-plan.outerDepthMm * 0.5, plan.rimFrontZ, plan.sinAngle, plan.cosAngle),
  );
  const deckPlane = disposer.track(createDeckPlane(plan, 0));

  const innerRadius = Math.max(0.5, plan.cornerRadiusMm - plan.wallThicknessMm);
  const bolts = getCornerBoltCoords(plan);

  // ========================
  // 1. Build bottom-case
  // ========================
  const bottomRaw = extrudeRoundedRectWorld(
    0,
    0,
    0,
    plan.rimRearZ + 40.0,
    plan.outerWidthMm,
    plan.outerDepthMm,
    plan.cornerRadiusMm,
    disposer,
  );
  let bottomBody = clipShapeWithTiltedPlane(bottomRaw, seamPlane, 'below', disposer);

  const bottomCavity = extrudeRoundedRectWorld(
    0,
    0,
    plan.bottomThicknessMm,
    plan.rimRearZ + 50.0,
    plan.innerWidthMm,
    plan.innerDepthMm,
    innerRadius,
    disposer,
  );
  bottomBody = safeCutAll(bottomBody, [bottomCavity], disposer, warnings, 'bottom-cavity');

  const bottomAdditions: Shape3D[] = [];
  const bottomCutters: Shape3D[] = [];

  // Corner/edge heat-set insert bosses extending up to the seam plane.
  for (const bolt of bolts) {
    const seamZ = tiltedPlaneZAtY(-plan.outerDepthMm * 0.5, plan.seamFrontZ, plan.tanAngle, bolt.y);
    if (seamZ <= plan.bottomThicknessMm + 2.0) continue;
    bottomAdditions.push(
      makeVerticalCylinder(
        bolt.x,
        bolt.y,
        plan.bottomThicknessMm - 0.4,
        seamZ,
        plan.insertSpec.bossDiameterMm * 0.5,
        disposer,
      ),
    );
    const holeDepth = Math.min(plan.insertSpec.pocketDepthMm, seamZ - plan.bottomThicknessMm - 0.8);
    if (holeDepth > 1.2) {
      bottomCutters.push(
        makeVerticalCylinder(
          bolt.x,
          bolt.y,
          seamZ - holeDepth,
          seamZ + 1.0,
          plan.insertSpec.pocketDiameterMm * 0.5,
          disposer,
        ),
      );
    }
  }

  // Optional internal PCB support standoffs (omitted in gasket mode to preserve isolated flex).
  if (!isGasket) {
    const pcbBottomRefZ = plan.deckPcbTopZ - plan.pcbThicknessMm;
    for (const boss of plan.mountingBosses) {
      const [wx, wy] = deckLocalToWorldXY(boss.deckX, boss.deckY, plan);
      const nearCornerBolt = bolts.some((b) => Math.hypot(b.x - wx, b.y - wy) < 10.0);
      if (nearCornerBolt) continue;
      const topZ = tiltedPlaneZAtY(plan.deckCenterY, pcbBottomRefZ, plan.tanAngle, wy);
      if (topZ <= plan.bottomThicknessMm + 1.5) continue;
      bottomAdditions.push(
        makeVerticalCylinder(
          wx,
          wy,
          plan.bottomThicknessMm - 0.4,
          topZ,
          plan.insertSpec.bossDiameterMm * 0.5,
          disposer,
        ),
      );
      const holeDepth = Math.min(
        plan.insertSpec.pocketDepthMm,
        topZ - plan.bottomThicknessMm - 0.6,
      );
      if (holeDepth > 1.2) {
        bottomCutters.push(
          makeVerticalCylinder(
            wx,
            wy,
            topZ - holeDepth,
            topZ + 1.0,
            plan.insertSpec.pocketDiameterMm * 0.5,
            disposer,
          ),
        );
      }
    }
  }

  // Add subtle perimeter alignment lip rising 1.4 mm above seam along the inner half of the wall.
  if (plan.wallThicknessMm >= 3.0) {
    const lipOuterW = plan.innerWidthMm + 2.4;
    const lipOuterD = plan.innerDepthMm + 2.4;
    const lipOuterRaw = extrudeRoundedRectWorld(
      0,
      0,
      Math.max(0, plan.seamFrontZ - 4.0),
      plan.rimRearZ + 20.0,
      lipOuterW,
      lipOuterD,
      Math.max(0.6, innerRadius + 1.0),
      disposer,
    );
    const lipBottomPlane = disposer.track(
      createTiltedPlane(
        -plan.outerDepthMm * 0.5,
        plan.seamFrontZ - 0.8,
        plan.sinAngle,
        plan.cosAngle,
      ),
    );
    let lipRing = clipShapeWithTiltedPlane(lipOuterRaw, lipBottomPlane, 'above', disposer);
    const lipTopPlane = disposer.track(
      createTiltedPlane(
        -plan.outerDepthMm * 0.5,
        plan.seamFrontZ + 1.4,
        plan.sinAngle,
        plan.cosAngle,
      ),
    );
    lipRing = clipShapeWithTiltedPlane(lipRing, lipTopPlane, 'below', disposer);
    const lipHole = extrudeRoundedRectWorld(
      0,
      0,
      Math.max(0, plan.seamFrontZ - 6.0),
      plan.rimRearZ + 24.0,
      plan.innerWidthMm,
      plan.innerDepthMm,
      innerRadius,
      disposer,
    );
    lipRing = safeCutAll(lipRing, [lipHole], disposer, warnings, 'alignment-lip');
    bottomAdditions.push(lipRing);
  }

  bottomAdditions.push(...buildBatteryBayAdditions(plan, disposer));
  bottomAdditions.push(...buildSbcBayAdditions(plan, disposer));
  bottomBody = safeFuseAll(bottomBody, bottomAdditions, disposer, warnings, 'bottom-features');

  bottomCutters.push(buildUsbCutout(plan, disposer));
  bottomCutters.push(...buildRgbDiffuserCutouts(plan, disposer));
  bottomCutters.push(...buildBatteryBayCutouts(plan, disposer));
  bottomCutters.push(...buildSbcBayCutouts(plan, disposer));
  const resetHole = buildResetHoleCutout(plan, disposer);
  if (resetHole) {
    bottomCutters.push(resetHole);
  }
  bottomBody = safeCutAll(bottomBody, bottomCutters, disposer, warnings, 'bottom-cutouts');

  parts.push({
    id: 'bottom-case',
    name: isCyberdeck ? 'Cyberdeck Lower Shell' : 'Bottom Case',
    role: 'shell-bottom',
    materialHint: plan.materialHint,
    colorHex: plan.colorHex,
    explodedOffsetMm: [0, 0, -24],
    solid: dropToZeroZ(bottomBody, disposer),
  });

  // ========================
  // 2. Build top-case
  // ========================
  const topBlock = extrudeRoundedRectWorld(
    0,
    0,
    Math.max(0, plan.seamFrontZ - 12.0),
    plan.rimRearZ + 40.0,
    plan.outerWidthMm,
    plan.outerDepthMm,
    plan.cornerRadiusMm,
    disposer,
  );
  let topBody = clipShapeWithTiltedPlane(topBlock, seamPlane, 'above', disposer);
  topBody = clipShapeWithTiltedPlane(topBody, rimPlane, 'below', disposer);

  // Keywell cutout opening aligned with the tilted deck plane.
  const topCutters: Shape3D[] = [
    extrudeRoundedRectOnPlane(
      deckPlane,
      0,
      plan.keywellOffsetY,
      -12.0,
      plan.bezelLipMm + 20.0,
      plan.keywellWidthMm,
      plan.keywellDepthMm,
      1.8,
      disposer,
    ),
  ];

  // Clear underside cavity slightly inside outer wall so the seam alignment lip nests cleanly.
  if (plan.wallThicknessMm >= 3.0) {
    const lipClearW = plan.innerWidthMm + 2.8;
    const lipClearD = plan.innerDepthMm + 2.8;
    const lipClearOuter = extrudeRoundedRectWorld(
      0,
      0,
      Math.max(0, plan.seamFrontZ - 4.0),
      plan.rimRearZ + 12.0,
      lipClearW,
      lipClearD,
      Math.max(0.6, innerRadius + 1.2),
      disposer,
    );
    const lipClearTop = disposer.track(
      createTiltedPlane(
        -plan.outerDepthMm * 0.5,
        plan.seamFrontZ + 1.7,
        plan.sinAngle,
        plan.cosAngle,
      ),
    );
    const lipClearBottom = disposer.track(
      createTiltedPlane(
        -plan.outerDepthMm * 0.5,
        plan.seamFrontZ - 1.0,
        plan.sinAngle,
        plan.cosAngle,
      ),
    );
    let recess = clipShapeWithTiltedPlane(lipClearOuter, lipClearTop, 'below', disposer);
    recess = clipShapeWithTiltedPlane(recess, lipClearBottom, 'above', disposer);
    const keepInner = extrudeRoundedRectWorld(
      0,
      0,
      Math.max(0, plan.seamFrontZ - 6.0),
      plan.rimRearZ + 16.0,
      plan.innerWidthMm,
      plan.innerDepthMm,
      innerRadius,
      disposer,
    );
    recess = safeCutAll(recess, [keepInner], disposer, warnings, 'lip-recess');
    topCutters.push(recess);
  }

  // Hollow underside behind rear-bay SBC roof so the Pi heatsink/fan has maximum vertical volume.
  if (plan.sbc?.enabled && plan.sbc.placement === 'rear-bay' && plan.bezelLipMm >= 2.0) {
    const roofCutW = Math.min(plan.innerWidthMm - 4.0, plan.sbc.bayWidthMm + 16.0);
    const roofCutD = Math.min(plan.rearBayDepthMm - 4.0, plan.sbc.bayLengthMm + 10.0);
    if (roofCutW > 20 && roofCutD > 20) {
      topCutters.push(
        extrudeRoundedRectWorld(
          plan.sbc.centerX,
          plan.sbc.centerY,
          Math.max(0, plan.seamFrontZ - 4.0),
          plan.rimRearZ - 2.6,
          roofCutW,
          roofCutD,
          2.0,
          disposer,
        ),
      );
    }
  }

  // Recessed Poron gasket channels aligned with plate gasketTabCount along front & rear inner walls.
  if (isGasket && plan.gasketTabCount > 0) {
    const tabsPerSide = Math.max(2, Math.floor(plan.gasketTabCount / 2));
    const spanX = plan.keywellWidthMm * 0.8;
    const chW = 12.0;
    const chD = 3.2;
    const chH = Math.max(1.2, Math.min(2.2, plan.plateThicknessMm + 0.5));
    for (let i = 0; i < tabsPerSide; i++) {
      const frac = tabsPerSide === 1 ? 0.5 : i / (tabsPerSide - 1);
      const cx = -spanX * 0.5 + frac * spanX;
      for (const sideSign of [-1, 1]) {
        const cy = plan.keywellOffsetY + sideSign * (plan.keywellDepthMm * 0.5 + chD * 0.35);
        topCutters.push(
          extrudeRoundedRectOnPlane(deckPlane, cx, cy, -0.2, chH, chW, chD, 0.5, disposer),
        );
      }
    }
  }

  // Top-mount plate mounting screw blind ledges along front & rear inner perimeter.
  if (!isGasket && plan.plateWidthMm > 40) {
    const ledgeOffsets = [-plan.keywellWidthMm * 0.35, 0, plan.keywellWidthMm * 0.35];
    for (const lx of ledgeOffsets) {
      for (const sideSign of [-1, 1]) {
        const ly = plan.keywellOffsetY + sideSign * (plan.keywellDepthMm * 0.5 + 1.8);
        topCutters.push(
          extrudeRoundedRectOnPlane(deckPlane, lx, ly, -0.2, 1.8, 8.0, 4.0, 0.6, disposer),
        );
      }
    }
  }

  // Peripheral apertures (encoders, OLED, trackpad flush pocket + shoulder + FFC, trackball bore).
  topCutters.push(...buildTopPeripheralCutouts(plan, deckPlane, disposer));
  for (const p of plan.peripherals) {
    if (p.kind === 'trackpad') {
      topCutters.push(...buildTrackpadCutouts(p, plan, deckPlane, disposer));
    } else if (p.kind === 'trackball') {
      topCutters.push(...buildTrackballCaseCutouts(p, plan, deckPlane, disposer));
    }
  }

  // Matching corner/edge screw through-holes + bottom counterbores.
  for (const bolt of bolts) {
    const seamZ = tiltedPlaneZAtY(-plan.outerDepthMm * 0.5, plan.seamFrontZ, plan.tanAngle, bolt.y);
    const rimZ = tiltedPlaneZAtY(-plan.outerDepthMm * 0.5, plan.rimFrontZ, plan.tanAngle, bolt.y);
    // Through-hole from underside seam up toward top rim (blind counterbore on underside).
    const throughTopZ = Math.max(seamZ + 1.5, rimZ - 2.2);
    topCutters.push(
      makeVerticalCylinder(
        bolt.x,
        bolt.y,
        seamZ - 2.0,
        throughTopZ,
        plan.insertSpec.screwThroughDiameterMm * 0.5,
        disposer,
      ),
    );
  }

  topBody = safeCutAll(topBody, topCutters, disposer, warnings, 'top-cutouts');

  parts.push({
    id: 'top-case',
    name: isCyberdeck ? 'Cyberdeck Upper Deck' : 'Top Case',
    role: 'shell-top',
    materialHint: plan.materialHint,
    colorHex: plan.colorHex,
    explodedOffsetMm: [0, 0, 26],
    solid: topBody,
  });

  // Standalone optical trackball socket & retainer ring.
  for (const p of plan.peripherals) {
    if (p.kind === 'trackball') {
      parts.push(...buildTrackballSocketParts(p, plan, deckPlane, disposer, warnings));
    }
  }

  // Removable SBC service hatch for cyberdeck or rear-bay SBC builds.
  if (plan.sbc?.enabled && (isCyberdeck || plan.sbc.placement === 'rear-bay')) {
    const cover = buildSbcAccessCover(plan, disposer);
    if (cover) {
      parts.push({
        id: 'sbc-access-cover',
        name: `${plan.sbc.name} Access Cover`,
        role: 'access-cover',
        materialHint: plan.materialHint,
        colorHex: '#334155',
        explodedOffsetMm: [0, 0, -48],
        solid: cover,
      });
    }
  }

  if (plan.includeWristRest) {
    parts.push(buildWristRestPart(plan, disposer));
  }

  return parts;
}
