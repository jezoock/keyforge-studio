import { getDisplaySpec } from '@keyforge/plate-engine';
import type { Plane, Shape3D } from 'replicad';
import {
  extrudeCylinderOnPlane,
  extrudeRoundedRectOnPlane,
  extrudeRoundedRectWorld,
  makeVerticalCylinder,
  rotateShapeZ,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePlan } from '../types.js';

/** Builds the controller USB-C cutout through the enclosure perimeter wall. */
export function buildUsbCutout(plan: CasePlan, disposer: CadDisposer): Shape3D {
  const { usbPort, outerWidthMm, outerDepthMm, wallThicknessMm } = plan;
  const punchDepth = wallThicknessMm * 3.5;

  if (usbPort.side === 'top') {
    const raw = extrudeRoundedRectWorld(
      0,
      0,
      -usbPort.heightMm * 0.5,
      usbPort.heightMm * 0.5,
      usbPort.widthMm,
      punchDepth,
      1.8,
      disposer,
    );
    return disposer.track(raw.translate([usbPort.centerX, outerDepthMm * 0.5, usbPort.centerZ]));
  }

  const wallX = usbPort.side === 'left' ? -outerWidthMm * 0.5 : outerWidthMm * 0.5;
  const raw = extrudeRoundedRectWorld(
    0,
    0,
    -usbPort.heightMm * 0.5,
    usbPort.heightMm * 0.5,
    punchDepth,
    usbPort.widthMm,
    1.8,
    disposer,
  );
  return disposer.track(raw.translate([wallX, usbPort.centerY, usbPort.centerZ]));
}

/** Builds the underside Ø4.0 mm reset switch access pinhole through the case floor. */
export function buildResetHoleCutout(plan: CasePlan, disposer: CadDisposer): Shape3D | null {
  if (!plan.resetHole.enabled) {
    return null;
  }
  return makeVerticalCylinder(
    plan.resetHole.x,
    plan.resetHole.y,
    -1.0,
    plan.bottomThicknessMm + 2.0,
    plan.resetHole.diameterMm * 0.5,
    disposer,
  );
}

/**
 * Builds perimeter RGB underglow diffuser slots on left, right, and front lower walls
 * when `rgbUnderglow > 0`.
 */
export function buildRgbDiffuserCutouts(plan: CasePlan, disposer: CadDisposer): Shape3D[] {
  if (plan.rgbUnderglowCount <= 0) {
    return [];
  }
  const slotHeight = 2.0;
  const slotZMin = plan.bottomThicknessMm + 0.8;
  const slotZMax = slotZMin + slotHeight;
  const maxAllowedZ = plan.seamFrontZ - 1.8;
  if (slotZMax > maxAllowedZ) {
    return [];
  }

  const cutters: Shape3D[] = [];
  const punchDepth = plan.wallThicknessMm * 3.0;
  const frontSlotLen = Math.min(plan.innerWidthMm * 0.65, 160);
  if (frontSlotLen >= 20) {
    cutters.push(
      extrudeRoundedRectWorld(
        0,
        -plan.outerDepthMm * 0.5,
        slotZMin,
        slotZMax,
        frontSlotLen,
        punchDepth,
        0.7,
        disposer,
      ),
    );
  }
  const sideSlotLen = Math.min(plan.innerDepthMm * 0.5, 65);
  if (sideSlotLen >= 20) {
    cutters.push(
      extrudeRoundedRectWorld(
        -plan.outerWidthMm * 0.5,
        plan.deckCenterY,
        slotZMin,
        slotZMax,
        punchDepth,
        sideSlotLen,
        0.7,
        disposer,
      ),
    );
    cutters.push(
      extrudeRoundedRectWorld(
        plan.outerWidthMm * 0.5,
        plan.deckCenterY,
        slotZMin,
        slotZMax,
        punchDepth,
        sideSlotLen,
        0.7,
        disposer,
      ),
    );
  }
  return cutters;
}

/**
 * Builds top-bezel openings for EC11 rotary encoders and OLED/nice!view displays
 * in the tilted `deckPlane` coordinate frame.
 */
export function buildTopPeripheralCutouts(
  plan: CasePlan,
  deckPlane: Plane,
  disposer: CadDisposer,
): Shape3D[] {
  const cutters: Shape3D[] = [];
  const throughMin = -12.0;
  const throughMax = plan.bezelLipMm + 16.0;

  for (const p of plan.peripherals) {
    if (p.kind === 'encoder') {
      cutters.push(
        extrudeCylinderOnPlane(
          deckPlane,
          p.deckX,
          p.deckY,
          throughMin,
          throughMax - throughMin,
          9.5,
          disposer,
        ),
      );
    } else if (p.kind === 'display') {
      const model =
        p.model === 'ssd1306-091' || p.model === 'ssd1306-096' || p.model === 'nice-view'
          ? p.model
          : 'ssd1306-091';
      const spec = getDisplaySpec(model);
      // Display viewing window through the top bezel.
      const window = extrudeRoundedRectOnPlane(
        deckPlane,
        0,
        0,
        throughMin,
        throughMax,
        spec.bezelWidthMm + 0.5,
        spec.bezelHeightMm + 0.5,
        0.8,
        disposer,
      );
      const placedWindow = rotateThenPlaceOnPlane(
        window,
        deckPlane,
        p.deckX,
        p.deckY,
        p.angleDeg,
        disposer,
      );
      cutters.push(placedWindow);

      // Underside stepped recess for the OLED PCB carrier.
      const recess = extrudeRoundedRectOnPlane(
        deckPlane,
        0,
        0,
        -6.0,
        Math.max(0.8, plan.bezelLipMm - 1.4),
        spec.plateWidthMm + 0.4,
        spec.plateHeightMm + 0.4,
        0.6,
        disposer,
      );
      const placedRecess = rotateThenPlaceOnPlane(
        recess,
        deckPlane,
        p.deckX,
        p.deckY,
        p.angleDeg,
        disposer,
      );
      cutters.push(placedRecess);
    }
  }

  return cutters;
}

/**
 * Builds a rounded-rectangle cutter on a local Z-up frame at origin, rotates around Z,
 * and translates + aligns it onto `deckPlane` at `(localCx, localCy)`.
 */
export function rotateThenPlaceOnPlane(
  originShape: Shape3D,
  deckPlane: Plane,
  localCx: number,
  localCy: number,
  angleDeg: number,
  disposer: CadDisposer,
): Shape3D {
  const rotated = rotateShapeZ(originShape, angleDeg, 0, 0, disposer);
  const worldPt = deckPlane.toWorldCoords([localCx, localCy, 0]);
  disposer.track(worldPt);
  // Compute plane tilt angle around X axis from deckPlane.zDir = (0, -sin, cos).
  const tiltDeg = (Math.atan2(-deckPlane.zDir.y, deckPlane.zDir.z) * 180) / Math.PI;
  const tilted =
    Math.abs(tiltDeg) > 1e-4
      ? disposer.track(rotated.rotate(tiltDeg, [0, 0, 0], [1, 0, 0]))
      : rotated;
  return disposer.track(tilted.translate([worldPt.x, worldPt.y, worldPt.z]));
}
