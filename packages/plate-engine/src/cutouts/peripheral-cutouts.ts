import {
  type DisplayModel,
  rotatePointMm,
  type TrackballModel,
  type TrackpadModel,
} from '@keyforge/core-model';
import {
  createCirclePolygon,
  createRectPolygon,
  createRoundedRectPolygon,
  ensureWinding,
  offsetPolygonOutward,
  transformPolygon,
} from '../geometry/polygon-2d.js';
import type { CircleCutout, PlateCutout, Point2D, Polygon2D } from '../types.js';

export const ENCODER_SWITCH_CUTOUT_MM = 14.0;
export const ENCODER_BEZEL_DIAMETER_MM = 19.0;

interface DisplayCutoutSpec {
  plateWidthMm: number;
  plateHeightMm: number;
  bezelWidthMm: number;
  bezelHeightMm: number;
  mountingOffsetXMm: number;
  mountingOffsetYMm: number;
  mountingHoleDiameterMm: number;
}

const DISPLAY_SPECS: Record<DisplayModel, DisplayCutoutSpec> = {
  'ssd1306-091': {
    plateWidthMm: 38.4,
    plateHeightMm: 12.4,
    bezelWidthMm: 24.0,
    bezelHeightMm: 7.5,
    mountingOffsetXMm: 21.5,
    mountingOffsetYMm: 3.5,
    mountingHoleDiameterMm: 2.2,
  },
  'ssd1306-096': {
    plateWidthMm: 27.7,
    plateHeightMm: 28.2,
    bezelWidthMm: 23.0,
    bezelHeightMm: 13.0,
    mountingOffsetXMm: 16.5,
    mountingOffsetYMm: 12.0,
    mountingHoleDiameterMm: 2.2,
  },
  'nice-view': {
    plateWidthMm: 36.4,
    plateHeightMm: 14.4,
    bezelWidthMm: 28.5,
    bezelHeightMm: 9.5,
    mountingOffsetXMm: 20.5,
    mountingOffsetYMm: 5.0,
    mountingHoleDiameterMm: 2.2,
  },
};

interface TrackpadRectSpec {
  shape: 'rect';
  plateWidthMm: number;
  plateHeightMm: number;
  plateRadiusMm: number;
  bezelWidthMm: number;
  bezelHeightMm: number;
  bezelRadiusMm: number;
  ffcWidthMm: number;
  ffcHeightMm: number;
}

interface TrackpadCircleSpec {
  shape: 'circle';
  plateDiameterMm: number;
  bezelDiameterMm: number;
  ffcWidthMm: number;
  ffcHeightMm: number;
}

const TRACKPAD_SPECS: Record<TrackpadModel, TrackpadRectSpec | TrackpadCircleSpec> = {
  'azoteq-tps43': {
    shape: 'rect',
    plateWidthMm: 43.4,
    plateHeightMm: 40.4,
    plateRadiusMm: 2.0,
    bezelWidthMm: 41.4,
    bezelHeightMm: 38.4,
    bezelRadiusMm: 1.5,
    ffcWidthMm: 10.0,
    ffcHeightMm: 2.5,
  },
  'azoteq-tps65': {
    shape: 'rect',
    plateWidthMm: 65.4,
    plateHeightMm: 49.4,
    plateRadiusMm: 2.5,
    bezelWidthMm: 63.4,
    bezelHeightMm: 47.4,
    bezelRadiusMm: 2.0,
    ffcWidthMm: 10.0,
    ffcHeightMm: 2.5,
  },
  'cirque-23': {
    shape: 'circle',
    plateDiameterMm: 23.4,
    bezelDiameterMm: 21.4,
    ffcWidthMm: 12.0,
    ffcHeightMm: 2.5,
  },
  'cirque-35': {
    shape: 'circle',
    plateDiameterMm: 35.4,
    bezelDiameterMm: 33.4,
    ffcWidthMm: 12.0,
    ffcHeightMm: 2.5,
  },
  'cirque-40': {
    shape: 'circle',
    plateDiameterMm: 40.4,
    bezelDiameterMm: 38.4,
    ffcWidthMm: 12.0,
    ffcHeightMm: 2.5,
  },
};

interface OpticalTrackballSpec {
  kind: 'optical';
  ballDiameterMm: number;
  plateSocketDiameterMm: number;
  bezelWindowDiameterMm: number;
  mountBoltCircleRadiusMm: number;
  mountHoleDiameterMm: number;
}

interface BreakoutTrackballSpec {
  kind: 'breakout';
  plateWidthMm: number;
  plateHeightMm: number;
  plateRadiusMm: number;
  bezelWindowDiameterMm: number;
  mountPitchXMm: number;
  mountPitchYMm: number;
  mountHoleDiameterMm: number;
}

const TRACKBALL_SPECS: Record<TrackballModel, OpticalTrackballSpec | BreakoutTrackballSpec> = {
  'pmw3360-25': {
    kind: 'optical',
    ballDiameterMm: 25.0,
    plateSocketDiameterMm: 29.0,
    bezelWindowDiameterMm: 26.2,
    mountBoltCircleRadiusMm: 17.5,
    mountHoleDiameterMm: 2.7,
  },
  'pmw3360-34': {
    kind: 'optical',
    ballDiameterMm: 34.0,
    plateSocketDiameterMm: 38.0,
    bezelWindowDiameterMm: 35.2,
    mountBoltCircleRadiusMm: 22.0,
    mountHoleDiameterMm: 2.7,
  },
  'pmw3360-38': {
    kind: 'optical',
    ballDiameterMm: 38.0,
    plateSocketDiameterMm: 42.0,
    bezelWindowDiameterMm: 39.2,
    mountBoltCircleRadiusMm: 24.0,
    mountHoleDiameterMm: 2.7,
  },
  'pmw3389-34': {
    kind: 'optical',
    ballDiameterMm: 34.0,
    plateSocketDiameterMm: 38.0,
    bezelWindowDiameterMm: 35.2,
    mountBoltCircleRadiusMm: 22.0,
    mountHoleDiameterMm: 2.7,
  },
  'pimoroni-i2c': {
    kind: 'breakout',
    plateWidthMm: 25.4,
    plateHeightMm: 22.4,
    plateRadiusMm: 2.0,
    bezelWindowDiameterMm: 12.0,
    mountPitchXMm: 20.0,
    mountPitchYMm: 17.0,
    mountHoleDiameterMm: 2.2,
  },
};

export interface PeripheralCutoutBundle {
  primary: PlateCutout[];
  /** Optional mounting holes or FFC candidates that require clearance validation against the layer. */
  secondary: PlateCutout[];
  /** Alternative FFC ribbon slot positions (ordered best-first) for trackpads. */
  ffcCandidates?: PlateCutout[];
}

function makeCircleCutout(
  id: string,
  kind: PlateCutout['kind'],
  center: Point2D,
  nominalRadius: number,
  edgeOffset: number,
  label?: string,
  keyId?: string,
  segments = 48,
): PlateCutout {
  const radius = Math.max(0.25, nominalRadius + edgeOffset);
  const circle: CircleCutout = { cx: center.x, cy: center.y, radius };
  return {
    id,
    kind,
    ...(label ? { label } : {}),
    ...(keyId ? { keyId } : {}),
    circle,
    polygon: ensureWinding(createCirclePolygon(center.x, center.y, radius, segments), true),
  };
}

function makePolygonCutout(
  id: string,
  kind: PlateCutout['kind'],
  localPoly: Polygon2D,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  label?: string,
  keyId?: string,
): PlateCutout {
  const winding = ensureWinding(localPoly, true);
  const compensated = offsetPolygonOutward(winding, edgeOffset);
  return {
    id,
    kind,
    ...(label ? { label } : {}),
    ...(keyId ? { keyId } : {}),
    polygon: transformPolygon(compensated, center, angleDeg),
  };
}

export function generateEncoderPlateCutouts(
  idSuffix: string,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  keyId?: string,
): PeripheralCutoutBundle {
  return {
    primary: [
      makePolygonCutout(
        `enc-${idSuffix}`,
        'encoder',
        createRectPolygon(
          -ENCODER_SWITCH_CUTOUT_MM / 2,
          -ENCODER_SWITCH_CUTOUT_MM / 2,
          ENCODER_SWITCH_CUTOUT_MM,
          ENCODER_SWITCH_CUTOUT_MM,
        ),
        center,
        angleDeg,
        edgeOffset,
        'EC11 Encoder',
        keyId,
      ),
    ],
    secondary: [],
  };
}

export function generateEncoderBezelCutout(
  idSuffix: string,
  center: Point2D,
  edgeOffset: number,
  keyId?: string,
): PlateCutout {
  return makeCircleCutout(
    `bezel-enc-${idSuffix}`,
    'bezel-window',
    center,
    ENCODER_BEZEL_DIAMETER_MM / 2,
    edgeOffset,
    'EC11 Knob Clearance',
    keyId,
  );
}

export function generateDisplayPlateCutouts(
  idSuffix: string,
  model: DisplayModel,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  includeMountingHoles: boolean,
  keyId?: string,
): PeripheralCutoutBundle {
  const spec = DISPLAY_SPECS[model];
  const primary: PlateCutout[] = [
    makePolygonCutout(
      `oled-${idSuffix}`,
      'display',
      createRectPolygon(
        -spec.plateWidthMm / 2,
        -spec.plateHeightMm / 2,
        spec.plateWidthMm,
        spec.plateHeightMm,
      ),
      center,
      angleDeg,
      edgeOffset,
      `OLED ${model}`,
      keyId,
    ),
  ];

  const secondary: PlateCutout[] = [];
  if (includeMountingHoles) {
    const holeOffsets: readonly Point2D[] = [
      { x: -spec.mountingOffsetXMm, y: -spec.mountingOffsetYMm },
      { x: spec.mountingOffsetXMm, y: -spec.mountingOffsetYMm },
      { x: spec.mountingOffsetXMm, y: spec.mountingOffsetYMm },
      { x: -spec.mountingOffsetXMm, y: spec.mountingOffsetYMm },
    ];
    for (let i = 0; i < holeOffsets.length; i++) {
      const off = holeOffsets[i];
      if (!off) continue;
      const rotated = rotatePointMm(off, { x: 0, y: 0 }, angleDeg);
      const holeCenter = { x: center.x + rotated.x, y: center.y + rotated.y };
      secondary.push(
        makeCircleCutout(
          `oled-${idSuffix}-m2-${i}`,
          'mounting-hole',
          holeCenter,
          spec.mountingHoleDiameterMm / 2,
          0,
          `OLED M2 mount ${i + 1}`,
          keyId,
          32,
        ),
      );
    }
  }

  return { primary, secondary };
}

export function generateDisplayBezelCutout(
  idSuffix: string,
  model: DisplayModel,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  keyId?: string,
): PlateCutout {
  const spec = DISPLAY_SPECS[model];
  return makePolygonCutout(
    `bezel-oled-${idSuffix}`,
    'bezel-window',
    createRoundedRectPolygon(
      -spec.bezelWidthMm / 2,
      -spec.bezelHeightMm / 2,
      spec.bezelWidthMm,
      spec.bezelHeightMm,
      0.8,
      4,
    ),
    center,
    angleDeg,
    edgeOffset,
    `OLED ${model} window`,
    keyId,
  );
}

export function generateTrackpadPlateCutouts(
  idSuffix: string,
  model: TrackpadModel,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  includeFfcSlot: boolean,
  keyId?: string,
): PeripheralCutoutBundle {
  const spec = TRACKPAD_SPECS[model];
  const primary: PlateCutout[] = [];
  let halfW = 0;
  let halfH = 0;

  if (spec.shape === 'rect') {
    halfW = spec.plateWidthMm / 2;
    halfH = spec.plateHeightMm / 2;
    primary.push(
      makePolygonCutout(
        `tp-${idSuffix}`,
        'trackpad',
        createRoundedRectPolygon(
          -halfW,
          -halfH,
          spec.plateWidthMm,
          spec.plateHeightMm,
          spec.plateRadiusMm,
          6,
        ),
        center,
        angleDeg,
        edgeOffset,
        `Trackpad ${model}`,
        keyId,
      ),
    );
  } else {
    const radius = spec.plateDiameterMm / 2;
    halfW = radius;
    halfH = radius;
    primary.push(
      makeCircleCutout(
        `tp-${idSuffix}`,
        'trackpad',
        center,
        radius,
        edgeOffset,
        `Trackpad ${model}`,
        keyId,
        48,
      ),
    );
  }

  const ffcCandidates: PlateCutout[] = [];
  if (includeFfcSlot) {
    const gapMm = 2.0;
    const ffcW = spec.ffcWidthMm;
    const ffcH = spec.ffcHeightMm;
    // Try bottom, top, right, left so the ribbon slot avoids switches and plate edges cleanly.
    const placements: ReadonlyArray<{
      side: string;
      dx: number;
      dy: number;
      w: number;
      h: number;
    }> = [
      { side: 'bottom', dx: 0, dy: halfH + gapMm + ffcH / 2, w: ffcW, h: ffcH },
      { side: 'top', dx: 0, dy: -(halfH + gapMm + ffcH / 2), w: ffcW, h: ffcH },
      { side: 'right', dx: halfW + gapMm + ffcH / 2, dy: 0, w: ffcH, h: ffcW },
      { side: 'left', dx: -(halfW + gapMm + ffcH / 2), dy: 0, w: ffcH, h: ffcW },
    ];
    for (const p of placements) {
      const localOffset = rotatePointMm({ x: p.dx, y: p.dy }, { x: 0, y: 0 }, angleDeg);
      const slotCenter = { x: center.x + localOffset.x, y: center.y + localOffset.y };
      ffcCandidates.push(
        makePolygonCutout(
          `tp-${idSuffix}-ffc`,
          'ffc-slot',
          createRoundedRectPolygon(-p.w / 2, -p.h / 2, p.w, p.h, 0.5, 3),
          slotCenter,
          angleDeg,
          edgeOffset,
          `FFC Slot (${model}, ${p.side})`,
          keyId,
        ),
      );
    }
  }

  return { primary, secondary: [], ...(includeFfcSlot ? { ffcCandidates } : {}) };
}

export function generateTrackpadBezelCutout(
  idSuffix: string,
  model: TrackpadModel,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  keyId?: string,
): PlateCutout {
  const spec = TRACKPAD_SPECS[model];
  if (spec.shape === 'rect') {
    return makePolygonCutout(
      `bezel-tp-${idSuffix}`,
      'bezel-window',
      createRoundedRectPolygon(
        -spec.bezelWidthMm / 2,
        -spec.bezelHeightMm / 2,
        spec.bezelWidthMm,
        spec.bezelHeightMm,
        spec.bezelRadiusMm,
        6,
      ),
      center,
      angleDeg,
      edgeOffset,
      `Trackpad ${model} window`,
      keyId,
    );
  }
  return makeCircleCutout(
    `bezel-tp-${idSuffix}`,
    'bezel-window',
    center,
    spec.bezelDiameterMm / 2,
    edgeOffset,
    `Trackpad ${model} window`,
    keyId,
    48,
  );
}

export function generateTrackballPlateCutouts(
  idSuffix: string,
  model: TrackballModel,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  includeMountingHoles: boolean,
  keyId?: string,
): PeripheralCutoutBundle {
  const spec = TRACKBALL_SPECS[model];
  if (spec.kind === 'optical') {
    const primary: PlateCutout[] = [
      makeCircleCutout(
        `tb-${idSuffix}`,
        'trackball',
        center,
        spec.plateSocketDiameterMm / 2,
        edgeOffset,
        `Trackball ${model} socket`,
        keyId,
        48,
      ),
    ];

    const secondary: PlateCutout[] = [];
    if (includeMountingHoles) {
      for (let i = 0; i < 4; i++) {
        const theta = ((45 + i * 90 + angleDeg) * Math.PI) / 180;
        const holeCenter = {
          x: center.x + Math.cos(theta) * spec.mountBoltCircleRadiusMm,
          y: center.y + Math.sin(theta) * spec.mountBoltCircleRadiusMm,
        };
        secondary.push(
          makeCircleCutout(
            `tb-${idSuffix}-m25-${i}`,
            'mounting-hole',
            holeCenter,
            spec.mountHoleDiameterMm / 2,
            0,
            `Trackball M2.5 cup mount ${i + 1}`,
            keyId,
            32,
          ),
        );
      }
    }

    return { primary, secondary };
  }

  // Pimoroni I2C breakout: its 20×17 mm M2 mounting holes lie inside the 25.4×22.4 mm plate pocket,
  // so those holes are emitted on top-bezel and bottom-plate to preserve non-overlapping geometry.
  return {
    primary: [
      makePolygonCutout(
        `tb-${idSuffix}`,
        'trackball',
        createRoundedRectPolygon(
          -spec.plateWidthMm / 2,
          -spec.plateHeightMm / 2,
          spec.plateWidthMm,
          spec.plateHeightMm,
          spec.plateRadiusMm,
          6,
        ),
        center,
        angleDeg,
        edgeOffset,
        'Pimoroni Trackball Breakout',
        keyId,
      ),
    ],
    secondary: [],
  };
}

export function generateTrackballBezelCutouts(
  idSuffix: string,
  model: TrackballModel,
  center: Point2D,
  angleDeg: number,
  edgeOffset: number,
  keyId?: string,
): { window: PlateCutout; mountingHoles: PlateCutout[] } {
  const spec = TRACKBALL_SPECS[model];
  const window = makeCircleCutout(
    `bezel-tb-${idSuffix}`,
    'bezel-window',
    center,
    spec.bezelWindowDiameterMm / 2,
    edgeOffset,
    `Trackball ${model} window`,
    keyId,
    48,
  );
  const mountingHoles =
    spec.kind === 'breakout'
      ? generatePimoroniMountingHoles(`bezel-tb-${idSuffix}`, center, angleDeg, keyId)
      : [];
  return { window, mountingHoles };
}

export function generatePimoroniMountingHoles(
  idPrefix: string,
  center: Point2D,
  angleDeg: number,
  keyId?: string,
): PlateCutout[] {
  const spec = TRACKBALL_SPECS['pimoroni-i2c'];
  if (spec.kind !== 'breakout') {
    return [];
  }
  const hx = spec.mountPitchXMm / 2;
  const hy = spec.mountPitchYMm / 2;
  const offsets: readonly Point2D[] = [
    { x: -hx, y: -hy },
    { x: hx, y: -hy },
    { x: hx, y: hy },
    { x: -hx, y: hy },
  ];
  const holes: PlateCutout[] = [];
  for (let i = 0; i < offsets.length; i++) {
    const off = offsets[i];
    if (!off) continue;
    const rotated = rotatePointMm(off, { x: 0, y: 0 }, angleDeg);
    holes.push(
      makeCircleCutout(
        `${idPrefix}-m2-${i}`,
        'mounting-hole',
        { x: center.x + rotated.x, y: center.y + rotated.y },
        spec.mountHoleDiameterMm / 2,
        0,
        `Pimoroni M2 mount ${i + 1}`,
        keyId,
        32,
      ),
    );
  }
  return holes;
}

export function getDisplaySpec(model: DisplayModel): DisplayCutoutSpec {
  return DISPLAY_SPECS[model];
}

export function getTrackpadSpec(model: TrackpadModel): TrackpadRectSpec | TrackpadCircleSpec {
  return TRACKPAD_SPECS[model];
}

export function getTrackballSpec(
  model: TrackballModel,
): OpticalTrackballSpec | BreakoutTrackballSpec {
  return TRACKBALL_SPECS[model];
}
