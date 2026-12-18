import type { Shape3D } from 'replicad';
import {
  extrudeRoundedRectWorld,
  makeCenteredBox,
  makeVerticalCylinder,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePlan } from '../types.js';

/**
 * Builds retention ribs / 18650 cradle rails inside the bottom cavity for the battery bay.
 */
export function buildBatteryBayAdditions(plan: CasePlan, disposer: CadDisposer): Shape3D[] {
  const bat = plan.battery;
  if (!bat?.enabled) {
    return [];
  }

  const additions: Shape3D[] = [];
  const halfLen = bat.bayLengthMm * 0.5;
  const halfWid = bat.bayWidthMm * 0.5;
  const ribWall = 1.6;
  const ribHeight = bat.formFactor === 'cylindrical' ? 5.0 : Math.min(3.0, bat.bayHeightMm * 0.6);
  const zMin = bat.floorZ - 0.4;
  const zMax = bat.floorZ + ribHeight;

  // Keep ribs safely away from outer walls.
  const maxAllowedX = plan.innerWidthMm * 0.5 - 1.0;
  const maxAllowedY = plan.innerDepthMm * 0.5 - 1.0;
  if (
    Math.abs(bat.centerX) + halfLen + ribWall > maxAllowedX ||
    Math.abs(bat.centerY) + halfWid + ribWall > maxAllowedY
  ) {
    return additions;
  }

  if (bat.formFactor === 'cylindrical') {
    // Two saddle retention rails flanking the 18650 cell with cable-lead clearance at the ends.
    const railLen = Math.min(bat.bayLengthMm * 0.72, 48);
    additions.push(
      makeCenteredBox(
        bat.centerX,
        bat.centerY - (halfWid + ribWall * 0.5),
        zMin,
        zMax,
        railLen,
        ribWall,
        disposer,
      ),
    );
    additions.push(
      makeCenteredBox(
        bat.centerX,
        bat.centerY + (halfWid + ribWall * 0.5),
        zMin,
        zMax,
        railLen,
        ribWall,
        disposer,
      ),
    );
    // End-stop tabs leaving a center notch for battery tabs/wires.
    const stopWid = Math.max(4.0, (bat.bayWidthMm - 8.0) * 0.5);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        additions.push(
          makeCenteredBox(
            bat.centerX + sx * (halfLen + ribWall * 0.5),
            bat.centerY + sy * (halfWid - stopWid * 0.5),
            zMin,
            zMax,
            ribWall,
            stopWid,
            disposer,
          ),
        );
      }
    }
  } else {
    // Pouch cell retention rails along long edges + corner stops with open cable channel.
    const railLen = Math.max(10, bat.bayLengthMm * 0.55);
    additions.push(
      makeCenteredBox(
        bat.centerX,
        bat.centerY - (halfWid + ribWall * 0.5),
        zMin,
        zMax,
        railLen,
        ribWall,
        disposer,
      ),
    );
    additions.push(
      makeCenteredBox(
        bat.centerX,
        bat.centerY + (halfWid + ribWall * 0.5),
        zMin,
        zMax,
        railLen,
        ribWall,
        disposer,
      ),
    );
    const tabSpan = Math.min(8.0, bat.bayWidthMm * 0.3);
    additions.push(
      makeCenteredBox(
        bat.centerX - (halfLen + ribWall * 0.5),
        bat.centerY,
        zMin,
        zMax,
        ribWall,
        tabSpan,
        disposer,
      ),
    );
  }

  return additions;
}

/**
 * Builds cutters for the battery locator recess, SPDT power switch cutout, and charge LED hole.
 */
export function buildBatteryBayCutouts(plan: CasePlan, disposer: CadDisposer): Shape3D[] {
  const bat = plan.battery;
  if (!bat?.enabled) {
    return [];
  }

  const cutters: Shape3D[] = [];
  const punchDepth = plan.wallThicknessMm * 3.5;

  // Shallow cell locator pocket when floor thickness comfortably permits >= 2.2 mm base wall.
  if (plan.bottomThicknessMm >= 2.8) {
    const pocketDepth = 0.6;
    cutters.push(
      extrudeRoundedRectWorld(
        bat.centerX,
        bat.centerY,
        bat.floorZ - pocketDepth,
        bat.floorZ + 0.8,
        bat.bayLengthMm,
        bat.bayWidthMm,
        bat.formFactor === 'cylindrical' ? 2.0 : 1.5,
        disposer,
      ),
    );
  }

  // SPDT slide power switch wall cutout.
  if (bat.powerSwitch) {
    const swW = 9.0;
    const swH = 4.6;
    const swZ = Math.max(
      plan.bottomThicknessMm + swH * 0.5 + 0.6,
      plan.seamFrontZ - swH * 0.5 - 2.0,
    );
    if (bat.switchSide === 'rear') {
      cutters.push(
        extrudeRoundedRectWorld(
          bat.switchPosMm,
          plan.outerDepthMm * 0.5,
          swZ - swH * 0.5,
          swZ + swH * 0.5,
          swW,
          punchDepth,
          0.9,
          disposer,
        ),
      );
    } else {
      const wallX = bat.switchSide === 'left' ? -plan.outerWidthMm * 0.5 : plan.outerWidthMm * 0.5;
      cutters.push(
        extrudeRoundedRectWorld(
          wallX,
          bat.switchPosMm,
          swZ - swH * 0.5,
          swZ + swH * 0.5,
          punchDepth,
          swW,
          0.9,
          disposer,
        ),
      );
    }
  }

  // Charge status LED light-pipe Ø2.2 mm pinhole adjacent to controller USB-C port.
  if (bat.chargeLedHole) {
    const ledOffset = plan.usbPort.centerX >= 0 ? -9.5 : 9.5;
    const ledZ = plan.usbPort.centerZ;
    if (plan.usbPort.side === 'top') {
      const raw = makeVerticalCylinder(0, 0, -punchDepth * 0.5, punchDepth * 0.5, 1.1, disposer);
      const horiz = disposer.track(raw.rotate(90, [0, 0, 0], [1, 0, 0]));
      cutters.push(
        disposer.track(
          horiz.translate([plan.usbPort.centerX + ledOffset, plan.outerDepthMm * 0.5, ledZ]),
        ),
      );
    } else {
      const wallX =
        plan.usbPort.side === 'left' ? -plan.outerWidthMm * 0.5 : plan.outerWidthMm * 0.5;
      const raw = makeVerticalCylinder(0, 0, -punchDepth * 0.5, punchDepth * 0.5, 1.1, disposer);
      const horiz = disposer.track(raw.rotate(90, [0, 0, 0], [0, 1, 0]));
      cutters.push(disposer.track(horiz.translate([wallX, plan.usbPort.centerY + 9.5, ledZ])));
    }
  }

  return cutters;
}
