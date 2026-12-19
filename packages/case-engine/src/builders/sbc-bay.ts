import type { Shape3D } from 'replicad';
import { extrudeRoundedRectWorld, makeVerticalCylinder } from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type { CasePlan } from '../types.js';

/**
 * Generates the 4 M2.5 mounting bosses / standoffs positioned at exact SBC mounting hole spacing.
 */
export function buildSbcBayAdditions(plan: CasePlan, disposer: CadDisposer): Shape3D[] {
  const sbc = plan.sbc;
  if (!sbc?.enabled) {
    return [];
  }

  const additions: Shape3D[] = [];
  const hx = sbc.mountingHoleSpacingX * 0.5;
  const hy = sbc.mountingHoleSpacingY * 0.5;
  const bossRadius = 3.4; // Ø6.8 mm boss for M2.5 heat-set inserts.

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      additions.push(
        makeVerticalCylinder(
          sbc.centerX + sx * hx,
          sbc.centerY + sy * hy,
          sbc.floorZ - 0.5,
          sbc.standoffTopZ,
          bossRadius,
          disposer,
        ),
      );
    }
  }

  return additions;
}

/**
 * Builds all cutters for the SBC bay:
 * - 4 M2.5 heat-set insert pockets inside the standoffs
 * - Port cutouts mapped to the outer walls (HDMI, USB-A, USB-C PD, Ethernet, audio, microSD, GPIO)
 * - Side/rear ventilation slot grilles
 * - Bottom fan aperture + 4 M3 mounting holes (for fan-30mm / fan-40mm)
 */
export function buildSbcBayCutouts(plan: CasePlan, disposer: CadDisposer): Shape3D[] {
  const sbc = plan.sbc;
  if (!sbc?.enabled) {
    return [];
  }

  const cutters: Shape3D[] = [];
  const hx = sbc.mountingHoleSpacingX * 0.5;
  const hy = sbc.mountingHoleSpacingY * 0.5;

  // M2.5 heat-set insert / pilot holes (Ø3.6 mm × 3.8 mm deep).
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      cutters.push(
        makeVerticalCylinder(
          sbc.centerX + sx * hx,
          sbc.centerY + sy * hy,
          sbc.floorZ + 0.4,
          sbc.standoffTopZ + 1.0,
          1.8,
          disposer,
        ),
      );
    }
  }

  const wallPunch = plan.wallThicknessMm * 4.0 + 4.0;
  const outerMaxY = plan.outerDepthMm * 0.5;
  const outerMinX = -plan.outerWidthMm * 0.5;
  const outerMaxX = plan.outerWidthMm * 0.5;

  // Map SBC mechanical port specs to accessible outer enclosure walls.
  for (const port of sbc.ports) {
    const zMin = Math.max(plan.bottomThicknessMm + 0.5, port.centerZ - port.heightMm * 0.5);
    const zMax = port.centerZ + port.heightMm * 0.5;
    if (zMax <= zMin + 0.8) continue;

    if (port.side === 'front' || port.side === 'rear') {
      // Rear-bay SBC ports face outward through the rear (+Y) wall for cable access.
      if (port.type === 'gpio-40pin' && !sbc.exposeGpioSlot) continue;
      if (port.side === 'rear' && port.type === 'csi') continue;
      const clampedX = Math.max(
        -plan.innerWidthMm * 0.5 + port.widthMm * 0.5 + 1.0,
        Math.min(plan.innerWidthMm * 0.5 - port.widthMm * 0.5 - 1.0, port.centerAlongWallMm),
      );
      cutters.push(
        extrudeRoundedRectWorld(
          clampedX,
          outerMaxY,
          zMin,
          zMax,
          port.widthMm,
          wallPunch,
          Math.min(1.0, port.heightMm * 0.25),
          disposer,
        ),
      );
    } else if (port.side === 'left' || port.side === 'right') {
      const targetX = port.side === 'left' ? outerMinX : outerMaxX;
      const spanDist = Math.abs(
        targetX -
          (sbc.centerX + (port.side === 'left' ? -sbc.pcbWidthMm * 0.5 : sbc.pcbWidthMm * 0.5)),
      );
      // Only punch directly through the side wall if the SBC is reasonably close to that wall.
      if (spanDist <= 28.0) {
        const clampedY = Math.max(
          -plan.innerDepthMm * 0.5 + port.widthMm * 0.5 + 1.0,
          Math.min(plan.innerDepthMm * 0.5 - port.widthMm * 0.5 - 1.0, port.centerAlongWallMm),
        );
        cutters.push(
          extrudeRoundedRectWorld(
            targetX,
            clampedY,
            zMin,
            zMax,
            wallPunch,
            port.widthMm,
            Math.min(1.0, port.heightMm * 0.25),
            disposer,
          ),
        );
      }
    }
  }

  // Rear ventilation slot grille next to the SBC (avoiding overlapping port zones when possible).
  const ventStartZ = Math.max(plan.bottomThicknessMm + 3.0, plan.rimRearZ - 14.0);
  const ventEndZ = ventStartZ + 7.0;
  if (ventEndZ < plan.seamCenterZ - 1.0) {
    const ventAnchorX =
      sbc.centerX +
      (sbc.centerX <= 0 ? sbc.bayWidthMm * 0.5 + 14.0 : -(sbc.bayWidthMm * 0.5 + 14.0));
    if (Math.abs(ventAnchorX) + 18 < plan.innerWidthMm * 0.5) {
      for (let i = 0; i < 4; i++) {
        cutters.push(
          extrudeRoundedRectWorld(
            ventAnchorX + (i - 1.5) * 6.0,
            outerMaxY,
            ventStartZ,
            ventEndZ,
            2.6,
            wallPunch,
            1.0,
            disposer,
          ),
        );
      }
    }
  }

  // Active cooling fan aperture + 4 M3 mounting holes punched through the floor.
  if (sbc.cooling === 'fan-30mm' || sbc.cooling === 'fan-40mm') {
    const is40 = sbc.cooling === 'fan-40mm';
    const fanBoreRadius = is40 ? 19.0 : 14.0;
    const holePitchHalf = is40 ? 16.0 : 12.0;

    // Main circular intake bore.
    cutters.push(
      makeVerticalCylinder(
        sbc.centerX,
        sbc.centerY,
        -1.0,
        plan.bottomThicknessMm + 2.0,
        fanBoreRadius,
        disposer,
      ),
    );
    // 4 M3 fan mounting holes.
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        cutters.push(
          makeVerticalCylinder(
            sbc.centerX + sx * holePitchHalf,
            sbc.centerY + sy * holePitchHalf,
            -1.0,
            plan.bottomThicknessMm + 2.0,
            1.6,
            disposer,
          ),
        );
      }
    }
  } else {
    // Passive cooling floor vents directly beneath SBC.
    for (let i = -2; i <= 2; i++) {
      cutters.push(
        extrudeRoundedRectWorld(
          sbc.centerX + i * 8.0,
          sbc.centerY,
          -1.0,
          plan.bottomThicknessMm + 2.0,
          3.2,
          Math.min(30, sbc.pcbLengthMm * 0.7),
          1.2,
          disposer,
        ),
      );
    }
  }

  return cutters;
}

/**
 * Builds an optional removable bottom SBC access hatch cover solid (`sbc-access-cover`).
 */
export function buildSbcAccessCover(plan: CasePlan, disposer: CadDisposer): Shape3D | null {
  const sbc = plan.sbc;
  if (!sbc?.enabled) {
    return null;
  }

  const coverW = sbc.bayWidthMm + 8.0;
  const coverD = sbc.bayLengthMm + 8.0;
  const coverThick = 2.0;
  let cover = extrudeRoundedRectWorld(
    sbc.centerX,
    sbc.centerY,
    -coverThick,
    0,
    coverW,
    coverD,
    3.0,
    disposer,
  );

  // Corner M2.5 screw holes.
  const sxOff = coverW * 0.5 - 3.5;
  const syOff = coverD * 0.5 - 3.5;
  const cutters: Shape3D[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      cutters.push(
        makeVerticalCylinder(
          sbc.centerX + sx * sxOff,
          sbc.centerY + sy * syOff,
          -coverThick - 1,
          1,
          1.45,
          disposer,
        ),
      );
    }
  }

  // Ventilation slots or fan grille on the access hatch.
  if (sbc.cooling === 'fan-30mm' || sbc.cooling === 'fan-40mm') {
    const fanR = sbc.cooling === 'fan-40mm' ? 19.0 : 14.0;
    cutters.push(
      makeVerticalCylinder(sbc.centerX, sbc.centerY, -coverThick - 1, 1, fanR, disposer),
    );
  } else {
    for (let i = -2; i <= 2; i++) {
      cutters.push(
        extrudeRoundedRectWorld(
          sbc.centerX + i * 9.0,
          sbc.centerY,
          -coverThick - 1,
          1,
          3.4,
          coverD * 0.55,
          1.4,
          disposer,
        ),
      );
    }
  }

  for (const c of cutters) {
    try {
      cover = disposer.track(cover.cut(c));
    } catch {
      // Skip failing vent cut defensively.
    }
  }

  return cover;
}
