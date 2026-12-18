import type { Shape3D } from 'replicad';
import {
  clipShapeWithTiltedPlane,
  createDeckPlane,
  createTiltedPlane,
  deckLocalToWorldXY,
  dropToZeroZ,
  extrudeRoundedRectWorld,
  makeVerticalCylinder,
  safeCutAll,
  safeFuseAll,
  tiltedPlaneZAtY,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePartSolidEntry, CasePlan } from '../types.js';
import { buildBatteryBayAdditions, buildBatteryBayCutouts } from './battery-bay.js';
import { buildResetHoleCutout, buildRgbDiffuserCutouts, buildUsbCutout } from './cutouts.js';
import { buildTrackballSocketParts } from './pointing-mounts.js';
import { buildSbcAccessCover, buildSbcBayAdditions, buildSbcBayCutouts } from './sbc-bay.js';

/**
 * Builds an ergonomic standalone angled wrist rest placed directly in front of the keyboard.
 */
export function buildWristRestPart(plan: CasePlan, disposer: CadDisposer): CasePartSolidEntry {
  const gapMm = 3.0;
  const depth = Math.max(40, plan.wristRestDepthMm);
  const centerY = -(plan.outerDepthMm * 0.5 + gapMm + depth * 0.5);
  const rearZ = Math.max(10.0, plan.frontHeightMm - 1.5);
  const frontZ = Math.min(rearZ - 2.0, 7.5);
  const slopeAngleRad = Math.atan2(rearZ - frontZ, depth);

  const rawBlock = extrudeRoundedRectWorld(
    0,
    centerY,
    0,
    rearZ + 12.0,
    plan.outerWidthMm,
    depth,
    plan.cornerRadiusMm,
    disposer,
  );
  const frontEdgeY = centerY - depth * 0.5;
  const slopePlane = disposer.track(
    createTiltedPlane(frontEdgeY, frontZ, Math.sin(slopeAngleRad), Math.cos(slopeAngleRad)),
  );
  const sloped = clipShapeWithTiltedPlane(rawBlock, slopePlane, 'below', disposer);
  const resting = dropToZeroZ(sloped, disposer);

  return {
    id: 'wrist-rest',
    name: 'Ergonomic Wrist Rest',
    role: 'wrist-rest',
    materialHint: plan.materialHint,
    colorHex: plan.colorHex,
    explodedOffsetMm: [0, -28, 0],
    solid: resting,
  };
}

/**
 * Builds a single-piece monoblock tray case (`mountStyle === 'tray'`), with sloped wedge rim,
 * heat-set insert PCB standoffs, peripheral bays/cutouts, and optional wrist rest.
 */
export function buildTrayCase(plan: CasePlan, disposer: CadDisposer): CasePartSolidEntry[] {
  const parts: CasePartSolidEntry[] = [];
  const warnings = plan.warnings;

  const rimPlane = disposer.track(
    createTiltedPlane(-plan.outerDepthMm * 0.5, plan.rimFrontZ, plan.sinAngle, plan.cosAngle),
  );
  const deckPlane = disposer.track(createDeckPlane(plan, 0));

  // Outer sloped wedge body.
  const outerBlock = extrudeRoundedRectWorld(
    0,
    0,
    0,
    plan.rimRearZ + 40.0,
    plan.outerWidthMm,
    plan.outerDepthMm,
    plan.cornerRadiusMm,
    disposer,
  );
  let body = clipShapeWithTiltedPlane(outerBlock, rimPlane, 'below', disposer);

  // Inner cavity cut.
  const innerRadius = Math.max(0.5, plan.cornerRadiusMm - plan.wallThicknessMm);
  const cavity = extrudeRoundedRectWorld(
    0,
    0,
    plan.bottomThicknessMm,
    plan.rimRearZ + 50.0,
    plan.innerWidthMm,
    plan.innerDepthMm,
    innerRadius,
    disposer,
  );
  body = safeCutAll(body, [cavity], disposer, warnings, 'tray-cavity');

  // PCB mounting standoffs aligned with plate mounting holes.
  const additions: Shape3D[] = [];
  const standoffCutters: Shape3D[] = [];
  const pcbBottomRefZ = plan.deckPcbTopZ - plan.pcbThicknessMm;

  for (const boss of plan.mountingBosses) {
    const [wx, wy] = deckLocalToWorldXY(boss.deckX, boss.deckY, plan);
    const topZ = tiltedPlaneZAtY(plan.deckCenterY, pcbBottomRefZ, plan.tanAngle, wy);
    if (topZ <= plan.bottomThicknessMm + 1.0) continue;

    additions.push(
      makeVerticalCylinder(
        wx,
        wy,
        plan.bottomThicknessMm - 0.4,
        topZ,
        plan.insertSpec.bossDiameterMm * 0.5,
        disposer,
      ),
    );
    const holeDepth = Math.min(plan.insertSpec.pocketDepthMm, topZ - plan.bottomThicknessMm - 0.6);
    if (holeDepth > 1.2) {
      standoffCutters.push(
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

  additions.push(...buildBatteryBayAdditions(plan, disposer));
  additions.push(...buildSbcBayAdditions(plan, disposer));
  body = safeFuseAll(body, additions, disposer, warnings, 'tray-bosses');

  // Apply all cutout tools.
  const cutters: Shape3D[] = [
    ...standoffCutters,
    buildUsbCutout(plan, disposer),
    ...buildRgbDiffuserCutouts(plan, disposer),
    ...buildBatteryBayCutouts(plan, disposer),
    ...buildSbcBayCutouts(plan, disposer),
  ];
  const resetHole = buildResetHoleCutout(plan, disposer);
  if (resetHole) {
    cutters.push(resetHole);
  }
  body = safeCutAll(body, cutters, disposer, warnings, 'tray-cutouts');

  parts.push({
    id: 'bottom-case',
    name: 'Tray Case Body',
    role: 'shell-bottom',
    materialHint: plan.materialHint,
    colorHex: plan.colorHex,
    explodedOffsetMm: [0, 0, 0],
    solid: dropToZeroZ(body, disposer),
  });

  // Standalone trackball socket & retaining ring if optical trackball is configured.
  for (const p of plan.peripherals) {
    if (p.kind === 'trackball') {
      parts.push(...buildTrackballSocketParts(p, plan, deckPlane, disposer, warnings));
    }
  }

  if (plan.sbc?.enabled && plan.sbc.placement === 'rear-bay') {
    const cover = buildSbcAccessCover(plan, disposer);
    if (cover) {
      parts.push({
        id: 'sbc-access-cover',
        name: `${plan.sbc.name} Access Cover`,
        role: 'access-cover',
        materialHint: plan.materialHint,
        colorHex: '#334155',
        explodedOffsetMm: [0, 0, -24],
        solid: cover,
      });
    }
  }

  if (plan.includeWristRest) {
    parts.push(buildWristRestPart(plan, disposer));
  }

  return parts;
}
