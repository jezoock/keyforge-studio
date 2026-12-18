import {
  computeLayoutGeometry,
  getBatterySpec,
  getSbcSpec,
  getSwitchPitchForSwitchType,
  type KeyboardProject,
  type PhysicalKey,
  type PlateMaterial,
} from '@keyforge/core-model';
import {
  generateDisplayBezelCutout,
  generateDisplayPlateCutouts,
  generateEncoderBezelCutout,
  generateEncoderPlateCutouts,
  generatePimoroniMountingHoles,
  generateTrackballBezelCutouts,
  generateTrackballPlateCutouts,
  generateTrackpadBezelCutout,
  generateTrackpadPlateCutouts,
  type PeripheralCutoutBundle,
} from '../cutouts/peripheral-cutouts.js';
import { generateSwitchCutouts } from '../cutouts/switch-cutouts.js';
import {
  createCirclePolygon,
  createRectPolygon,
  createRoundedRectPolygon,
  ensureWinding,
  isSimplePolygon,
  offsetPolygonOutward,
  polygonArea,
  polygonBounds,
  polygonContainsPolygon,
  polygonsIntersect,
  translatePolygon,
} from '../geometry/polygon-2d.js';
import type {
  BoundingBoxMm,
  PlateCutout,
  PlateLayer,
  PlateLayerId,
  PlateStackResult,
  PlateWarning,
  Point2D,
  Polygon2D,
} from '../types.js';
import { createOuterContour, generateMountingHoleCandidates } from './outer-contour.js';

const MATERIAL_HINTS: Record<PlateMaterial, string> = {
  fr4: 'FR-4 Fiberglass',
  aluminum: 'Aluminum 5052 / 6061',
  brass: 'Brass C260',
  polycarbonate: 'Polycarbonate',
  pom: 'POM (Delrin / Acetal)',
  acrylic: 'Cast Acrylic',
  steel: 'Stainless Steel 304',
};

const MIN_CUTOUT_TO_EDGE_MM = 0.35;
const MIN_CUTOUT_TO_CUTOUT_MM = 0.08;
const RELIEF_SLOT_HEIGHT_MM = 1.5;
const RELIEF_SLOT_CLEARANCE_MM = 1.2;
const RELIEF_SLOT_MIN_LENGTH_MM = 12.0;
const RELIEF_SLOT_MAX_LENGTH_MM = 56.0;
const CASE_FOAM_INSET_MM = 1.5;

interface ResolvedPeripheral {
  idSuffix: string;
  role: 'encoder' | 'oled' | 'trackpad' | 'trackball';
  center: Point2D;
  angleDeg: number;
  keyId?: string;
}

interface CutoutPlacementResult {
  primary: PlateCutout[];
  secondary: PlateCutout[];
  ffcCandidates: Array<{ keyId?: string; label: string; options: PlateCutout[] }>;
}

function getCutoutPriority(cutout: PlateCutout): number {
  switch (cutout.kind) {
    case 'switch':
    case 'stabilizer':
    case 'encoder':
    case 'display':
    case 'trackpad':
    case 'trackball':
    case 'bezel-window':
    case 'spacer-cavity':
      return 1;
    case 'ffc-slot':
    case 'io-slot':
    case 'sbc-mounting-hole':
    case 'reset-hole':
      return 2;
    case 'mounting-hole':
      return 3;
    case 'relief-cut':
      return 4;
  }
}

function translateCutout(cutout: PlateCutout, dx: number, dy: number): PlateCutout {
  return {
    ...cutout,
    polygon: translatePolygon(cutout.polygon, dx, dy),
    ...(cutout.circle
      ? {
          circle: {
            cx: cutout.circle.cx + dx,
            cy: cutout.circle.cy + dy,
            radius: cutout.circle.radius,
          },
        }
      : {}),
  };
}

function expandBounds(box: BoundingBoxMm, poly: Polygon2D): BoundingBoxMm {
  const b = polygonBounds(poly);
  const minX = Math.min(box.minX, b.minX);
  const minY = Math.min(box.minY, b.minY);
  const maxX = Math.max(box.maxX, b.maxX);
  const maxY = Math.max(box.maxY, b.maxY);
  return { minX, minY, maxX, maxY, widthMm: maxX - minX, heightMm: maxY - minY };
}

function resolvePeripherals(
  project: KeyboardProject,
  keyGeomById: Map<string, { centerMm: Point2D; rotationAngle: number }>,
): ResolvedPeripheral[] {
  const resolved: ResolvedPeripheral[] = [];
  const handledKeyIds = new Set<string>();
  const { peripherals } = project.hardware;

  // 1. Key-role anchored peripherals.
  for (const key of project.layout.keys) {
    if (key.decal || key.role === 'switch' || key.role === 'blocker') {
      continue;
    }
    const geom = keyGeomById.get(key.id);
    if (!geom) {
      continue;
    }
    handledKeyIds.add(key.id);
    const displayExtraDeg = key.role === 'oled' ? (peripherals.display?.rotationDeg ?? 0) : 0;
    resolved.push({
      idSuffix: key.id,
      role: key.role,
      center: geom.centerMm,
      angleDeg: geom.rotationAngle + displayExtraDeg,
      keyId: key.id,
    });
  }

  // 2. Hardware-config peripherals placed by explicit xMm/yMm without a handled keyId.
  for (const enc of peripherals.encoders) {
    if (enc.keyId && handledKeyIds.has(enc.keyId)) continue;
    if (enc.xMm !== undefined && enc.yMm !== undefined) {
      resolved.push({
        idSuffix: enc.id,
        role: 'encoder',
        center: { x: enc.xMm, y: enc.yMm },
        angleDeg: 0,
      });
    }
  }
  if (
    peripherals.display &&
    !(peripherals.display.keyId && handledKeyIds.has(peripherals.display.keyId)) &&
    peripherals.display.xMm !== undefined &&
    peripherals.display.yMm !== undefined
  ) {
    resolved.push({
      idSuffix: 'hw-display',
      role: 'oled',
      center: { x: peripherals.display.xMm, y: peripherals.display.yMm },
      angleDeg: peripherals.display.rotationDeg ?? 0,
    });
  }
  if (
    peripherals.trackpad &&
    !(peripherals.trackpad.keyId && handledKeyIds.has(peripherals.trackpad.keyId)) &&
    peripherals.trackpad.xMm !== undefined &&
    peripherals.trackpad.yMm !== undefined
  ) {
    resolved.push({
      idSuffix: 'hw-trackpad',
      role: 'trackpad',
      center: { x: peripherals.trackpad.xMm, y: peripherals.trackpad.yMm },
      angleDeg: 0,
    });
  }
  if (
    peripherals.trackball &&
    !(peripherals.trackball.keyId && handledKeyIds.has(peripherals.trackball.keyId)) &&
    peripherals.trackball.xMm !== undefined &&
    peripherals.trackball.yMm !== undefined
  ) {
    resolved.push({
      idSuffix: 'hw-trackball',
      role: 'trackball',
      center: { x: peripherals.trackball.xMm, y: peripherals.trackball.yMm },
      angleDeg: 0,
    });
  }

  return resolved;
}

function buildPlateCutouts(
  project: KeyboardProject,
  keyGeomById: Map<
    string,
    {
      centerMm: Point2D;
      rotationAngle: number;
      resolvedStabilizer: { size: number; orientation: 'horizontal' | 'vertical' } | null;
    }
  >,
  peripherals: readonly ResolvedPeripheral[],
  kerfCompensationMm: number,
  clearanceOffsetMm: number,
  includeSecondaryHoles: boolean,
  includeFfcSlots: boolean,
): CutoutPlacementResult {
  const primary: PlateCutout[] = [];
  const secondary: PlateCutout[] = [];
  const ffcCandidates: Array<{ keyId?: string; label: string; options: PlateCutout[] }> = [];

  for (const key of project.layout.keys) {
    if (key.decal || key.role !== 'switch') {
      continue;
    }
    const geom = keyGeomById.get(key.id);
    if (!geom) {
      continue;
    }
    const cutouts = generateSwitchCutouts({
      keyId: key.id,
      center: geom.centerMm,
      rotationAngleDeg: geom.rotationAngle,
      cutoutStandard: project.plate.cutoutStandard,
      stabilizer: geom.resolvedStabilizer,
      stabilizerType: project.hardware.stabilizerType,
      kerfCompensationMm,
      clearanceOffsetMm,
    });
    primary.push(...cutouts);
  }

  const edgeOffset = clearanceOffsetMm - kerfCompensationMm * 0.5;
  const displayModel = project.hardware.peripherals.display?.model ?? 'ssd1306-091';
  const trackpadModel = project.hardware.peripherals.trackpad?.model ?? 'azoteq-tps43';
  const trackballModel = project.hardware.peripherals.trackball?.model ?? 'pmw3360-34';

  for (const p of peripherals) {
    let bundle: PeripheralCutoutBundle;
    switch (p.role) {
      case 'encoder':
        bundle = generateEncoderPlateCutouts(p.idSuffix, p.center, p.angleDeg, edgeOffset, p.keyId);
        break;
      case 'oled':
        bundle = generateDisplayPlateCutouts(
          p.idSuffix,
          displayModel,
          p.center,
          p.angleDeg,
          edgeOffset,
          includeSecondaryHoles,
          p.keyId,
        );
        break;
      case 'trackpad':
        bundle = generateTrackpadPlateCutouts(
          p.idSuffix,
          trackpadModel,
          p.center,
          p.angleDeg,
          edgeOffset,
          includeFfcSlots,
          p.keyId,
        );
        break;
      case 'trackball':
        bundle = generateTrackballPlateCutouts(
          p.idSuffix,
          trackballModel,
          p.center,
          p.angleDeg,
          edgeOffset,
          includeSecondaryHoles,
          p.keyId,
        );
        break;
    }
    primary.push(...bundle.primary);
    secondary.push(...bundle.secondary);
    if (bundle.ffcCandidates && bundle.ffcCandidates.length > 0) {
      ffcCandidates.push({
        ...(p.keyId ? { keyId: p.keyId } : {}),
        label: trackpadModel,
        options: bundle.ffcCandidates,
      });
    }
  }

  return { primary, secondary, ffcCandidates };
}

function finalizeLayer(
  meta: {
    id: PlateLayerId;
    name: string;
    description: string;
    thicknessMm: number;
    recommended: boolean;
    quantity: number;
    materialHint: string;
  },
  rawOuterContour: Polygon2D,
  rawCutouts: PlateCutout[],
  rawOriginOffsetMm: Point2D,
  warnings: PlateWarning[],
): PlateLayer {
  const outerBounds = polygonBounds(rawOuterContour);
  const shiftX = -outerBounds.minX;
  const shiftY = -outerBounds.minY;

  const outerContour = ensureWinding(translatePolygon(rawOuterContour, shiftX, shiftY), true);
  const originOffsetMm: Point2D = {
    x: rawOriginOffsetMm.x - shiftX,
    y: rawOriginOffsetMm.y - shiftY,
  };

  // Sort by priority so primary functional cutouts win over optional secondary holes/flex cuts.
  const ordered = [...rawCutouts].sort((a, b) => getCutoutPriority(a) - getCutoutPriority(b));
  const accepted: PlateCutout[] = [];

  for (const cutout of ordered) {
    const translated = translateCutout(cutout, shiftX, shiftY);
    const poly = ensureWinding(translated.polygon, false);
    if (!isSimplePolygon(poly) || polygonArea(poly) < 0.01) {
      warnings.push({
        code: 'cutout-invalid-polygon',
        severity: 'warning',
        layerId: meta.id,
        ...(translated.keyId ? { keyId: translated.keyId } : {}),
        message: `Skipped invalid or degenerate cutout "${translated.id}" on ${meta.id}.`,
      });
      continue;
    }
    if (!polygonContainsPolygon(outerContour, poly, MIN_CUTOUT_TO_EDGE_MM)) {
      const severity =
        translated.kind === 'mounting-hole' || translated.kind === 'relief-cut'
          ? 'info'
          : 'warning';
      warnings.push({
        code: 'cutout-out-of-bounds',
        severity,
        layerId: meta.id,
        ...(translated.keyId ? { keyId: translated.keyId } : {}),
        message: `Skipped cutout "${translated.id}" on ${meta.id} because it approached or crossed the outer contour.`,
      });
      continue;
    }
    const collides = accepted.some((other) =>
      polygonsIntersect(poly, other.polygon, MIN_CUTOUT_TO_CUTOUT_MM),
    );
    if (collides) {
      const severity =
        translated.kind === 'mounting-hole' ||
        translated.kind === 'relief-cut' ||
        translated.kind === 'reset-hole'
          ? 'info'
          : 'warning';
      warnings.push({
        code: 'cutout-skipped-collision',
        severity,
        layerId: meta.id,
        ...(translated.keyId ? { keyId: translated.keyId } : {}),
        message: `Skipped overlapping cutout "${translated.id}" on ${meta.id}.`,
      });
      continue;
    }

    accepted.push({
      ...translated,
      polygon: poly,
    });
  }

  const bounds = polygonBounds(outerContour);
  const outerArea = polygonArea(outerContour);
  const holesArea = accepted.reduce((sum, c) => sum + polygonArea(c.polygon), 0);

  return {
    id: meta.id,
    name: meta.name,
    description: meta.description,
    thicknessMm: meta.thicknessMm,
    recommended: meta.recommended,
    quantity: meta.quantity,
    materialHint: meta.materialHint,
    widthMm: bounds.widthMm,
    heightMm: bounds.heightMm,
    originOffsetMm,
    outerContour,
    cutouts: accepted,
    bounds,
    areaMm2: Math.max(0, outerArea - holesArea),
  };
}

function generateReliefCutCandidates(
  outerContour: Polygon2D,
  switchCentersY: number[],
  existingCutouts: readonly PlateCutout[],
): PlateCutout[] {
  if (switchCentersY.length < 2) {
    return [];
  }
  const sortedY = [...switchCentersY].sort((a, b) => a - b);
  const rowBands: number[] = [];
  for (const cy of sortedY) {
    const prev = rowBands[rowBands.length - 1];
    if (prev === undefined || cy - prev > 10.0) {
      rowBands.push(cy);
    }
  }
  if (rowBands.length < 2) {
    return [];
  }

  const outerBox = polygonBounds(outerContour);
  const scanMinX = outerBox.minX + 8.0;
  const scanMaxX = outerBox.maxX - 8.0;
  const candidates: PlateCutout[] = [];
  let slotIdx = 0;

  for (let r = 0; r < rowBands.length - 1; r++) {
    const yA = rowBands[r];
    const yB = rowBands[r + 1];
    if (yA === undefined || yB === undefined) continue;
    const gap = yB - yA;
    if (gap < 16.5) continue;

    const midY = (yA + yB) * 0.5;
    // Slice across X in small steps and keep contiguous clear intervals free of cutouts.
    const step = 2.0;
    let runStart: number | null = null;
    const flushRun = (endX: number): void => {
      if (runStart === null) return;
      const totalLen = endX - runStart;
      if (totalLen >= RELIEF_SLOT_MIN_LENGTH_MM) {
        const segmentCount = Math.ceil(totalLen / RELIEF_SLOT_MAX_LENGTH_MM);
        const bridge = segmentCount > 1 ? 4.0 : 0;
        const segLen = (totalLen - bridge * (segmentCount - 1)) / segmentCount;
        if (segLen >= RELIEF_SLOT_MIN_LENGTH_MM) {
          for (let s = 0; s < segmentCount; s++) {
            const sx = runStart + s * (segLen + bridge);
            const poly = createRoundedRectPolygon(
              sx,
              midY - RELIEF_SLOT_HEIGHT_MM * 0.5,
              segLen,
              RELIEF_SLOT_HEIGHT_MM,
              0.6,
              3,
            );
            candidates.push({
              id: `relief-${slotIdx++}`,
              kind: 'relief-cut',
              label: 'Acoustic flex cut',
              polygon: poly,
            });
          }
        }
      }
      runStart = null;
    };

    for (let x = scanMinX; x <= scanMaxX - step; x += step) {
      const probe = createRectPolygon(
        x,
        midY - RELIEF_SLOT_HEIGHT_MM * 0.5,
        step,
        RELIEF_SLOT_HEIGHT_MM,
      );
      const inside = polygonContainsPolygon(outerContour, probe, 2.5);
      const clear =
        inside &&
        !existingCutouts.some((c) => polygonsIntersect(probe, c.polygon, RELIEF_SLOT_CLEARANCE_MM));
      if (clear) {
        if (runStart === null) runStart = x;
      } else {
        flushRun(x);
      }
    }
    flushRun(scanMaxX);
  }

  return candidates;
}

function getKeycapWindowForKeys(
  keys: readonly PhysicalKey[],
  keyGeomById: Map<string, { boundingBoxMm: BoundingBoxMm }>,
  insetMm: number,
): BoundingBoxMm | null {
  let box: BoundingBoxMm | null = null;
  for (const key of keys) {
    if (key.decal || key.role !== 'switch') continue;
    const g = keyGeomById.get(key.id);
    if (!g) continue;
    const kb = g.boundingBoxMm;
    if (!box) {
      box = { ...kb };
    } else {
      const minX = Math.min(box.minX, kb.minX);
      const minY = Math.min(box.minY, kb.minY);
      const maxX = Math.max(box.maxX, kb.maxX);
      const maxY = Math.max(box.maxY, kb.maxY);
      box = { minX, minY, maxX, maxY, widthMm: maxX - minX, heightMm: maxY - minY };
    }
  }
  if (!box) return null;
  const minX = box.minX + insetMm;
  const minY = box.minY + insetMm;
  const maxX = box.maxX - insetMm;
  const maxY = box.maxY - insetMm;
  if (maxX <= minX + 1 || maxY <= minY + 1) return null;
  return { minX, minY, maxX, maxY, widthMm: maxX - minX, heightMm: maxY - minY };
}

function computeSbcCenter(
  project: KeyboardProject,
  baseWidth: number,
  baseHeight: number,
  rearBayHeightMm: number,
): Point2D {
  const sbcSpec = getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions);
  if (project.hardware.sbc.placement === 'rear-bay' && project.plate.mountStyle === 'sandwich') {
    return {
      x: baseWidth * 0.5,
      y: Math.max(sbcSpec.mechanical.lengthMm * 0.5 + 3.0, rearBayHeightMm * 0.5),
    };
  }
  return { x: baseWidth * 0.5, y: baseHeight * 0.5 };
}

function computeMiddleSpacerQuantity(project: KeyboardProject): {
  quantity: number;
  requiredMm: number;
} {
  let requiredMm = 6.0; // Base PCB + hotswap socket clearance.
  if (project.hardware.power.enabled) {
    const battery = getBatterySpec(
      project.hardware.power.batteryModel,
      project.hardware.power.batteryDimensionsMm,
    );
    requiredMm += battery.heightMm + 2.0;
  }
  if (project.hardware.sbc.enabled) {
    const sbc = getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions);
    const coolingMm =
      project.hardware.sbc.cooling === 'fan-40mm'
        ? 10.0
        : project.hardware.sbc.cooling === 'fan-30mm'
          ? 7.0
          : 4.0;
    requiredMm += sbc.mechanical.maxComponentHeightMm + coolingMm;
  }
  return {
    quantity: Math.max(1, Math.ceil(requiredMm / 3.0)),
    requiredMm,
  };
}

function buildMiddleSpacerIoSlots(
  project: KeyboardProject,
  baseWidth: number,
  wallWidthMm: number,
  mountingHoles: readonly PlateCutout[],
): PlateCutout[] {
  const slots: PlateCutout[] = [];
  const slotDepthMm = Math.max(2.6, Math.min(4.0, wallWidthMm - 2.8));
  const slotY = (wallWidthMm - slotDepthMm) * 0.5;

  const tryAddSlot = (id: string, centerX: number, widthMm: number, label: string): void => {
    const clampedW = Math.min(widthMm, baseWidth - wallWidthMm * 2 - 4.0);
    if (clampedW < 3.0) return;
    const x = Math.max(
      wallWidthMm + 1.5,
      Math.min(baseWidth - wallWidthMm - 1.5 - clampedW, centerX - clampedW * 0.5),
    );
    const poly = createRoundedRectPolygon(x, slotY, clampedW, slotDepthMm, 0.6, 3);
    const collidesHole = mountingHoles.some((h) => polygonsIntersect(poly, h.polygon, 0.9));
    const collidesSlot = slots.some((s) => polygonsIntersect(poly, s.polygon, 1.0));
    if (!collidesHole && !collidesSlot) {
      slots.push({ id, kind: 'io-slot', label, polygon: poly });
    }
  };

  // Controller USB-C rear cutout aligned with PCB controller placement.
  const placement = project.pcb.controllerPlacement;
  const usbCenterX =
    placement === 'top-left'
      ? Math.max(wallWidthMm + 14, baseWidth * 0.16)
      : placement === 'top-right'
        ? Math.min(baseWidth - wallWidthMm - 14, baseWidth * 0.84)
        : baseWidth * 0.5;
  tryAddSlot('io-controller-usbc', usbCenterX, 10.5, 'Controller USB-C port');

  if (project.hardware.power.enabled && project.hardware.power.powerSwitch) {
    const switchX = usbCenterX > baseWidth * 0.5 ? usbCenterX - 18 : usbCenterX + 18;
    tryAddSlot('io-power-switch', switchX, 8.0, 'Power slide switch');
  }

  if (project.hardware.sbc.enabled) {
    const sbc = getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions);
    const sbcLeftX = (baseWidth - sbc.mechanical.widthMm) * 0.5;
    for (const port of sbc.mechanical.ports) {
      if (port.type === 'gpio-40pin' && !project.hardware.sbc.exposeGpioSlot) {
        continue;
      }
      if (port.side === 'front' || port.side === 'rear') {
        const portX = sbcLeftX + port.offsetMm;
        tryAddSlot(
          `io-sbc-${port.id}`,
          portX,
          port.widthMm + 1.0,
          `SBC ${sbc.shortName} ${port.type}`,
        );
      }
    }
  }

  return slots;
}

export function generatePlateStack(project: KeyboardProject): PlateStackResult {
  const warnings: PlateWarning[] = [];
  const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
  const layoutGeometry = computeLayoutGeometry(project.layout, pitch);

  const keyGeomById = new Map<
    string,
    {
      centerMm: Point2D;
      rotationAngle: number;
      boundingBoxMm: BoundingBoxMm;
      resolvedStabilizer: { size: number; orientation: 'horizontal' | 'vertical' } | null;
    }
  >();
  for (const g of layoutGeometry.keys) {
    keyGeomById.set(g.id, g);
  }

  const peripherals = resolvePeripherals(project, keyGeomById);
  const kerfMm = project.plate.kerfCompensationMm;

  // Build unshifted cutouts in KLE layout mm coordinates so we can size the outer contour cleanly.
  const switchPlateBundle = buildPlateCutouts(
    project,
    keyGeomById,
    peripherals,
    kerfMm,
    0,
    true,
    true,
  );
  const foamBundle = buildPlateCutouts(project, keyGeomById, peripherals, 0, 0.2, false, false);

  if (project.layout.keys.length === 0) {
    warnings.push({
      code: 'empty-layout',
      severity: 'warning',
      message: 'Layout has no keys; generating a minimal 60×40 mm fallback plate envelope.',
    });
  }

  let contentBounds: BoundingBoxMm =
    project.layout.keys.length > 0
      ? { ...layoutGeometry.boundingBoxMm }
      : { minX: 0, minY: 0, maxX: 52, maxY: 32, widthMm: 52, heightMm: 32 };

  for (const c of switchPlateBundle.primary) {
    contentBounds = expandBounds(contentBounds, c.polygon);
  }

  const margin = project.plate.edgeMarginMm;
  let baseMinX = contentBounds.minX - margin;
  let baseMinY = contentBounds.minY - margin;
  let baseMaxX = contentBounds.maxX + margin;
  let baseMaxY = contentBounds.maxY + margin;

  // Ensure primary cutouts always retain at least 2.0 mm edge wall even if edgeMarginMm is tiny.
  let primaryBounds: BoundingBoxMm | null = null;
  for (const c of switchPlateBundle.primary) {
    primaryBounds = primaryBounds
      ? expandBounds(primaryBounds, c.polygon)
      : polygonBounds(c.polygon);
  }
  if (primaryBounds) {
    const minWall = 2.0;
    const expandedSides: string[] = [];
    if (primaryBounds.minX - baseMinX < minWall) {
      baseMinX = primaryBounds.minX - minWall;
      expandedSides.push('left');
    }
    if (baseMaxX - primaryBounds.maxX < minWall) {
      baseMaxX = primaryBounds.maxX + minWall;
      expandedSides.push('right');
    }
    if (primaryBounds.minY - baseMinY < minWall) {
      baseMinY = primaryBounds.minY - minWall;
      expandedSides.push('top');
    }
    if (baseMaxY - primaryBounds.maxY < minWall) {
      baseMaxY = primaryBounds.maxY + minWall;
      expandedSides.push('bottom');
    }
    if (expandedSides.length > 0) {
      warnings.push({
        code: 'edge-margin-expanded',
        severity: 'info',
        message: `Expanded ${expandedSides.join(', ')} plate edge(s) to keep >= 2.0 mm wall around cutouts.`,
      });
    }
  }

  // Expand rear bay automatically in sandwich mode when an SBC is enabled with rear-bay placement.
  let rearBayHeightMm = 0;
  if (
    project.hardware.sbc.enabled &&
    project.hardware.sbc.placement === 'rear-bay' &&
    project.plate.mountStyle === 'sandwich'
  ) {
    const sbcSpec = getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions);
    rearBayHeightMm = sbcSpec.mechanical.lengthMm + 6.0;
    baseMinY -= rearBayHeightMm;
    const minWidthForSbc = sbcSpec.mechanical.widthMm + 16.0;
    const currentW = baseMaxX - baseMinX;
    if (currentW < minWidthForSbc) {
      const extra = (minWidthForSbc - currentW) * 0.5;
      baseMinX -= extra;
      baseMaxX += extra;
    }
    warnings.push({
      code: 'sbc-rear-bay-expanded',
      severity: 'info',
      message: `Expanded rear edge by ${rearBayHeightMm.toFixed(1)} mm for ${sbcSpec.shortName} rear-bay clearance.`,
    });
  }

  const baseWidth = baseMaxX - baseMinX;
  const baseHeight = baseMaxY - baseMinY;
  const baseOriginOffset: Point2D = { x: baseMinX, y: baseMinY };

  const toBase = (c: PlateCutout): PlateCutout => translateCutout(c, -baseMinX, -baseMinY);

  const hasGasketTabs = project.plate.mountStyle === 'gasket' && project.plate.gasketTabCount > 0;
  const rawSwitchOuter = createOuterContour(
    {
      x: 0,
      y: 0,
      width: baseWidth,
      height: baseHeight,
      cornerRadiusMm: project.plate.cornerRadiusMm,
      gasketTabCount: hasGasketTabs ? project.plate.gasketTabCount : 0,
    },
    warnings,
  );
  const compensatedSwitchOuter = offsetPolygonOutward(rawSwitchOuter, kerfMm * 0.5);
  const plainOuter = createOuterContour({
    x: 0,
    y: 0,
    width: baseWidth,
    height: baseHeight,
    cornerRadiusMm: project.plate.cornerRadiusMm,
  });

  const mountingCandidates = generateMountingHoleCandidates({
    baseX: 0,
    baseY: 0,
    baseWidth,
    baseHeight,
    edgeMarginMm: margin,
    cornerRadiusMm: project.plate.cornerRadiusMm,
    mountStyle: project.plate.mountStyle,
    holeDiameterMm: project.plate.mountingHoleDiameterMm,
  });

  const materialHint = MATERIAL_HINTS[project.plate.material];

  // Track Pimoroni info warning once.
  if (project.hardware.peripherals.trackball?.model === 'pimoroni-i2c') {
    warnings.push({
      code: 'pimoroni-holes-on-bezel',
      severity: 'info',
      layerId: 'switch-plate',
      message:
        'Pimoroni I2C 20×17 mm M2 mounting holes are placed on top-bezel and bottom-plate to stay outside the 25.4×22.4 mm switch-plate breakout pocket.',
    });
  }

  // --- 1. Switch Plate ---
  const switchPrimaryLocal = switchPlateBundle.primary.map(toBase);
  const switchSecondaryLocal = switchPlateBundle.secondary.map(toBase);
  const switchFfcCutouts: PlateCutout[] = [];
  for (const ffc of switchPlateBundle.ffcCandidates) {
    const placed = ffc.options
      .map(toBase)
      .find(
        (cand) =>
          polygonContainsPolygon(compensatedSwitchOuter, cand.polygon, 0.8) &&
          !switchPrimaryLocal.some((other) =>
            polygonsIntersect(cand.polygon, other.polygon, 0.5),
          ) &&
          !switchFfcCutouts.some((other) => polygonsIntersect(cand.polygon, other.polygon, 0.5)),
      );
    if (placed) {
      switchFfcCutouts.push(placed);
    } else {
      warnings.push({
        code: 'ffc-slot-omitted',
        severity: 'warning',
        layerId: 'switch-plate',
        ...(ffc.keyId ? { keyId: ffc.keyId } : {}),
        message: `Could not place FFC ribbon slot for ${ffc.label} without colliding with nearby cutouts or plate edge.`,
      });
    }
  }

  // Filter optional mounting candidates silently against switch-plate primary cutouts so all
  // aligned stack layers share the exact same valid hole set without warning noise.
  const acceptedMountingHoles = mountingCandidates.filter(
    (hole) =>
      polygonContainsPolygon(compensatedSwitchOuter, hole.polygon, MIN_CUTOUT_TO_EDGE_MM) &&
      !switchPrimaryLocal.some((other) =>
        polygonsIntersect(hole.polygon, other.polygon, MIN_CUTOUT_TO_CUTOUT_MM),
      ) &&
      !switchFfcCutouts.some((other) =>
        polygonsIntersect(hole.polygon, other.polygon, MIN_CUTOUT_TO_CUTOUT_MM),
      ),
  );
  const alignedPerimeterHoles = acceptedMountingHoles.filter(
    (hole) => !hole.label?.startsWith('Tray standoff'),
  );

  const switchCutoutsBeforeRelief: PlateCutout[] = [
    ...switchPrimaryLocal,
    ...switchFfcCutouts,
    ...switchSecondaryLocal,
    ...acceptedMountingHoles,
  ];
  const reliefCandidates = project.plate.acousticReliefCuts
    ? generateReliefCutCandidates(
        compensatedSwitchOuter,
        project.layout.keys
          .filter((k) => !k.decal && k.role === 'switch')
          .map((k) => {
            const g = keyGeomById.get(k.id);
            return g ? g.centerMm.y - baseMinY : 0;
          }),
        switchCutoutsBeforeRelief,
      )
    : [];

  const switchPlateLayer = finalizeLayer(
    {
      id: 'switch-plate',
      name: 'Switch Plate',
      description:
        'Primary calibrated mounting plate for switches, stabilizers, and integrated peripherals.',
      thicknessMm: project.plate.thicknessMm,
      recommended: project.plate.enabled,
      quantity: 1,
      materialHint,
    },
    compensatedSwitchOuter,
    [...switchCutoutsBeforeRelief, ...reliefCandidates],
    baseOriginOffset,
    warnings,
  );

  // --- 2. Top Bezel ---
  const bezelCutouts: PlateCutout[] = [];
  const bezelDisplayModel = project.hardware.peripherals.display?.model ?? 'ssd1306-091';
  const bezelTrackpadModel = project.hardware.peripherals.trackpad?.model ?? 'azoteq-tps43';
  const bezelTrackballModel = project.hardware.peripherals.trackball?.model ?? 'pmw3360-34';

  const peripheralBezelWindows: PlateCutout[] = [];
  const peripheralBezelHoles: PlateCutout[] = [];

  for (const p of peripherals) {
    const baseCenter = { x: p.center.x - baseMinX, y: p.center.y - baseMinY };
    switch (p.role) {
      case 'encoder':
        peripheralBezelWindows.push(generateEncoderBezelCutout(p.idSuffix, baseCenter, 0, p.keyId));
        break;
      case 'oled':
        peripheralBezelWindows.push(
          generateDisplayBezelCutout(
            p.idSuffix,
            bezelDisplayModel,
            baseCenter,
            p.angleDeg,
            0,
            p.keyId,
          ),
        );
        break;
      case 'trackpad':
        peripheralBezelWindows.push(
          generateTrackpadBezelCutout(
            p.idSuffix,
            bezelTrackpadModel,
            baseCenter,
            p.angleDeg,
            0,
            p.keyId,
          ),
        );
        break;
      case 'trackball': {
        const res = generateTrackballBezelCutouts(
          p.idSuffix,
          bezelTrackballModel,
          baseCenter,
          p.angleDeg,
          0,
          p.keyId,
        );
        peripheralBezelWindows.push(res.window);
        peripheralBezelHoles.push(...res.mountingHoles);
        break;
      }
    }
  }

  // Build switch keycap bezel opening(s); if a peripheral overlaps the unified AABB (e.g. ergo center pad),
  // split switch keys into left and right clusters around that peripheral so windows never collide.
  const allSwitchKeys = project.layout.keys.filter((k) => !k.decal && k.role === 'switch');
  const unifiedBox = getKeycapWindowForKeys(allSwitchKeys, keyGeomById, 0.52);
  if (unifiedBox) {
    const unifiedPoly = createRoundedRectPolygon(
      unifiedBox.minX - baseMinX,
      unifiedBox.minY - baseMinY,
      unifiedBox.widthMm,
      unifiedBox.heightMm,
      1.8,
      6,
    );
    const conflictingPeripheral = peripheralBezelWindows.find((pw) =>
      polygonsIntersect(unifiedPoly, pw.polygon, 0.35),
    );
    if (!conflictingPeripheral) {
      bezelCutouts.push({
        id: 'bezel-keycaps',
        kind: 'bezel-window',
        label: 'Keycap field window',
        polygon: unifiedPoly,
      });
    } else {
      const pBounds = polygonBounds(conflictingPeripheral.polygon);
      const splitX = (pBounds.minX + pBounds.maxX) * 0.5 + baseMinX;
      const leftKeys = allSwitchKeys.filter((k) => {
        const g = keyGeomById.get(k.id);
        return g !== undefined && g.centerMm.x < splitX;
      });
      const rightKeys = allSwitchKeys.filter((k) => {
        const g = keyGeomById.get(k.id);
        return g !== undefined && g.centerMm.x >= splitX;
      });
      const leftBox = getKeycapWindowForKeys(leftKeys, keyGeomById, 0.52);
      const rightBox = getKeycapWindowForKeys(rightKeys, keyGeomById, 0.52);
      let addedSplit = false;
      if (leftBox) {
        const lp = createRoundedRectPolygon(
          leftBox.minX - baseMinX,
          leftBox.minY - baseMinY,
          leftBox.widthMm,
          leftBox.heightMm,
          1.8,
          6,
        );
        if (!polygonsIntersect(lp, conflictingPeripheral.polygon, 0.2)) {
          bezelCutouts.push({
            id: 'bezel-keycaps-left',
            kind: 'bezel-window',
            label: 'Keycap field (left)',
            polygon: lp,
          });
          addedSplit = true;
        }
      }
      if (rightBox) {
        const rp = createRoundedRectPolygon(
          rightBox.minX - baseMinX,
          rightBox.minY - baseMinY,
          rightBox.widthMm,
          rightBox.heightMm,
          1.8,
          6,
        );
        if (!polygonsIntersect(rp, conflictingPeripheral.polygon, 0.2)) {
          bezelCutouts.push({
            id: 'bezel-keycaps-right',
            kind: 'bezel-window',
            label: 'Keycap field (right)',
            polygon: rp,
          });
          addedSplit = true;
        }
      }
      if (!addedSplit) {
        bezelCutouts.push({
          id: 'bezel-keycaps',
          kind: 'bezel-window',
          label: 'Keycap field window',
          polygon: unifiedPoly,
        });
        warnings.push({
          code: 'bezel-window-merged',
          severity: 'info',
          layerId: 'top-bezel',
          message:
            'A peripheral bezel window fell inside the keycap opening and was merged cleanly to avoid overlapping cutouts.',
        });
      }
    }
  }

  for (const pw of peripheralBezelWindows) {
    if (!bezelCutouts.some((existing) => polygonsIntersect(existing.polygon, pw.polygon, 0.15))) {
      bezelCutouts.push(pw);
    } else {
      warnings.push({
        code: 'bezel-window-merged',
        severity: 'info',
        layerId: 'top-bezel',
        ...(pw.keyId ? { keyId: pw.keyId } : {}),
        message: `Merged peripheral bezel window "${pw.id}" with keycap window to avoid overlap.`,
      });
    }
  }

  bezelCutouts.push(...peripheralBezelHoles, ...alignedPerimeterHoles);

  const topBezelLayer = finalizeLayer(
    {
      id: 'top-bezel',
      name: 'Top Bezel',
      description:
        'Upper framing ring with keycap field aperture and dedicated peripheral viewing windows.',
      thicknessMm: 3.0,
      recommended:
        project.plate.mountStyle === 'sandwich' || project.plate.mountStyle === 'top-mount',
      quantity: 1,
      materialHint: 'Cast Acrylic / CNC Aluminum / 3D Print',
    },
    plainOuter,
    bezelCutouts,
    baseOriginOffset,
    warnings,
  );

  // --- 3. Middle Spacer ---
  const spacerInfo = computeMiddleSpacerQuantity(project);
  const wallWidthMm = Math.max(6.8, Math.min(8.5, Math.min(baseWidth, baseHeight) * 0.14));
  const spacerCutouts: PlateCutout[] = [];
  if (baseWidth > wallWidthMm * 2 + 8 && baseHeight > wallWidthMm * 2 + 8) {
    spacerCutouts.push({
      id: 'spacer-cavity',
      kind: 'spacer-cavity',
      label: 'Internal PCB / battery cavity',
      polygon: createRoundedRectPolygon(
        wallWidthMm,
        wallWidthMm,
        baseWidth - wallWidthMm * 2,
        baseHeight - wallWidthMm * 2,
        Math.max(1.0, Math.min(project.plate.cornerRadiusMm, 3.0)),
        6,
      ),
    });
  }
  const spacerIoSlots = buildMiddleSpacerIoSlots(
    project,
    baseWidth,
    wallWidthMm,
    alignedPerimeterHoles,
  );
  spacerCutouts.push(...spacerIoSlots, ...alignedPerimeterHoles);

  if (spacerInfo.quantity > 6) {
    warnings.push({
      code: 'spacer-high-stack-count',
      severity: 'info',
      layerId: 'middle-spacer',
      message: `Middle spacer requires ${spacerInfo.quantity}× 3.0 mm layers (${spacerInfo.quantity * 3} mm) for internal clearance; consider a 3D-printed or CNC case wall.`,
    });
  }

  const middleSpacerLayer = finalizeLayer(
    {
      id: 'middle-spacer',
      name: 'Middle Spacer',
      description: `Hollow perimeter wall (${spacerInfo.requiredMm.toFixed(1)} mm clearance required) with rear I/O channels.`,
      thicknessMm: 3.0,
      recommended: project.plate.mountStyle === 'sandwich',
      quantity: spacerInfo.quantity,
      materialHint: 'Cast Acrylic / Delrin / FR-4 Stack',
    },
    plainOuter,
    spacerCutouts,
    baseOriginOffset,
    warnings,
  );

  // --- 4. Bottom Plate ---
  const bottomCutouts: PlateCutout[] = [...acceptedMountingHoles];
  if (project.hardware.sbc.enabled) {
    const sbcSpec = getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions);
    const sbcCenter = computeSbcCenter(project, baseWidth, baseHeight, rearBayHeightMm);
    const hx = sbcSpec.mechanical.mountingHoleSpacingMm.x * 0.5;
    const hy = sbcSpec.mechanical.mountingHoleSpacingMm.y * 0.5;
    const holeR = sbcSpec.mechanical.mountingHoleDiameterMm * 0.5;
    const coords: readonly Point2D[] = [
      { x: sbcCenter.x - hx, y: sbcCenter.y - hy },
      { x: sbcCenter.x + hx, y: sbcCenter.y - hy },
      { x: sbcCenter.x + hx, y: sbcCenter.y + hy },
      { x: sbcCenter.x - hx, y: sbcCenter.y + hy },
    ];
    for (let i = 0; i < coords.length; i++) {
      const pt = coords[i];
      if (!pt) continue;
      bottomCutouts.push({
        id: `sbc-mnt-${i}`,
        kind: 'sbc-mounting-hole',
        label: `${sbcSpec.shortName} mount ${i + 1}`,
        circle: { cx: pt.x, cy: pt.y, radius: holeR },
        polygon: ensureWinding(createCirclePolygon(pt.x, pt.y, holeR, 32), true),
      });
    }
  }

  if (project.hardware.peripherals.trackball?.model === 'pimoroni-i2c') {
    for (const p of peripherals) {
      if (p.role !== 'trackball') continue;
      const baseCenter = { x: p.center.x - baseMinX, y: p.center.y - baseMinY };
      bottomCutouts.push(
        ...generatePimoroniMountingHoles(`btm-tb-${p.idSuffix}`, baseCenter, p.angleDeg, p.keyId),
      );
    }
  }

  if (project.hardware.peripherals.resetSwitch) {
    const resetCandidates: readonly Point2D[] = [
      { x: baseWidth * 0.5, y: baseHeight * 0.35 },
      { x: baseWidth * 0.25, y: baseHeight * 0.5 },
      { x: baseWidth * 0.75, y: baseHeight * 0.5 },
      { x: baseWidth * 0.5, y: Math.min(baseHeight - 10, baseHeight * 0.65) },
    ];
    const resetCenter = resetCandidates.find((pt) => {
      const poly = createCirclePolygon(pt.x, pt.y, 2.0, 32);
      return (
        polygonContainsPolygon(plainOuter, poly, 2.0) &&
        !bottomCutouts.some((other) => polygonsIntersect(poly, other.polygon, 1.5))
      );
    });
    if (resetCenter) {
      bottomCutouts.push({
        id: 'reset-hole',
        kind: 'reset-hole',
        label: 'MCU Reset Pin Hole (Ø4.0 mm)',
        circle: { cx: resetCenter.x, cy: resetCenter.y, radius: 2.0 },
        polygon: ensureWinding(createCirclePolygon(resetCenter.x, resetCenter.y, 2.0, 32), true),
      });
    }
  }

  const bottomPlateLayer = finalizeLayer(
    {
      id: 'bottom-plate',
      name: 'Bottom Plate',
      description:
        'Base closure plate with perimeter mounting holes, reset access, and optional SBC standoffs.',
      thicknessMm: project.plate.bottomPlateThicknessMm,
      recommended: project.plate.bottomPlateEnabled,
      quantity: 1,
      materialHint,
    },
    plainOuter,
    bottomCutouts,
    baseOriginOffset,
    warnings,
  );

  // --- 5. Plate Foam ---
  const foamOuter = createOuterContour({
    x: 0,
    y: 0,
    width: baseWidth,
    height: baseHeight,
    cornerRadiusMm: project.plate.cornerRadiusMm,
    gasketTabCount: hasGasketTabs ? project.plate.gasketTabCount : 0,
  });
  const foamPrimaryLocal = foamBundle.primary.map(toBase);
  const plateFoamHoles = acceptedMountingHoles.filter(
    (hole) =>
      polygonContainsPolygon(foamOuter, hole.polygon, MIN_CUTOUT_TO_EDGE_MM) &&
      !foamPrimaryLocal.some((other) =>
        polygonsIntersect(hole.polygon, other.polygon, MIN_CUTOUT_TO_CUTOUT_MM),
      ),
  );
  const plateFoamLayer = finalizeLayer(
    {
      id: 'plate-foam',
      name: 'Plate Foam',
      description:
        '3.5 mm dampening sheet sitting between switch plate and PCB (+0.2 mm clearance).',
      thicknessMm: 3.5,
      recommended: true,
      quantity: 1,
      materialHint: 'Poron / EVA Foam (3.5 mm)',
    },
    foamOuter,
    [...foamPrimaryLocal, ...plateFoamHoles],
    baseOriginOffset,
    warnings,
  );

  // --- 6. Case Foam ---
  const caseFoamOuter = createOuterContour({
    x: CASE_FOAM_INSET_MM,
    y: CASE_FOAM_INSET_MM,
    width: Math.max(10, baseWidth - CASE_FOAM_INSET_MM * 2),
    height: Math.max(10, baseHeight - CASE_FOAM_INSET_MM * 2),
    cornerRadiusMm: Math.max(0.5, project.plate.cornerRadiusMm - CASE_FOAM_INSET_MM * 0.5),
  });
  const caseFoamHoles = acceptedMountingHoles.filter((hole) =>
    polygonContainsPolygon(caseFoamOuter, hole.polygon, MIN_CUTOUT_TO_EDGE_MM),
  );
  const caseFoamCutouts: PlateCutout[] = [...caseFoamHoles];
  const foamInnerBounds = polygonBounds(caseFoamOuter);

  const cavityWindows: Array<{
    id: string;
    label: string;
    width: number;
    height: number;
    preferTop?: boolean;
  }> = [];
  if (project.hardware.sbc.enabled) {
    const sbc = getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions);
    cavityWindows.push({
      id: 'foam-sbc-bay',
      label: `${sbc.shortName} bay cutout`,
      width: sbc.mechanical.widthMm + 2.0,
      height: sbc.mechanical.lengthMm + 2.0,
      preferTop: project.hardware.sbc.placement === 'rear-bay',
    });
  }
  if (project.hardware.power.enabled) {
    const battery = getBatterySpec(
      project.hardware.power.batteryModel,
      project.hardware.power.batteryDimensionsMm,
    );
    cavityWindows.push({
      id: 'foam-battery-bay',
      label: `${battery.shortName} bay cutout`,
      width: battery.lengthMm + 2.0,
      height: battery.widthMm + 2.0,
    });
  }

  const maxAvailW = foamInnerBounds.widthMm - 14.0;
  const maxAvailH = foamInnerBounds.heightMm - 14.0;
  if (cavityWindows.length === 1) {
    const win = cavityWindows[0];
    if (win) {
      const w = Math.min(win.width, maxAvailW);
      const h = Math.min(win.height, maxAvailH);
      if (w >= 8 && h >= 8) {
        const cx = baseWidth * 0.5;
        const cy =
          win.preferTop && rearBayHeightMm > 0
            ? Math.max(foamInnerBounds.minY + h * 0.5 + 4.0, rearBayHeightMm * 0.5)
            : baseHeight * 0.5;
        caseFoamCutouts.push({
          id: win.id,
          kind: 'spacer-cavity',
          label: win.label,
          polygon: createRoundedRectPolygon(cx - w * 0.5, cy - h * 0.5, w, h, 2.0, 5),
        });
      }
    }
  } else if (cavityWindows.length === 2) {
    const first = cavityWindows[0];
    const second = cavityWindows[1];
    if (first && second) {
      const gap = 6.0;
      const totalW = first.width + second.width + gap;
      if (totalW <= maxAvailW && Math.max(first.height, second.height) <= maxAvailH) {
        const startX = baseWidth * 0.5 - totalW * 0.5;
        const cy = baseHeight * 0.5;
        caseFoamCutouts.push(
          {
            id: first.id,
            kind: 'spacer-cavity',
            label: first.label,
            polygon: createRoundedRectPolygon(
              startX,
              cy - first.height * 0.5,
              first.width,
              first.height,
              2.0,
              5,
            ),
          },
          {
            id: second.id,
            kind: 'spacer-cavity',
            label: second.label,
            polygon: createRoundedRectPolygon(
              startX + first.width + gap,
              cy - second.height * 0.5,
              second.width,
              second.height,
              2.0,
              5,
            ),
          },
        );
      } else {
        // Stack vertically inside available foam envelope if too wide side-by-side.
        const maxH = (maxAvailH - gap) * 0.5;
        const w1 = Math.min(first.width, maxAvailW);
        const h1 = Math.min(first.height, maxH);
        const w2 = Math.min(second.width, maxAvailW);
        const h2 = Math.min(second.height, maxH);
        if (w1 >= 8 && h1 >= 8 && w2 >= 8 && h2 >= 8) {
          const totalH = h1 + h2 + gap;
          const startY = baseHeight * 0.5 - totalH * 0.5;
          caseFoamCutouts.push(
            {
              id: first.id,
              kind: 'spacer-cavity',
              label: first.label,
              polygon: createRoundedRectPolygon(baseWidth * 0.5 - w1 * 0.5, startY, w1, h1, 2.0, 5),
            },
            {
              id: second.id,
              kind: 'spacer-cavity',
              label: second.label,
              polygon: createRoundedRectPolygon(
                baseWidth * 0.5 - w2 * 0.5,
                startY + h1 + gap,
                w2,
                h2,
                2.0,
                5,
              ),
            },
          );
        }
      }
    }
  }

  const caseFoamLayer = finalizeLayer(
    {
      id: 'case-foam',
      name: 'Case Foam',
      description:
        '2.0 mm bottom acoustic liner inset 1.5 mm from perimeter with battery and SBC bay cutouts.',
      thicknessMm: 2.0,
      recommended: true,
      quantity: 1,
      materialHint: 'Poron / PE / EVA Foam (2.0 mm)',
    },
    caseFoamOuter,
    caseFoamCutouts,
    baseOriginOffset,
    warnings,
  );

  const layers: PlateLayer[] = [
    switchPlateLayer,
    topBezelLayer,
    middleSpacerLayer,
    bottomPlateLayer,
    plateFoamLayer,
    caseFoamLayer,
  ];

  const stabilizedKeyCount = layoutGeometry.stabilizerSummary.total;
  const peripheralCutouts = switchPlateLayer.cutouts.filter(
    (c) =>
      c.kind === 'encoder' ||
      c.kind === 'display' ||
      c.kind === 'trackpad' ||
      c.kind === 'trackball',
  ).length;
  const totalThicknessMm = layers
    .filter((l) => l.recommended)
    .reduce((sum, l) => sum + l.thicknessMm * l.quantity, 0);

  return {
    layers,
    warnings,
    summary: {
      widthMm: switchPlateLayer.widthMm,
      heightMm: switchPlateLayer.heightMm,
      switchCutouts: switchPlateLayer.cutouts.filter((c) => c.kind === 'switch').length,
      stabilizerCutouts: stabilizedKeyCount,
      peripheralCutouts,
      mountingHoles: switchPlateLayer.cutouts.filter((c) => c.kind === 'mounting-hole').length,
      totalThicknessMm,
      layerCount: layers.length,
    },
  };
}
