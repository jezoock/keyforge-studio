import {
  type CaseMaterial,
  computeLayoutGeometry,
  getBatterySpec,
  getSbcSpec,
  getSwitchPitchForSwitchType,
  type HeatSetInsertSize,
  type KeyboardProject,
  MODULE_FOOTPRINTS_MM,
} from '@keyforge/core-model';
import { buildPcbDesign } from '@keyforge/pcb-engine';
import { generatePlateStack } from '@keyforge/plate-engine';
import { computeBoxOverlapMm, plateToDeckLocal } from '../kernel/cad-helpers.js';
import type {
  CaseBatteryPlan,
  CaseBox3D,
  CaseCollisionIssue,
  CaseInternalMockup,
  CaseMountingBossPlan,
  CasePeripheralPlan,
  CasePlan,
  CaseSbcPlan,
  CaseSbcPortCutoutPlan,
  CaseWarning,
  HeatSetInsertSpec,
} from '../types.js';

const CASE_MATERIAL_HINTS: Record<CaseMaterial, string> = {
  pla: 'PLA (FDM 3D Print)',
  petg: 'PETG (FDM 3D Print)',
  abs: 'ABS (FDM 3D Print)',
  asa: 'ASA (FDM 3D Print)',
  resin: 'SLA/MSLA Tough Resin',
  'cnc-aluminum': 'CNC Aluminum 6061-T6',
  'acrylic-stacked': 'Stacked Cast Acrylic',
  wood: 'CNC Hardwood',
};

export const HEAT_SET_INSERT_SPECS: Record<HeatSetInsertSize, HeatSetInsertSpec> = {
  m2: {
    size: 'm2',
    bossDiameterMm: 6.2,
    pocketDiameterMm: 3.2,
    pocketDepthMm: 4.0,
    screwThroughDiameterMm: 2.4,
    counterboreDiameterMm: 4.4,
    counterboreDepthMm: 2.2,
  },
  'm2.5': {
    size: 'm2.5',
    bossDiameterMm: 7.2,
    pocketDiameterMm: 4.0,
    pocketDepthMm: 5.0,
    screwThroughDiameterMm: 2.9,
    counterboreDiameterMm: 5.2,
    counterboreDepthMm: 2.6,
  },
  m3: {
    size: 'm3',
    bossDiameterMm: 8.4,
    pocketDiameterMm: 4.6,
    pocketDepthMm: 5.7,
    screwThroughDiameterMm: 3.4,
    counterboreDiameterMm: 6.2,
    counterboreDepthMm: 3.2,
  },
};

function makeBox3D(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): CaseBox3D {
  return {
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    widthMm: Math.max(0, maxX - minX),
    depthMm: Math.max(0, maxY - minY),
    heightMm: Math.max(0, maxZ - minZ),
  };
}

function resolveCoolingHeightMm(cooling: KeyboardProject['hardware']['sbc']['cooling']): number {
  switch (cooling) {
    case 'fan-40mm':
      return 10.0;
    case 'fan-30mm':
      return 7.5;
    case 'passive-heatsink':
      return 4.5;
  }
}

function resolveBezelLipMm(profile: KeyboardProject['case']['profile']): number {
  switch (profile) {
    case 'high-profile':
      return 5.5;
    case 'low-profile':
      return 2.0;
    case 'floating':
      return 0.0;
  }
}

function resolvePeripherals(
  project: KeyboardProject,
  plateOriginOffsetMm: { x: number; y: number },
  plateWidthMm: number,
  plateDepthMm: number,
): CasePeripheralPlan[] {
  const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
  const layoutGeom = computeLayoutGeometry(project.layout, pitch);
  const keyGeomMap = new Map(layoutGeom.keys.map((k) => [k.id, k]));
  const result: CasePeripheralPlan[] = [];
  const handledKeyIds = new Set<string>();
  const { peripherals } = project.hardware;

  const toDeck = (kleX: number, kleY: number): [number, number] =>
    plateToDeckLocal(
      kleX - plateOriginOffsetMm.x,
      kleY - plateOriginOffsetMm.y,
      plateWidthMm,
      plateDepthMm,
    );

  for (const key of project.layout.keys) {
    if (key.decal || key.role === 'switch' || key.role === 'blocker') {
      continue;
    }
    const kg = keyGeomMap.get(key.id);
    if (!kg) continue;
    handledKeyIds.add(key.id);
    const [deckX, deckY] = toDeck(kg.centerMm.x, kg.centerMm.y);

    if (key.role === 'encoder') {
      const fp = MODULE_FOOTPRINTS_MM.ec11;
      result.push({
        id: `encoder-${key.id}`,
        kind: 'encoder',
        model: 'ec11',
        deckX,
        deckY,
        angleDeg: kg.rotationAngle,
        widthMm: fp.widthMm,
        depthMm: fp.heightMm,
      });
    } else if (key.role === 'oled' && peripherals.display) {
      const fp = MODULE_FOOTPRINTS_MM[peripherals.display.model];
      result.push({
        id: `display-${key.id}`,
        kind: 'display',
        model: peripherals.display.model,
        deckX,
        deckY,
        angleDeg: kg.rotationAngle + (peripherals.display.rotationDeg ?? 0),
        widthMm: fp.widthMm,
        depthMm: fp.heightMm,
      });
    } else if (key.role === 'trackpad' && peripherals.trackpad) {
      const fp = MODULE_FOOTPRINTS_MM[peripherals.trackpad.model];
      result.push({
        id: `trackpad-${key.id}`,
        kind: 'trackpad',
        model: peripherals.trackpad.model,
        deckX,
        deckY,
        angleDeg: kg.rotationAngle,
        widthMm: fp.widthMm,
        depthMm: fp.heightMm,
        ...('diameterMm' in fp ? { diameterMm: fp.diameterMm } : {}),
      });
    } else if (key.role === 'trackball' && peripherals.trackball) {
      const fp = MODULE_FOOTPRINTS_MM[peripherals.trackball.model];
      result.push({
        id: `trackball-${key.id}`,
        kind: 'trackball',
        model: peripherals.trackball.model,
        deckX,
        deckY,
        angleDeg: kg.rotationAngle,
        widthMm: fp.widthMm,
        depthMm: fp.heightMm,
        ...('diameterMm' in fp ? { diameterMm: fp.diameterMm } : {}),
        bearingType: peripherals.trackball.bearingType,
      });
    }
  }

  for (const enc of peripherals.encoders) {
    if (enc.keyId && handledKeyIds.has(enc.keyId)) continue;
    if (enc.xMm !== undefined && enc.yMm !== undefined) {
      const [deckX, deckY] = toDeck(enc.xMm, enc.yMm);
      const fp = MODULE_FOOTPRINTS_MM.ec11;
      result.push({
        id: enc.id,
        kind: 'encoder',
        model: 'ec11',
        deckX,
        deckY,
        angleDeg: 0,
        widthMm: fp.widthMm,
        depthMm: fp.heightMm,
      });
    }
  }
  if (
    peripherals.display &&
    !(peripherals.display.keyId && handledKeyIds.has(peripherals.display.keyId)) &&
    peripherals.display.xMm !== undefined &&
    peripherals.display.yMm !== undefined
  ) {
    const [deckX, deckY] = toDeck(peripherals.display.xMm, peripherals.display.yMm);
    const fp = MODULE_FOOTPRINTS_MM[peripherals.display.model];
    result.push({
      id: 'hw-display',
      kind: 'display',
      model: peripherals.display.model,
      deckX,
      deckY,
      angleDeg: peripherals.display.rotationDeg ?? 0,
      widthMm: fp.widthMm,
      depthMm: fp.heightMm,
    });
  }
  if (
    peripherals.trackpad &&
    !(peripherals.trackpad.keyId && handledKeyIds.has(peripherals.trackpad.keyId)) &&
    peripherals.trackpad.xMm !== undefined &&
    peripherals.trackpad.yMm !== undefined
  ) {
    const [deckX, deckY] = toDeck(peripherals.trackpad.xMm, peripherals.trackpad.yMm);
    const fp = MODULE_FOOTPRINTS_MM[peripherals.trackpad.model];
    result.push({
      id: 'hw-trackpad',
      kind: 'trackpad',
      model: peripherals.trackpad.model,
      deckX,
      deckY,
      angleDeg: 0,
      widthMm: fp.widthMm,
      depthMm: fp.heightMm,
      ...('diameterMm' in fp ? { diameterMm: fp.diameterMm } : {}),
    });
  }
  if (
    peripherals.trackball &&
    !(peripherals.trackball.keyId && handledKeyIds.has(peripherals.trackball.keyId)) &&
    peripherals.trackball.xMm !== undefined &&
    peripherals.trackball.yMm !== undefined
  ) {
    const [deckX, deckY] = toDeck(peripherals.trackball.xMm, peripherals.trackball.yMm);
    const fp = MODULE_FOOTPRINTS_MM[peripherals.trackball.model];
    result.push({
      id: 'hw-trackball',
      kind: 'trackball',
      model: peripherals.trackball.model,
      deckX,
      deckY,
      angleDeg: 0,
      widthMm: fp.widthMm,
      depthMm: fp.heightMm,
      ...('diameterMm' in fp ? { diameterMm: fp.diameterMm } : {}),
      bearingType: peripherals.trackball.bearingType,
    });
  }

  return result;
}

/**
 * Computes the unified parametric mechanical plan combining plate stack, PCB outline & mounting
 * holes, battery envelope, SBC bay, pointing devices, tilted typing wedge, and collision checks.
 */
export function buildCasePlan(project: KeyboardProject): CasePlan {
  const warnings: CaseWarning[] = [];
  const collisions: CaseCollisionIssue[] = [];

  const plateStack = generatePlateStack(project);
  const pcbDesign = buildPcbDesign(project);

  const switchPlate = plateStack.layers.find((layer) => layer.id === 'switch-plate');
  if (!switchPlate) {
    throw new Error('Plate stack did not produce a switch-plate layer.');
  }

  const caseCfg = project.case;
  const isChoc =
    project.hardware.switchType === 'choc-v1-solder' ||
    project.hardware.switchType === 'choc-v1-hotswap';
  const switchToPcbGapMm = isChoc ? 2.2 : 5.0;
  const pcbThicknessMm = project.pcb.thicknessMm;
  const plateThicknessMm = switchPlate.thicknessMm;
  const bezelLipMm = resolveBezelLipMm(caseCfg.profile);

  const plateWidthMm = Math.max(switchPlate.widthMm, pcbDesign.outline.widthMm);
  const plateDepthMm = Math.max(switchPlate.heightMm, pcbDesign.outline.heightMm);

  const wallThicknessMm = Math.max(2.0, caseCfg.wallThicknessMm);
  const bottomThicknessMm = Math.max(1.8, caseCfg.bottomThicknessMm);
  const bezelWidthMm = Math.max(0, caseCfg.bezelWidthMm);
  const cornerRadiusMm = caseCfg.cornerRadiusMm;

  const typingAngleDeg = Math.max(0, Math.min(15, caseCfg.typingAngleDeg));
  const typingAngleRad = (typingAngleDeg * Math.PI) / 180;
  const tanAngle = Math.tan(typingAngleRad);
  const sinAngle = Math.sin(typingAngleRad);
  const cosAngle = Math.cos(typingAngleRad);

  const insertSpec = HEAT_SET_INSERT_SPECS[caseCfg.heatSetInsertSize];

  // Check SBC rear-bay extension requirements.
  const sbcEnabled = project.hardware.sbc.enabled;
  const sbcSpec = sbcEnabled
    ? getSbcSpec(project.hardware.sbc.model, project.hardware.sbc.customDimensions)
    : null;
  const plateAlreadyExpandedForRearSbc =
    sbcEnabled &&
    project.hardware.sbc.placement === 'rear-bay' &&
    project.plate.mountStyle === 'sandwich';

  let rearBayDepthMm = 0;
  if (sbcSpec && project.hardware.sbc.placement === 'rear-bay' && !plateAlreadyExpandedForRearSbc) {
    rearBayDepthMm = sbcSpec.mechanical.lengthMm + 12.0;
    warnings.push({
      code: 'case-rear-sbc-bay',
      severity: 'info',
      message: `Extended enclosure rear depth by ${rearBayDepthMm.toFixed(1)} mm for ${sbcSpec.shortName} rear bay.`,
    });
  }

  const peripherals = resolvePeripherals(
    project,
    switchPlate.originOffsetMm,
    switchPlate.widthMm,
    switchPlate.heightMm,
  );

  // Ensure cavity encompasses plate, PCB, and side peripherals cleanly.
  const cavityPadMm = Math.max(1.2, bezelWidthMm > 0 ? Math.min(bezelWidthMm, 2.5) : 1.0);
  let innerWidthMm = plateWidthMm + cavityPadMm * 2;
  let innerDepthMm = plateDepthMm + cavityPadMm * 2 + rearBayDepthMm;

  if (sbcSpec) {
    const minSbcInnerW = sbcSpec.mechanical.widthMm + 12.0;
    if (innerWidthMm < minSbcInnerW) {
      innerWidthMm = minSbcInnerW;
    }
    if (project.hardware.sbc.placement === 'under-pcb') {
      const minSbcInnerD = sbcSpec.mechanical.lengthMm + 10.0;
      if (innerDepthMm < minSbcInnerD) {
        innerDepthMm = minSbcInnerD;
      }
    }
  }

  // Ensure pointing modules on the outer edge (e.g. side trackball) fit inside innerWidthMm.
  for (const p of peripherals) {
    const halfSpanX = (p.diameterMm ?? p.widthMm) * 0.5 + 3.0;
    const halfSpanY = (p.diameterMm ?? p.depthMm) * 0.5 + 3.0;
    const neededW = (Math.abs(p.deckX) + halfSpanX) * 2;
    if (neededW > innerWidthMm) {
      innerWidthMm = neededW;
    }
    const deckFrontMargin = Math.max(0, halfSpanY - p.deckY - plateDepthMm * 0.5);
    if (deckFrontMargin > 0) {
      innerDepthMm += deckFrontMargin * 2;
    }
  }

  const outerWidthMm = innerWidthMm + wallThicknessMm * 2;
  const outerDepthMm = innerDepthMm + wallThicknessMm * 2;

  const deckCenterY = rearBayDepthMm > 0 ? -rearBayDepthMm * 0.5 : 0;
  const rearBayStartY = deckCenterY + plateDepthMm * 0.5 + cavityPadMm;

  // Vertical stackup: preserve user's requested internalClearanceMm so collision detection accurately
  // catches undersized bays, while ensuring case exterior walls remain structurally valid.
  const internalClearanceMm = Math.max(2.0, caseCfg.internalClearanceMm);
  const stackBelowRimMm =
    internalClearanceMm + pcbThicknessMm + switchToPcbGapMm + plateThicknessMm + bezelLipMm;
  const requiredMinFrontHeightMm = bottomThicknessMm + stackBelowRimMm;

  let frontHeightMm = caseCfg.frontHeightMm;
  if (frontHeightMm < requiredMinFrontHeightMm - 0.1) {
    frontHeightMm = Math.ceil(requiredMinFrontHeightMm * 2) / 2;
    warnings.push({
      code: 'front-height-expanded',
      severity: 'info',
      message: `Expanded front height from ${caseCfg.frontHeightMm.toFixed(1)} mm to ${frontHeightMm.toFixed(1)} mm to clear PCB, switches, and ${caseCfg.profile} bezel.`,
    });
  }

  // Keep plate top relative to rim plane so bezel lip height is exact.
  const rimFrontZ = frontHeightMm;
  const rimRearZ = rimFrontZ + outerDepthMm * tanAngle;
  const deckPlateTopOffsetFromRim = bezelLipMm;
  const rimZAtDeckCenter = rimFrontZ + (deckCenterY + outerDepthMm * 0.5) * tanAngle;
  const deckPlateTopZ = rimZAtDeckCenter - deckPlateTopOffsetFromRim;
  const deckPlateBottomZ = deckPlateTopZ - plateThicknessMm;
  const deckPcbTopZ = deckPlateBottomZ - switchToPcbGapMm;
  const deckPcbBottomZ = deckPcbTopZ - pcbThicknessMm;

  // Seam plane sits just above the plate bottom for top-mount / gasket / cyberdeck split shells.
  const seamCenterZ = deckPlateBottomZ;
  const seamFrontZ = seamCenterZ - (deckCenterY + outerDepthMm * 0.5) * tanAngle;

  // Keywell opening bounds: enclose all switch cutouts while keeping palmrest bridges intact.
  let kwMinX = Number.POSITIVE_INFINITY;
  let kwMaxX = Number.NEGATIVE_INFINITY;
  let kwMinY = Number.POSITIVE_INFINITY;
  let kwMaxY = Number.NEGATIVE_INFINITY;
  for (const cutout of switchPlate.cutouts) {
    if (cutout.kind !== 'switch' && cutout.kind !== 'stabilizer') continue;
    for (const pt of cutout.polygon) {
      const [dx, dy] = plateToDeckLocal(pt.x, pt.y, switchPlate.widthMm, switchPlate.heightMm);
      if (dx < kwMinX) kwMinX = dx;
      if (dx > kwMaxX) kwMaxX = dx;
      if (dy < kwMinY) kwMinY = dy;
      if (dy > kwMaxY) kwMaxY = dy;
    }
  }
  const hasSwitches = Number.isFinite(kwMinX);
  const keycapExtraMm = 2.6;
  const maxKeywellW = Math.max(20, outerWidthMm - Math.max(bezelWidthMm, wallThicknessMm) * 2);
  const maxKeywellD = Math.max(20, plateDepthMm + 1.0);
  const keywellWidthMm = hasSwitches
    ? Math.min(maxKeywellW, kwMaxX - kwMinX + keycapExtraMm * 2)
    : Math.max(20, plateWidthMm - Math.max(4, bezelWidthMm) * 2);
  const keywellDepthMm = hasSwitches
    ? Math.min(maxKeywellD, kwMaxY - kwMinY + keycapExtraMm * 2)
    : Math.max(20, plateDepthMm - Math.max(4, bezelWidthMm) * 2);
  const keywellOffsetY = hasSwitches ? (kwMinY + kwMaxY) * 0.5 : 0;

  // Mounting bosses aligned with plate mounting holes (or corner fallbacks).
  const mountingBosses: CaseMountingBossPlan[] = [];
  if (pcbDesign.mountingHoles.length > 0) {
    for (const hole of pcbDesign.mountingHoles) {
      const kleX = hole.x - pcbDesign.originOffsetMm.x;
      const kleY = hole.y - pcbDesign.originOffsetMm.y;
      const [deckX, deckY] = plateToDeckLocal(
        kleX - switchPlate.originOffsetMm.x,
        kleY - switchPlate.originOffsetMm.y,
        switchPlate.widthMm,
        switchPlate.heightMm,
      );
      if (
        Math.abs(deckX) < innerWidthMm * 0.5 - insertSpec.bossDiameterMm * 0.3 &&
        Math.abs(deckY) < plateDepthMm * 0.5 - insertSpec.bossDiameterMm * 0.3
      ) {
        mountingBosses.push({
          id: hole.ref,
          deckX,
          deckY,
          source: hole.source,
        });
      }
    }
  }
  if (mountingBosses.length < 4) {
    const bx = Math.max(8, plateWidthMm * 0.5 - 6.0);
    const by = Math.max(8, plateDepthMm * 0.5 - 6.0);
    const corners: Array<[string, number, number]> = [
      ['H-FL', -bx, -by],
      ['H-FR', bx, -by],
      ['H-RL', -bx, by],
      ['H-RR', bx, by],
    ];
    for (const [id, x, y] of corners) {
      if (!mountingBosses.some((b) => Math.hypot(b.deckX - x, b.deckY - y) < 10)) {
        mountingBosses.push({ id, deckX: x, deckY: y, source: 'corner-fallback' });
      }
    }
  }

  // Controller USB-C port world coordinates.
  const usbSide = project.pcb.usbCutoutSide;
  const controllerPlacement = project.pcb.controllerPlacement;
  const usbWidthMm = 12.0;
  const usbHeightMm = 6.8;
  let usbCenterX = 0;
  let usbCenterY = outerDepthMm * 0.5;
  if (usbSide === 'top') {
    usbCenterX =
      controllerPlacement === 'top-left'
        ? -plateWidthMm * 0.32
        : controllerPlacement === 'top-right'
          ? plateWidthMm * 0.32
          : 0;
    usbCenterY = outerDepthMm * 0.5;
  } else if (usbSide === 'left') {
    usbCenterX = -outerWidthMm * 0.5;
    usbCenterY = deckCenterY + plateDepthMm * 0.25;
  } else {
    usbCenterX = outerWidthMm * 0.5;
    usbCenterY = deckCenterY + plateDepthMm * 0.25;
  }
  const pcbZAtUsb = deckPcbTopZ + (usbCenterY - deckCenterY) * tanAngle;
  const usbCenterZ = Math.max(bottomThicknessMm + usbHeightMm * 0.5 + 0.5, pcbZAtUsb + 1.6);

  // Plan SBC bay.
  let sbc: CaseSbcPlan | null = null;
  if (sbcSpec) {
    const coolingHeightMm = resolveCoolingHeightMm(project.hardware.sbc.cooling);
    const mech = sbcSpec.mechanical;
    const isRearBay = project.hardware.sbc.placement === 'rear-bay';
    const standoffHeightMm = 4.0;
    const floorZ = bottomThicknessMm;
    const standoffTopZ = floorZ + standoffHeightMm;
    const bayWidthMm = mech.widthMm + 4.0;
    const bayLengthMm = mech.lengthMm + 4.0;
    const bayHeightMm =
      standoffHeightMm + mech.pcbThicknessMm + mech.maxComponentHeightMm + coolingHeightMm;

    // Position SBC toward the left/center inside the rear bay so an 18650 battery can sit alongside it.
    const canOffsetLeftForBattery =
      isRearBay && project.hardware.power.enabled && innerWidthMm > mech.widthMm + 90;
    const centerX = canOffsetLeftForBattery ? -(innerWidthMm * 0.5 - bayWidthMm * 0.5 - 8.0) : 0;
    const centerY = isRearBay
      ? outerDepthMm * 0.5 - wallThicknessMm - bayLengthMm * 0.5 - 2.0
      : deckCenterY;

    const ports: CaseSbcPortCutoutPlan[] = [];
    for (const port of mech.ports) {
      if (port.type === 'gpio-40pin' && !project.hardware.sbc.exposeGpioSlot) {
        continue;
      }
      const fitW = port.widthMm + 1.2;
      const fitH = port.heightMm + 1.2;
      const portCenterZ = standoffTopZ + mech.pcbThicknessMm + port.heightMm * 0.5 + port.zOffsetMm;
      let centerAlongWallMm = 0;
      if (port.side === 'front' || port.side === 'rear') {
        centerAlongWallMm = centerX - mech.widthMm * 0.5 + port.offsetMm;
      } else {
        centerAlongWallMm = centerY + mech.lengthMm * 0.5 - port.offsetMm;
      }
      ports.push({
        id: port.id,
        type: port.type,
        side: port.side,
        centerAlongWallMm,
        centerZ: portCenterZ,
        widthMm: fitW,
        heightMm: fitH,
      });
    }

    const bounds = makeBox3D(
      centerX - bayWidthMm * 0.5,
      centerY - bayLengthMm * 0.5,
      floorZ,
      centerX + bayWidthMm * 0.5,
      centerY + bayLengthMm * 0.5,
      floorZ + bayHeightMm,
    );

    sbc = {
      enabled: true,
      model: sbcSpec.model,
      name: sbcSpec.shortName,
      placement: project.hardware.sbc.placement,
      cooling: project.hardware.sbc.cooling,
      exposeGpioSlot: project.hardware.sbc.exposeGpioSlot,
      pcbWidthMm: mech.widthMm,
      pcbLengthMm: mech.lengthMm,
      pcbThicknessMm: mech.pcbThicknessMm,
      maxComponentHeightMm: mech.maxComponentHeightMm,
      coolingHeightMm,
      mountingHoleSpacingX: mech.mountingHoleSpacingMm.x,
      mountingHoleSpacingY: mech.mountingHoleSpacingMm.y,
      mountingHoleDiameterMm: mech.mountingHoleDiameterMm,
      centerX,
      centerY,
      standoffTopZ,
      floorZ,
      bayWidthMm,
      bayLengthMm,
      bayHeightMm,
      ports,
      bounds,
    };
  }

  // Plan Battery bay.
  let battery: CaseBatteryPlan | null = null;
  if (project.hardware.power.enabled) {
    const batSpec = getBatterySpec(
      project.hardware.power.batteryModel,
      project.hardware.power.batteryDimensionsMm,
    );
    const isPouch = batSpec.formFactor !== 'cylindrical';
    const swellAllowanceZ = isPouch ? 1.5 : 1.0;
    const xyAllowance = 1.6;
    const bayLengthMm = batSpec.lengthMm + xyAllowance;
    const bayWidthMm = batSpec.widthMm + xyAllowance;
    const bayHeightMm = batSpec.heightMm + swellAllowanceZ;
    const floorZ = bottomThicknessMm;

    let centerX = 0;
    let centerY = deckCenterY;
    if (sbc && sbc.placement === 'rear-bay' && innerWidthMm > sbc.bayWidthMm + bayLengthMm + 16) {
      centerX = innerWidthMm * 0.5 - bayLengthMm * 0.5 - 8.0;
      centerY = outerDepthMm * 0.5 - wallThicknessMm - bayWidthMm * 0.5 - 6.0;
    } else if (project.hardware.power.batteryModel === 'liion-18650-3500' && rearBayDepthMm > 0) {
      centerX = innerWidthMm * 0.5 - bayLengthMm * 0.5 - 8.0;
      centerY = outerDepthMm * 0.5 - wallThicknessMm - bayWidthMm * 0.5 - 6.0;
    }

    const switchSide: 'rear' | 'right' | 'left' = usbSide === 'top' ? 'rear' : 'right';
    const switchPosMm =
      switchSide === 'rear'
        ? usbCenterX >= 0
          ? usbCenterX - 20.0
          : usbCenterX + 20.0
        : deckCenterY - 18.0;

    battery = {
      enabled: true,
      model: batSpec.model,
      formFactor: batSpec.formFactor,
      cellLengthMm: batSpec.lengthMm,
      cellWidthMm: batSpec.widthMm,
      cellHeightMm: batSpec.heightMm,
      bayLengthMm,
      bayWidthMm,
      bayHeightMm,
      centerX,
      centerY,
      floorZ,
      powerSwitch: project.hardware.power.powerSwitch,
      switchSide,
      switchPosMm,
      chargeLedHole: true,
      bounds: makeBox3D(
        centerX - bayLengthMm * 0.5,
        centerY - bayWidthMm * 0.5,
        floorZ,
        centerX + bayLengthMm * 0.5,
        centerY + bayWidthMm * 0.5,
        floorZ + bayHeightMm,
      ),
    };
  }

  // Approximate PCB 3D AABB for clearance checks (projected to desk space).
  const pcbFrontY = deckCenterY - plateDepthMm * 0.5;
  const pcbRearY = deckCenterY + plateDepthMm * 0.5;
  const pcbMinZ = deckPcbBottomZ - plateDepthMm * 0.5 * tanAngle;
  const pcbMaxZ = deckPcbTopZ + plateDepthMm * 0.5 * tanAngle;
  const pcbBox = makeBox3D(
    -plateWidthMm * 0.5,
    pcbFrontY,
    pcbMinZ,
    plateWidthMm * 0.5,
    pcbRearY,
    pcbMaxZ,
  );

  // Check collisions between internal subsystems.
  if (battery) {
    // Check vertical PCB clearance at battery center Y (accounts for typing angle wedge accurately).
    const pcbBottomAtBatteryY = deckPcbBottomZ + (battery.centerY - deckCenterY) * tanAngle;
    const batteryIntersectsPcbXY =
      battery.bounds.maxX > pcbBox.minX &&
      battery.bounds.minX < pcbBox.maxX &&
      battery.bounds.maxY > pcbBox.minY &&
      battery.bounds.minY < pcbBox.maxY;
    if (batteryIntersectsPcbXY && battery.bounds.maxZ > pcbBottomAtBatteryY + 0.1) {
      const overlapMm = battery.bounds.maxZ - pcbBottomAtBatteryY;
      collisions.push({
        code: 'battery-pcb-collision',
        severity: overlapMm > 1.0 ? 'error' : 'warning',
        partA: 'battery-bay',
        partB: 'pcb',
        overlapMm,
        message: `Battery bay (${battery.model}, ${battery.bayHeightMm.toFixed(1)} mm tall) overlaps the PCB underside by ${overlapMm.toFixed(1)} mm. Increase internalClearanceMm or use a thinner cell.`,
      });
    }
    const rimAtBatY = rimFrontZ + (battery.centerY + outerDepthMm * 0.5) * tanAngle;
    if (battery.bounds.maxZ > rimAtBatY - 1.5) {
      const overlapMm = battery.bounds.maxZ - (rimAtBatY - 1.5);
      collisions.push({
        code: 'battery-roof-collision',
        severity: 'error',
        partA: 'battery-bay',
        partB: 'top-case',
        overlapMm,
        message: `Battery bay exceeds enclosure top clearance by ${overlapMm.toFixed(1)} mm.`,
      });
    }
  }

  if (sbc) {
    if (sbc.placement === 'under-pcb') {
      const pcbBottomAtSbcY = deckPcbBottomZ + (sbc.centerY - deckCenterY) * tanAngle;
      if (sbc.bounds.maxZ > pcbBottomAtSbcY + 0.1) {
        const overlapMm = sbc.bounds.maxZ - pcbBottomAtSbcY;
        collisions.push({
          code: 'sbc-pcb-collision',
          severity: 'error',
          partA: 'sbc-bay',
          partB: 'pcb',
          overlapMm,
          message: `Under-PCB SBC bay (${sbc.name}, ${sbc.bayHeightMm.toFixed(1)} mm tall incl. cooling) overlaps keyboard PCB underside by ${overlapMm.toFixed(1)} mm.`,
        });
      }
    } else {
      const rimAtSbcY = rimFrontZ + (sbc.centerY + outerDepthMm * 0.5) * tanAngle;
      if (sbc.bounds.maxZ > rimAtSbcY - 2.0) {
        const overlapMm = sbc.bounds.maxZ - (rimAtSbcY - 2.0);
        collisions.push({
          code: 'sbc-roof-collision',
          severity: 'warning',
          partA: 'sbc-bay',
          partB: 'top-case',
          overlapMm,
          message: `Rear-bay SBC (${sbc.name}) cooling envelope approaches or exceeds top enclosure roof by ${overlapMm.toFixed(1)} mm.`,
        });
      }
    }

    if (battery) {
      const batSbcOverlap = computeBoxOverlapMm(battery.bounds, sbc.bounds);
      if (batSbcOverlap > 0.2) {
        collisions.push({
          code: 'battery-sbc-collision',
          severity: 'error',
          partA: 'battery-bay',
          partB: 'sbc-bay',
          overlapMm: batSbcOverlap,
          message: `Battery bay overlaps ${sbc.name} bay by ${batSbcOverlap.toFixed(1)} mm.`,
        });
      }
    }
  }

  for (const p of peripherals) {
    const worldX = p.deckX;
    const worldY = p.deckY + deckCenterY;
    if (p.kind === 'trackball' && p.model !== 'pimoroni-i2c') {
      const ballD = p.diameterMm ?? 34;
      const ballRadius = ballD * 0.5;
      const plateZ = deckPlateTopZ + p.deckY * tanAngle;
      const ballCenterZ = plateZ + ballRadius * 0.15;
      const cupBottomZ = ballCenterZ - ballRadius - 4.2;
      const cupBox = makeBox3D(
        worldX - ballRadius - 3,
        worldY - ballRadius - 3,
        cupBottomZ,
        worldX + ballRadius + 3,
        worldY + ballRadius + 3,
        ballCenterZ + ballRadius,
      );
      if (cupBottomZ < bottomThicknessMm) {
        const overlapMm = bottomThicknessMm - cupBottomZ;
        collisions.push({
          code: 'trackball-floor-collision',
          severity: 'warning',
          partA: 'trackball-cup',
          partB: 'bottom-case',
          overlapMm,
          message: `Trackball cup (${ballD} mm ball) extends ${overlapMm.toFixed(1)} mm below case floor Z=${bottomThicknessMm.toFixed(1)} mm.`,
        });
      }
      if (battery) {
        const ov = computeBoxOverlapMm(cupBox, battery.bounds);
        if (ov > 0.2) {
          collisions.push({
            code: 'trackball-battery-collision',
            severity: 'error',
            partA: 'trackball-cup',
            partB: 'battery-bay',
            overlapMm: ov,
            message: `Trackball cup overlaps battery bay by ${ov.toFixed(1)} mm.`,
          });
        }
      }
      if (sbc) {
        const ov = computeBoxOverlapMm(cupBox, sbc.bounds);
        if (ov > 0.2) {
          collisions.push({
            code: 'trackball-sbc-collision',
            severity: 'error',
            partA: 'trackball-cup',
            partB: 'sbc-bay',
            overlapMm: ov,
            message: `Trackball cup overlaps ${sbc.name} bay by ${ov.toFixed(1)} mm.`,
          });
        }
      }
    }
    if (p.kind === 'trackpad') {
      const tpPlateZ = deckPlateTopZ + p.deckY * tanAngle;
      const tpBox = makeBox3D(
        worldX - p.widthMm * 0.5,
        worldY - p.depthMm * 0.5,
        tpPlateZ - 4.0,
        worldX + p.widthMm * 0.5,
        worldY + p.depthMm * 0.5,
        tpPlateZ + 1.0,
      );
      if (battery) {
        const ov = computeBoxOverlapMm(tpBox, battery.bounds);
        if (ov > 0.2) {
          collisions.push({
            code: 'trackpad-battery-collision',
            severity: 'warning',
            partA: 'trackpad-mount',
            partB: 'battery-bay',
            overlapMm: ov,
            message: `Trackpad module pocket overlaps battery bay by ${ov.toFixed(1)} mm.`,
          });
        }
      }
    }
  }

  for (const col of collisions) {
    warnings.push({
      code: col.code,
      severity: col.severity,
      message: col.message,
    });
  }

  // Build lightweight Three.js internal mockups for PR #11 viewport preview.
  const internalMockups: CaseInternalMockup[] = [
    {
      id: 'mockup-pcb',
      kind: 'pcb',
      label: 'Keyboard PCB',
      centerMm: [0, deckCenterY, (deckPcbTopZ + deckPcbBottomZ) * 0.5],
      sizeMm: [pcbDesign.outline.widthMm, pcbDesign.outline.heightMm, pcbThicknessMm],
      tiltAngleDeg: typingAngleDeg,
      colorHex: '#1e293b',
      shape: 'box',
    },
    {
      id: 'mockup-plate',
      kind: 'plate',
      label: 'Switch Plate',
      centerMm: [0, deckCenterY, (deckPlateTopZ + deckPlateBottomZ) * 0.5],
      sizeMm: [plateWidthMm, plateDepthMm, plateThicknessMm],
      tiltAngleDeg: typingAngleDeg,
      colorHex: '#94a3b8',
      shape: 'box',
    },
  ];

  if (battery) {
    internalMockups.push({
      id: 'mockup-battery',
      kind: 'battery',
      label: `Battery (${battery.model})`,
      centerMm: [battery.centerX, battery.centerY, battery.floorZ + battery.cellHeightMm * 0.5],
      sizeMm: [battery.cellLengthMm, battery.cellWidthMm, battery.cellHeightMm],
      tiltAngleDeg: 0,
      colorHex: '#0284c7',
      shape: battery.formFactor === 'cylindrical' ? 'cylinder' : 'box',
      ...(battery.formFactor === 'cylindrical' ? { radiusMm: battery.cellHeightMm * 0.5 } : {}),
    });
  }

  if (sbc) {
    internalMockups.push({
      id: 'mockup-sbc',
      kind: 'sbc',
      label: sbc.name,
      centerMm: [sbc.centerX, sbc.centerY, sbc.standoffTopZ + sbc.pcbThicknessMm * 0.5],
      sizeMm: [sbc.pcbWidthMm, sbc.pcbLengthMm, sbc.pcbThicknessMm],
      tiltAngleDeg: 0,
      colorHex: '#15803d',
      shape: 'box',
    });
    internalMockups.push({
      id: 'mockup-sbc-cooling',
      kind: 'sbc-cooling',
      label: `Cooling (${sbc.cooling})`,
      centerMm: [
        sbc.centerX,
        sbc.centerY,
        sbc.standoffTopZ +
          sbc.pcbThicknessMm +
          sbc.maxComponentHeightMm +
          sbc.coolingHeightMm * 0.5,
      ],
      sizeMm: [
        sbc.cooling === 'fan-40mm' ? 40 : sbc.cooling === 'fan-30mm' ? 30 : 32,
        sbc.cooling === 'fan-40mm' ? 40 : sbc.cooling === 'fan-30mm' ? 30 : 28,
        sbc.coolingHeightMm,
      ],
      tiltAngleDeg: 0,
      colorHex: '#64748b',
      shape: sbc.cooling === 'passive-heatsink' ? 'box' : 'cylinder',
      ...(sbc.cooling === 'fan-40mm'
        ? { radiusMm: 20 }
        : sbc.cooling === 'fan-30mm'
          ? { radiusMm: 15 }
          : {}),
    });
  }

  for (const p of peripherals) {
    const worldX = p.deckX;
    const worldY = p.deckY + deckCenterY;
    const zAtP = deckPlateTopZ + p.deckY * tanAngle;
    if (p.kind === 'trackball') {
      const ballD = p.model === 'pimoroni-i2c' ? 4.4 : (p.diameterMm ?? 34);
      internalMockups.push({
        id: `mockup-${p.id}`,
        kind: 'trackball',
        label: `Trackball (${p.model})`,
        centerMm: [worldX, worldY, zAtP + ballD * 0.5 * 0.15],
        sizeMm: [ballD, ballD, ballD],
        tiltAngleDeg: typingAngleDeg,
        colorHex: '#dc2626',
        shape: 'sphere',
        radiusMm: ballD * 0.5,
      });
    } else if (p.kind === 'trackpad') {
      internalMockups.push({
        id: `mockup-${p.id}`,
        kind: 'trackpad',
        label: `Trackpad (${p.model})`,
        centerMm: [worldX, worldY, zAtP + 0.5],
        sizeMm: [p.widthMm, p.depthMm, 2.0],
        tiltAngleDeg: typingAngleDeg,
        rotationZDeg: p.angleDeg,
        colorHex: '#0f172a',
        shape: p.diameterMm ? 'cylinder' : 'box',
        ...(p.diameterMm ? { radiusMm: p.diameterMm * 0.5 } : {}),
      });
    } else if (p.kind === 'display') {
      internalMockups.push({
        id: `mockup-${p.id}`,
        kind: 'display',
        label: `Display (${p.model})`,
        centerMm: [worldX, worldY, zAtP + 1.5],
        sizeMm: [p.widthMm, p.depthMm, 2.5],
        tiltAngleDeg: typingAngleDeg,
        rotationZDeg: p.angleDeg,
        colorHex: '#0ea5e9',
        shape: 'box',
      });
    } else if (p.kind === 'encoder') {
      internalMockups.push({
        id: `mockup-${p.id}`,
        kind: 'encoder',
        label: 'EC11 Encoder',
        centerMm: [worldX, worldY, zAtP + 6.0],
        sizeMm: [14, 14, 12],
        tiltAngleDeg: typingAngleDeg,
        colorHex: '#475569',
        shape: 'cylinder',
        radiusMm: 7.0,
      });
    }
  }

  return {
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    mountStyle: caseCfg.mountStyle,
    profile: caseCfg.profile,
    materialHint: CASE_MATERIAL_HINTS[caseCfg.material],
    colorHex: caseCfg.colorHex,
    typingAngleDeg,
    typingAngleRad,
    tanAngle,
    cosAngle,
    sinAngle,
    wallThicknessMm,
    bottomThicknessMm,
    bezelWidthMm,
    bezelLipMm,
    cornerRadiusMm,
    internalClearanceMm,
    frontHeightMm,
    rearHeightMm: rimRearZ,
    plateWidthMm,
    plateDepthMm,
    plateOriginOffsetMm: switchPlate.originOffsetMm,
    plateThicknessMm,
    pcbThicknessMm,
    switchToPcbGapMm,
    innerWidthMm,
    innerDepthMm,
    outerWidthMm,
    outerDepthMm,
    deckCenterY,
    deckPlateBottomZ,
    deckPcbTopZ,
    seamCenterZ,
    rimFrontZ,
    rimRearZ,
    seamFrontZ,
    keywellWidthMm,
    keywellDepthMm,
    keywellOffsetY,
    gasketTabCount: project.plate.gasketTabCount,
    insertSpec,
    mountingBosses,
    peripherals,
    battery,
    sbc,
    usbPort: {
      side: usbSide,
      centerX: usbCenterX,
      centerY: usbCenterY,
      centerZ: usbCenterZ,
      widthMm: usbWidthMm,
      heightMm: usbHeightMm,
    },
    resetHole: {
      enabled: project.hardware.peripherals.resetSwitch,
      x: Math.max(-plateWidthMm * 0.4, Math.min(plateWidthMm * 0.4, usbCenterX * 0.5)),
      y: deckCenterY,
      diameterMm: 4.0,
    },
    rgbUnderglowCount: project.hardware.peripherals.rgbUnderglow,
    includeWristRest: caseCfg.includeWristRest,
    wristRestDepthMm: caseCfg.wristRestDepthMm,
    rearBayDepthMm,
    rearBayStartY,
    internalMockups,
    collisions,
    warnings,
  };
}
