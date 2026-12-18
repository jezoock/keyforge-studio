import type { ControllerSpec, Point2D } from '@keyforge/core-model';

/**
 * Single source of truth mapping a controller's physical side & 1-based position
 * (from `@keyforge/core-model`'s `controllers.ts`) to its schematic pin / PCB pad number.
 *
 * - 24-pin Pro Micro / Nice!Nano: left 1..12 top-to-bottom, right 13..24 top-to-bottom.
 * - 14-pin Seeed XIAO: left 1..7 top-to-bottom, right 8..14 top-to-bottom.
 */
export function getControllerPinNumber(
  controller: Pick<ControllerSpec, 'pinCount'>,
  side: 'left' | 'right',
  position: number,
): string {
  const half = controller.pinCount / 2;
  return String(side === 'left' ? position : half + position);
}

/**
 * Converts a schematic symbol pin's local coordinates `(px, py)` (Y-up in KiCad `lib_symbols`)
 * into world schematic sheet coordinates (Y-down in KiCad `.kicad_sch`).
 */
export function symbolPinToSheetPoint(
  symbolX: number,
  symbolY: number,
  pinLocalX: number,
  pinLocalY: number,
  symbolRotationDeg = 0,
): Point2D {
  const rad = (symbolRotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = pinLocalX * cos - pinLocalY * sin;
  const ry = pinLocalX * sin + pinLocalY * cos;
  return {
    x: roundCoord(symbolX + rx),
    y: roundCoord(symbolY - ry),
  };
}

/**
 * Direction unit vector pointing OUTWARD from a schematic symbol pin into the sheet (Y-down).
 * In KiCad `lib_symbols`, pin `angle` points INTO the symbol body from the connection point:
 * - 0 deg   -> body is to the right  -> outward wire goes LEFT  (-1, 0)
 * - 180 deg -> body is to the left   -> outward wire goes RIGHT (+1, 0)
 * - 90 deg  -> body is above (Y-up)  -> outward wire goes DOWN  (0, +1)
 * - 270 deg -> body is below (Y-up)  -> outward wire goes UP    (0, -1)
 */
export function pinOutwardUnitVector(pinAngleDeg: number, symbolRotationDeg = 0): Point2D {
  const total = (((pinAngleDeg + symbolRotationDeg) % 360) + 360) % 360;
  const rad = (total * Math.PI) / 180;
  // Inward in Y-up is (cos, sin); outward in Y-up is (-cos, -sin); in Y-down is (-cos, +sin).
  return {
    x: roundCoord(-Math.cos(rad)),
    y: roundCoord(Math.sin(rad)),
  };
}

/**
 * Transforms a footprint-local offset `(localX, localY)` into KiCad PCB world coordinates (Y-down).
 * KiCad PCB rotation angles rotate CCW visually in Y-down space:
 * `x' = x*cos(a) + y*sin(a)`, `y' = -x*sin(a) + y*cos(a)`.
 */
export function pcbLocalToWorld(
  footprintX: number,
  footprintY: number,
  localX: number,
  localY: number,
  rotationDeg = 0,
): Point2D {
  if (rotationDeg === 0) {
    return { x: footprintX + localX, y: footprintY + localY };
  }
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: footprintX + localX * cos + localY * sin,
    y: footprintY - localX * sin + localY * cos,
  };
}

export function roundCoord(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) || Math.abs(rounded) === 0 ? 0 : rounded;
}

export function flipLayerForSide(layer: string, side: 'F.Cu' | 'B.Cu'): string {
  if (side === 'F.Cu') {
    return layer;
  }
  if (layer.startsWith('F.')) {
    return `B.${layer.slice(2)}`;
  }
  return layer;
}
