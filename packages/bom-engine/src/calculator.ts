import {
  type BomCategory,
  type BomOverride,
  type Currency,
  computeLayoutGeometry,
  getBatterySpec,
  getControllerSpec,
  getSbcSpec,
  getSwitchPitchForSwitchType,
  type KeyboardProject,
  type PhysicalKey,
} from '@keyforge/core-model';
import { buildPcbDesign } from '@keyforge/pcb-engine';
import { generatePlateStack } from '@keyforge/plate-engine';
import { getCatalogPart, getSupplierMeta, resolveSupplierByQuery } from './catalog/index.js';
import type {
  BomCalculationOptions,
  BomCalculationResult,
  BomCategorySummary,
  BomLineItem,
  BomSupplierSummary,
  BomWarning,
  CatalogPart,
  KeycapWidthSummary,
  SupplierId,
  SupplierSkuListing,
} from './types.js';

const EUR_TO_USD = 1.08;

const CATEGORY_ORDER: readonly BomCategory[] = [
  'controller',
  'switches',
  'diodes',
  'stabilizers',
  'keycaps',
  'peripherals',
  'power',
  'sbc',
  'pcb',
  'plate',
  'case',
  'fasteners',
  'other',
];

const CATEGORY_RANK = new Map<BomCategory, number>(CATEGORY_ORDER.map((cat, idx) => [cat, idx]));

const PRINTED_CASE_MATERIALS = new Set(['pla', 'petg', 'abs', 'asa', 'resin']);

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundUnitPrice(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function formatRefSortKey(ref: string): [string, number, string] {
  const match = /^([A-Za-z_]+)(\d+)$/.exec(ref);
  if (!match) return [ref, 0, ref];
  return [match[1] ?? ref, Number.parseInt(match[2] ?? '0', 10), ref];
}

function compareRefs(a: string, b: string): number {
  const ka = formatRefSortKey(a);
  const kb = formatRefSortKey(b);
  if (ka[0] !== kb[0]) return ka[0].localeCompare(kb[0]);
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  return ka[2].localeCompare(kb[2]);
}

function dedupeAndSortRefs(refs: readonly string[]): string[] {
  return [...new Set(refs)].sort(compareRefs);
}

interface RawLineAcc {
  partKey: string;
  requiredQty: number;
  designators: string[];
  notes: string[];
  categoryOverride?: BomCategory;
}

function selectPreferredListing(
  part: CatalogPart,
  preferredSuppliers: readonly string[],
): SupplierSkuListing | undefined {
  if (part.listings.length === 0) return undefined;

  for (const pref of preferredSuppliers) {
    const resolved = resolveSupplierByQuery(pref);
    if (resolved) {
      const match = part.listings.find((l) => l.supplier === resolved.id);
      if (match) return match;
    }
    const directNorm = pref.trim().toLowerCase();
    const directMatch = part.listings.find(
      (l) =>
        l.supplier.toLowerCase() === directNorm ||
        getSupplierMeta(l.supplier).name.toLowerCase() === directNorm,
    );
    if (directMatch) return directMatch;
  }

  let best = part.listings[0];
  for (const listing of part.listings) {
    if (best && listing.estimatedUnitPriceEur < best.estimatedUnitPriceEur) {
      best = listing;
    }
  }
  return best;
}

function resolveListingUnitPrice(
  listing: SupplierSkuListing | undefined,
  qty: number,
): { unitPriceEur: number; unitPriceUsd: number } {
  if (!listing) {
    return { unitPriceEur: 0, unitPriceUsd: 0 };
  }
  if (listing.priceBreaks && listing.priceBreaks.length > 0 && qty > 0) {
    const sortedBreaks = [...listing.priceBreaks].sort((a, b) => b.minQty - a.minQty);
    const matched = sortedBreaks.find((pb) => qty >= pb.minQty);
    if (matched) {
      return {
        unitPriceEur: matched.unitPriceEur,
        unitPriceUsd: matched.unitPriceUsd,
      };
    }
  }
  return {
    unitPriceEur: listing.estimatedUnitPriceEur,
    unitPriceUsd: listing.estimatedUnitPriceUsd,
  };
}

function computeKeycapBreakdown(
  keys: readonly PhysicalKey[],
  geomById: Map<
    string,
    { resolvedStabilizer: { size: number; orientation: 'horizontal' | 'vertical' } | null }
  >,
): KeycapWidthSummary[] {
  const buckets = new Map<string, KeycapWidthSummary>();

  for (const key of keys) {
    if (key.decal || key.role !== 'switch') continue;
    const geom = geomById.get(key.id);
    const stabilized = geom?.resolvedStabilizer !== null && geom?.resolvedStabilizer !== undefined;

    const isIsoEnter =
      key.h >= 2 &&
      key.w < 2 &&
      ((key.w2 > 0 && key.w2 !== key.w) || (key.h2 > 0 && key.h2 !== key.h));
    const isStepped = !isIsoEnter && key.h === 1 && key.w2 > 0 && key.w2 !== key.w;
    const isVertical2u = !isIsoEnter && key.h >= 2 && key.w < 2;

    let widthU = key.w;
    let label = `${key.w}u`;
    let notes: string | undefined;
    let bucketKey = `std:${key.w}:${stabilized ? 's' : 'n'}`;

    if (isIsoEnter) {
      widthU = Math.max(key.w, key.w2 || key.w);
      label = 'ISO Enter (1.5u×2u)';
      notes = 'L-shaped ISO Enter keycap';
      bucketKey = 'iso-enter';
    } else if (isStepped) {
      widthU = Math.max(key.w, key.w2);
      label = `${widthU}u (stepped)`;
      notes = `Stepped key (${key.w}u / ${key.w2}u)`;
      bucketKey = `stepped:${widthU}`;
    } else if (isVertical2u) {
      widthU = key.w;
      label = `${key.w}u×${key.h}u`;
      notes = 'Vertical multi-unit keycap';
      bucketKey = `vert:${key.w}x${key.h}`;
    } else if (key.w >= 6) {
      notes = 'Spacebar';
    }

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.quantity += 1;
    } else {
      buckets.set(bucketKey, {
        widthU,
        label,
        quantity: 1,
        stabilized,
        ...(notes ? { notes } : {}),
      });
    }
  }

  return [...buckets.values()].sort((a, b) => {
    if (a.widthU !== b.widthU) return a.widthU - b.widthU;
    return a.label.localeCompare(b.label);
  });
}

function resolveStabilizerPartKey(
  sizeU: number,
  project: KeyboardProject,
): { partKey: string; note?: string } {
  const isChoc = project.hardware.switchType.startsWith('choc');
  const bucket: '2u' | '625u' | '7u' = sizeU >= 7 ? '7u' : sizeU >= 6 ? '625u' : '2u';

  if (isChoc) {
    if (bucket === '2u') return { partKey: 'stab:choc-2u' };
    return {
      partKey: 'stab:choc-625u',
      ...(bucket === '7u'
        ? { note: 'Mapped 7u stabilizer to Choc 6.25u kit (verify 7u wire).' }
        : {}),
    };
  }

  switch (project.hardware.stabilizerType) {
    case 'cherry-pcb':
      if (bucket === '2u') return { partKey: 'stab:cherry-pcb-2u' };
      if (bucket === '625u') return { partKey: 'stab:cherry-pcb-625u' };
      return { partKey: 'stab:cherry-pcb-7u' };
    case 'cherry-plate':
      if (bucket === '2u') return { partKey: 'stab:cherry-plate-2u' };
      return {
        partKey: 'stab:cherry-plate-625u',
        ...(bucket === '7u' ? { note: '7u plate-mount requires 7u stabilizer wire.' } : {}),
      };
    case 'costar':
      if (bucket === '2u') return { partKey: 'stab:costar-2u' };
      return {
        partKey: 'stab:costar-625u',
        ...(bucket === '7u' ? { note: '7u Costar requires 7u stabilizer wire.' } : {}),
      };
  }
}

export function calculateBom(
  project: KeyboardProject,
  options: BomCalculationOptions = {},
): BomCalculationResult {
  const includeOptionalFab = options.includeOptionalFab ?? true;
  const spareMarginPercent = Math.max(
    0,
    options.spareMarginPercent ?? project.sourcingPreferences.spareMarginPercent,
  );
  const pcbQuantity = Math.max(
    1,
    Math.round(options.pcbQuantity ?? project.sourcingPreferences.pcbQuantity),
  );
  const currency: Currency = options.currency ?? project.sourcingPreferences.currency;
  const includeShippingEstimate =
    options.includeShippingEstimate ?? project.sourcingPreferences.includeShippingEstimate;
  const preferredSuppliers =
    options.preferredSuppliers ?? project.sourcingPreferences.preferredSuppliers;

  const pcbDesign = buildPcbDesign(project);
  const plateStack = generatePlateStack(project);
  const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
  const layoutGeometry = computeLayoutGeometry(project.layout, pitch);
  const geomById = new Map(layoutGeometry.keys.map((g) => [g.id, g]));

  const warnings: BomWarning[] = [];
  const rawMap = new Map<string, RawLineAcc>();

  const addItem = (
    partKey: string,
    qty: number,
    designators: readonly string[] = [],
    note?: string,
    categoryOverride?: BomCategory,
  ): void => {
    if (qty <= 0) return;
    const existing = rawMap.get(partKey);
    if (existing) {
      existing.requiredQty += qty;
      existing.designators.push(...designators);
      if (note) existing.notes.push(note);
      if (categoryOverride) existing.categoryOverride = categoryOverride;
    } else {
      rawMap.set(partKey, {
        partKey,
        requiredQty: qty,
        designators: [...designators],
        notes: note ? [note] : [],
        ...(categoryOverride ? { categoryOverride } : {}),
      });
    }
  };

  // Index on-board BOM components from PcbDesign for exact designator linkage.
  const bomPcbComps = pcbDesign.components.filter((c) => c.onBoard && c.inBom);
  const refsByLibId = new Map<string, string[]>();
  const refsByLibValue = new Map<string, string[]>();
  for (const comp of bomPcbComps) {
    const list1 = refsByLibId.get(comp.libId) ?? [];
    list1.push(comp.ref);
    refsByLibId.set(comp.libId, list1);

    const lvKey = `${comp.libId}||${comp.value}`;
    const list2 = refsByLibValue.get(lvKey) ?? [];
    list2.push(comp.ref);
    refsByLibValue.set(lvKey, list2);
  }

  const switchKeys = project.layout.keys.filter((k) => !k.decal && k.role === 'switch');
  const switchCount = switchKeys.length;
  const switchRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:SW_Push') ?? []);
  const diodeRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:D_Small') ?? []);
  const diodeCount = diodeRefs.length;

  if (switchCount === 0) {
    warnings.push({
      code: 'empty-layout',
      severity: 'warning',
      message:
        'Keyboard layout contains zero switches; switch, diode, and keycap quantities are 0.',
    });
  }

  // --- 1. Controller & Sockets ---
  const controllerSpec = getControllerSpec(project.hardware.controller);
  const u1Refs = dedupeAndSortRefs(bomPcbComps.filter((c) => c.block === 'mcu').map((c) => c.ref));
  addItem(
    `mcu:${project.hardware.controller}`,
    1,
    u1Refs.length > 0 ? u1Refs : ['U1'],
    `${controllerSpec.mcu} (${controllerSpec.defaultFirmware})`,
  );

  if (
    project.hardware.controller === 'xiao-nrf52840' ||
    project.hardware.controller === 'xiao-rp2040'
  ) {
    addItem(
      'mcu:millmax-sockets-12pin',
      2,
      u1Refs.length > 0 ? u1Refs : ['U1'],
      '2× 7-pin headers cut from 12-pin low-profile Mill-Max strips for Seeed XIAO (14-pin).',
    );
  } else {
    addItem(
      'mcu:millmax-sockets-12pin',
      2,
      u1Refs.length > 0 ? u1Refs : ['U1'],
      '2× 12-pin low-profile Mill-Max socket strips for 24-pin Pro Micro footprint.',
    );
  }

  // --- 2. Switches, Hotswap Sockets, Diodes, Stabilizers, Keycaps ---
  const isChoc = project.hardware.switchType.startsWith('choc');
  const isHotswap = project.hardware.switchType.endsWith('hotswap');

  if (switchCount > 0) {
    addItem(
      isChoc ? 'switch:choc-v1-lowprofile' : 'switch:mx-mechanical',
      switchCount,
      switchRefs,
      isChoc ? 'Kailh Choc v1 (PG1350) low-profile switches' : 'MX-compatible mechanical switches',
    );

    if (isHotswap) {
      addItem(
        isChoc ? 'socket:choc-v1-hotswap' : 'socket:mx-hotswap',
        switchCount,
        switchRefs,
        isChoc ? 'Kailh Choc v1 hotswap sockets (B.Cu)' : 'Kailh MX hotswap sockets (B.Cu)',
      );
    }
  }

  if (diodeCount > 0) {
    const diodePartKey =
      project.hardware.diodePackage === 'do-35' ? 'diode:1n4148-do35' : 'diode:1n4148w-sod123';
    const encPushCount = project.hardware.peripherals.encoders.filter((e) => e.pushSwitch).length;
    const note =
      encPushCount > 0
        ? `Includes ${switchCount} switch diodes + ${encPushCount} encoder push-switch diode(s).`
        : 'Matrix anti-ghosting switching diodes.';
    addItem(diodePartKey, diodeCount, diodeRefs, note);
  }

  // Stabilizers
  let stabilizerCount = 0;
  for (const key of switchKeys) {
    const geom = geomById.get(key.id);
    if (!geom?.resolvedStabilizer) continue;
    stabilizerCount += 1;
    const stab = resolveStabilizerPartKey(geom.resolvedStabilizer.size, project);
    addItem(stab.partKey, 1, [], stab.note);
  }

  // Keycaps
  const keycapBreakdown = computeKeycapBreakdown(project.layout.keys, geomById);
  if (switchCount > 0) {
    addItem(
      isChoc ? 'keycaps:choc-mbk-kit' : 'keycaps:mx-pbt-kit',
      1,
      [],
      `Covers ${switchCount} keys across ${keycapBreakdown.length} keycap width profile(s).`,
    );
  }

  // --- 3. Passives & Reset Switch from PCB Design ---
  const r4k7Refs = dedupeAndSortRefs(refsByLibValue.get('KeyForge:R_Small||4.7k') ?? []);
  if (r4k7Refs.length > 0) {
    addItem(
      'passive:r-4k7-0603',
      r4k7Refs.length,
      r4k7Refs,
      'I2C bus SDA/SCL 4.7 kΩ pull-up resistors.',
    );
  }
  const r2kRefs = dedupeAndSortRefs(refsByLibValue.get('KeyForge:R_Small||2k') ?? []);
  if (r2kRefs.length > 0) {
    addItem(
      'passive:r-2k-0603',
      r2kRefs.length,
      r2kRefs,
      'MCP73831 PROG charge current resistor (500 mA).',
    );
  }
  const r1kRefs = dedupeAndSortRefs(refsByLibValue.get('KeyForge:R_Small||1k') ?? []);
  if (r1kRefs.length > 0) {
    addItem(
      'passive:r-1k-0603',
      r1kRefs.length,
      r1kRefs,
      'Status LED / BMS current-sense 1 kΩ resistors.',
    );
  }
  const r100Refs = dedupeAndSortRefs(refsByLibValue.get('KeyForge:R_Small||100') ?? []);
  if (r100Refs.length > 0) {
    addItem('passive:r-100r-0603', r100Refs.length, r100Refs, 'DW01A BMS VCC filter resistor.');
  }

  const c100nfRefs = dedupeAndSortRefs(refsByLibValue.get('KeyForge:C_Small||0.1uF') ?? []);
  if (c100nfRefs.length > 0) {
    addItem('passive:c-100nf-0603', c100nfRefs.length, c100nfRefs, '0.1 µF decoupling capacitors.');
  }
  const c4u7Refs = dedupeAndSortRefs(refsByLibValue.get('KeyForge:C_Small||4.7uF') ?? []);
  if (c4u7Refs.length > 0) {
    addItem(
      'passive:c-4u7-0805',
      c4u7Refs.length,
      c4u7Refs,
      '4.7 µF charger input/output stabilization capacitors.',
    );
  }
  const ledChgRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:LED_Small') ?? []);
  if (ledChgRefs.length > 0) {
    addItem(
      'passive:led-charge-0603',
      ledChgRefs.length,
      ledChgRefs,
      'Battery charge status indicator LED.',
    );
  }

  const resetRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:SW_Reset') ?? []);
  if (project.hardware.peripherals.resetSwitch) {
    addItem(
      'switch:reset-tactile',
      Math.max(1, resetRefs.length),
      resetRefs.length > 0 ? resetRefs : ['SW_RST'],
      'Bootloader / MCU reset tactile switch.',
    );
  }

  // --- 4. Power / Battery / Charging ---
  const pwr = project.hardware.power;
  if (pwr.enabled) {
    const batSpec = getBatterySpec(pwr.batteryModel, pwr.batteryDimensionsMm);
    const batPartKey =
      pwr.batteryModel === 'custom' ? 'bat:custom-cell' : `bat:${pwr.batteryModel}`;
    addItem(
      batPartKey,
      1,
      [],
      `${batSpec.chemistry} ${batSpec.capacityMah} mAh (${batSpec.lengthMm}×${batSpec.widthMm}×${batSpec.heightMm} mm)`,
    );

    if (pwr.batteryModel === 'liion-18650-3500') {
      addItem('bat:18650-holder', 1, [], 'Single 18650 cell holder sled.');
    }

    const batConnRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:Conn_JST_2Pin') ?? []);
    if (pwr.batteryConnector === 'jst-ph-2') {
      addItem('conn:jst-ph-2pin', 1, batConnRefs.length > 0 ? batConnRefs : ['J_BAT']);
    } else if (pwr.batteryConnector === 'jst-sh-2') {
      addItem('conn:jst-sh-2pin', 1, batConnRefs.length > 0 ? batConnRefs : ['J_BAT']);
    }

    if (pwr.powerSwitch) {
      const swPwrRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:SW_SPDT') ?? []);
      addItem('switch:spdt-slide', 1, swPwrRefs.length > 0 ? swPwrRefs : ['SW_PWR']);
    }

    const chgRefs = dedupeAndSortRefs(
      bomPcbComps.filter((c) => c.ref === 'U_CHG').map((c) => c.ref),
    );
    switch (pwr.chargerCircuit) {
      case 'controller-integrated':
        if (!controllerSpec.hasIntegratedCharger) {
          warnings.push({
            code: 'charger-not-integrated',
            severity: 'warning',
            message: `${controllerSpec.shortName} has no integrated LiPo charger; select MCP73831, TP4056, or BQ24074.`,
            partKey: `mcu:${project.hardware.controller}`,
          });
        }
        break;
      case 'mcp73831-onboard':
        addItem('ic:mcp73831', 1, chgRefs.length > 0 ? chgRefs : ['U_CHG']);
        break;
      case 'tp4056-module':
        addItem('module:tp4056-usbc', 1, chgRefs.length > 0 ? chgRefs : ['U_CHG']);
        break;
      case 'bq24074-onboard':
        addItem('ic:bq24074', 1, chgRefs.length > 0 ? chgRefs : ['U_CHG']);
        break;
      case 'ups-5v-3a-sbc':
        addItem('module:ups-5v-3a-sbc', 1, chgRefs.length > 0 ? chgRefs : ['U_CHG']);
        break;
    }

    if (pwr.bmsProtection) {
      const dwRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:IC_DW01A') ?? []);
      const fsRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:IC_FS8205A') ?? []);
      addItem('ic:dw01a', 1, dwRefs.length > 0 ? dwRefs : ['U_BMS']);
      addItem('ic:fs8205a', 1, fsRefs.length > 0 ? fsRefs : ['Q_BMS']);
    }

    if (pwr.fuelGauge) {
      const fgRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:IC_MAX17048') ?? []);
      addItem('ic:max17048', 1, fgRefs.length > 0 ? fgRefs : ['U_FG']);
    }
  }

  // --- 5. Peripherals ---
  const { peripherals } = project.hardware;

  if (peripherals.encoders.length > 0) {
    const encRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:RotaryEncoder_EC11') ?? []);
    addItem(
      'periph:ec11-encoder',
      peripherals.encoders.length,
      encRefs,
      'Incremental EC11 rotary encoder(s) with push switch.',
    );
    addItem(
      'periph:ec11-knob-alu',
      peripherals.encoders.length,
      [],
      'Anodized aluminum rotary knob(s) matched to EC11 shaft.',
    );
  }

  if (peripherals.display) {
    const dispRefs = dedupeAndSortRefs(
      bomPcbComps.filter((c) => c.ref === 'J_DISP').map((c) => c.ref),
    );
    const refs = dispRefs.length > 0 ? dispRefs : ['J_DISP'];
    switch (peripherals.display.model) {
      case 'ssd1306-091':
        addItem(
          'periph:oled-ssd1306-091',
          1,
          refs,
          `Display bus: ${peripherals.display.bus.toUpperCase()}`,
        );
        break;
      case 'ssd1306-096':
        addItem(
          'periph:oled-ssd1306-096',
          1,
          refs,
          `Display bus: ${peripherals.display.bus.toUpperCase()}`,
        );
        break;
      case 'nice-view':
        addItem('periph:nice-view', 1, refs, 'Low-power SPI Sharp memory LCD');
        break;
    }
  }

  if (peripherals.trackpad) {
    const tpRefs = dedupeAndSortRefs(bomPcbComps.filter((c) => c.ref === 'J_TP').map((c) => c.ref));
    const refs = tpRefs.length > 0 ? tpRefs : ['J_TP'];
    const model = peripherals.trackpad.model;
    const isAzoteq = model === 'azoteq-tps43' || model === 'azoteq-tps65';
    addItem(`periph:${model}`, 1, [], `Trackpad bus: ${peripherals.trackpad.bus.toUpperCase()}`);
    if (isAzoteq) {
      addItem(
        'conn:ffc-6pin-05mm',
        1,
        refs,
        'Onboard 6-pin 0.5 mm FFC receptacle for Azoteq trackpad.',
      );
      addItem('cable:ffc-6pin-100mm', 1, [], '100 mm 6-pin 0.5 mm FFC ribbon cable.');
    } else {
      addItem(
        'conn:ffc-12pin-05mm',
        1,
        refs,
        'Onboard 12-pin 0.5 mm FFC receptacle for Cirque trackpad.',
      );
      addItem('cable:ffc-12pin-100mm', 1, [], '100 mm 12-pin 0.5 mm FFC ribbon cable.');
    }
  }

  if (peripherals.trackball) {
    const tbRefs = dedupeAndSortRefs(bomPcbComps.filter((c) => c.ref === 'J_TB').map((c) => c.ref));
    const refs = tbRefs.length > 0 ? tbRefs : ['J_TB'];
    const tb = peripherals.trackball;
    if (tb.model === 'pimoroni-i2c') {
      addItem('periph:pimoroni-trackball-i2c', 1, refs, 'I2C breakout trackball module.');
    } else {
      const sensorPart =
        tb.model === 'pmw3389-34' ? 'periph:pmw3389-module' : 'periph:pmw3360-module';
      addItem(sensorPart, 1, refs, `SPI optical trackball sensor (${tb.model}).`);
      addItem('periph:pmw-lens-lm19', 1, [], 'Collimating optical sensor lens.');

      const spherePart =
        tb.model === 'pmw3360-25'
          ? 'periph:trackball-sphere-25mm'
          : tb.model === 'pmw3360-38'
            ? 'periph:trackball-sphere-38mm'
            : 'periph:trackball-sphere-34mm';
      addItem(spherePart, 1);

      if (tb.bearingType === 'ceramic-2.5mm') {
        addItem(
          'periph:bearing-ceramic-25mm',
          3,
          [],
          '3× static Ø2.5 mm Si3N4 ceramic bearing balls.',
        );
      } else if (tb.bearingType === 'btu') {
        addItem('periph:bearing-btu-veichu', 3, [], '3× Veichu Ball Transfer Units (BTUs).');
      }
    }
  }

  if (peripherals.rgbPerKey && switchCount > 0) {
    const skRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:LED_SK6812_MINI_E') ?? []);
    addItem(
      'led:sk6812-mini-e',
      switchCount,
      skRefs,
      'Reverse-mount per-key addressable RGB LEDs.',
    );
  }

  if (peripherals.rgbUnderglow > 0) {
    const wsRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:LED_WS2812B') ?? []);
    addItem(
      'led:ws2812b-underglow',
      peripherals.rgbUnderglow,
      wsRefs,
      '5050 addressable underglow RGB LEDs.',
    );
  }

  // --- 6. SBC / Cyberdeck ---
  const sbc = project.hardware.sbc;
  if (sbc.enabled) {
    const sbcSpec = getSbcSpec(sbc.model, sbc.customDimensions);
    addItem(`sbc:${sbc.model}`, 1, [], `${sbcSpec.formFactor} (${sbcSpec.recommendedSupply})`);
    addItem('sbc:microsd-64gb-a2', 1, [], 'Bootable A2 UHS-I OS storage for SBC.');

    if (sbc.keyboardLink === 'internal-usb-jst') {
      const usbRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:Conn_JST_SH_4Pin_USB') ?? []);
      addItem('conn:jst-sh-4pin', 1, usbRefs.length > 0 ? usbRefs : ['J_SBC_USB']);
      addItem('sbc:cable-jst-sh-usb', 1, [], 'Internal USB link between keyboard PCB and SBC.');
    } else if (sbc.keyboardLink === 'uart') {
      const uartRefs = dedupeAndSortRefs(refsByLibId.get('KeyForge:Header_UART_4Pin') ?? []);
      addItem('sbc:cable-uart-4pin', 1, uartRefs.length > 0 ? uartRefs : ['J_SBC_UART']);
    }

    switch (sbc.cooling) {
      case 'passive-heatsink':
        addItem('sbc:heatsink-passive-alu', 1);
        if (sbcSpec.activeCoolingRecommended) {
          warnings.push({
            code: 'sbc-active-cooling-recommended',
            severity: 'warning',
            message: `${sbcSpec.shortName} recommends active cooling (30 mm or 40 mm fan) instead of passive heatsink alone.`,
            partKey: `sbc:${sbc.model}`,
          });
        }
        break;
      case 'fan-30mm':
        addItem('sbc:fan-30mm-5v', 1);
        break;
      case 'fan-40mm':
        addItem('sbc:fan-40mm-5v', 1);
        break;
    }

    const upsIsPrimaryOnly =
      pwr.enabled && pwr.chargerCircuit === 'ups-5v-3a-sbc' && !sbc.externalUsbPassThrough;
    if (!upsIsPrimaryOnly) {
      const needs27W = sbc.model === 'rpi-5' || sbc.model === 'rpi-cm5-nano';
      addItem(
        needs27W ? 'sbc:psu-usbc-pd-27w' : 'sbc:psu-usbc-pd-15w',
        1,
        [],
        pwr.enabled && pwr.chargerCircuit === 'ups-5v-3a-sbc'
          ? 'External USB-C PD PSU for UPS charging & wired pass-through.'
          : `Primary ${sbcSpec.recommendedSupply} USB-C power adapter.`,
      );
    }
  }

  // --- 7. Fabrication Services (PCB, Plate, Foams, Case) ---
  if (includeOptionalFab) {
    if (pcbQuantity < 5) {
      warnings.push({
        code: 'pcb-low-batch-qty',
        severity: 'info',
        message: `PCB quantity is ${pcbQuantity}; most prototype fabs (JLCPCB) have a minimum batch of 5 boards.`,
        partKey: project.pcb.layers === 4 ? 'fab:pcb-4layer' : 'fab:pcb-2layer',
      });
    }

    const pcbPartKey = project.pcb.layers === 4 ? 'fab:pcb-4layer' : 'fab:pcb-2layer';
    addItem(
      pcbPartKey,
      pcbQuantity,
      [],
      `${pcbDesign.stats.boardWidthMm.toFixed(1)} × ${pcbDesign.stats.boardHeightMm.toFixed(1)} mm, ${project.pcb.layers}-layer FR-4 ${project.pcb.thicknessMm} mm, ${project.pcb.copperWeightOz} oz, ${project.pcb.surfaceFinish.toUpperCase()}, ${project.pcb.solderMaskColor} mask`,
    );

    const switchPlateLayer = plateStack.layers.find((l) => l.id === 'switch-plate');
    if (project.plate.enabled) {
      const plateDimsNote = switchPlateLayer
        ? `${switchPlateLayer.widthMm.toFixed(1)} × ${switchPlateLayer.heightMm.toFixed(1)} × ${switchPlateLayer.thicknessMm} mm (${switchPlateLayer.materialHint})`
        : `${project.plate.material.toUpperCase()} (${project.plate.thicknessMm} mm)`;
      addItem('fab:plate-custom', 1, [], plateDimsNote);
    }

    const plateFoamLayer = plateStack.layers.find((l) => l.id === 'plate-foam');
    if (plateFoamLayer?.recommended) {
      addItem(
        'fab:plate-foam-poron',
        plateFoamLayer.quantity,
        [],
        `${plateFoamLayer.widthMm.toFixed(1)} × ${plateFoamLayer.heightMm.toFixed(1)} × ${plateFoamLayer.thicknessMm} mm`,
      );
    }

    const caseFoamLayer = plateStack.layers.find((l) => l.id === 'case-foam');
    if (caseFoamLayer?.recommended) {
      addItem(
        'fab:case-foam-poron',
        caseFoamLayer.quantity,
        [],
        `${caseFoamLayer.widthMm.toFixed(1)} × ${caseFoamLayer.heightMm.toFixed(1)} × ${caseFoamLayer.thicknessMm} mm`,
      );
    }

    if (project.case.enabled) {
      const isCncAlu = project.case.material === 'cnc-aluminum';
      addItem(
        isCncAlu ? 'fab:case-cnc-aluminum' : 'fab:case-3dprint',
        1,
        [],
        `${project.case.material.toUpperCase()}, ${project.case.mountStyle} mount, ${project.case.profile}${project.case.includeWristRest ? ' + wrist rest' : ''}`,
      );
    }
  }

  // --- 8. Mechanical Fasteners & Hardware ---
  const switchPlateLayer = plateStack.layers.find((l) => l.id === 'switch-plate');
  const plateHoleCount = switchPlateLayer
    ? switchPlateLayer.cutouts.filter((c) => c.kind === 'mounting-hole').length
    : pcbDesign.mountingHoles.length;
  const caseMountCount = Math.max(4, plateHoleCount);

  const isSandwich =
    project.case.mountStyle === 'sandwich' || project.plate.mountStyle === 'sandwich';
  const isPrintedCase = project.case.enabled && PRINTED_CASE_MATERIALS.has(project.case.material);
  const insertSize = project.case.heatSetInsertSize;

  if (project.case.enabled || project.plate.enabled) {
    // Structural sandwich stack height (top-bezel + switch-plate + middle-spacer + bottom-plate)
    const structuralStackHeightMm = plateStack.layers
      .filter(
        (l) =>
          l.recommended &&
          (l.id === 'top-bezel' ||
            l.id === 'switch-plate' ||
            l.id === 'middle-spacer' ||
            l.id === 'bottom-plate'),
      )
      .reduce((sum, l) => sum + l.thicknessMm * l.quantity, 0);

    if (isSandwich) {
      const longScrewKey =
        insertSize === 'm3'
          ? 'hw:screw-m3-14mm'
          : insertSize === 'm2.5'
            ? 'hw:screw-m25-10mm'
            : structuralStackHeightMm > 10.5
              ? 'hw:screw-m2-16mm'
              : 'hw:screw-m2-10mm';
      addItem(
        longScrewKey,
        caseMountCount,
        [],
        `Sandwich stack through-screws (${structuralStackHeightMm.toFixed(1)} mm structural height).`,
      );

      const middleSpacerLayer = plateStack.layers.find((l) => l.id === 'middle-spacer');
      const spacerHeightMm = middleSpacerLayer
        ? middleSpacerLayer.thicknessMm * middleSpacerLayer.quantity
        : 6;
      const standoffKey =
        insertSize === 'm3'
          ? 'hw:standoff-m3-12mm'
          : spacerHeightMm >= 9
            ? 'hw:standoff-m2-12mm'
            : 'hw:standoff-m2-6mm';
      addItem(
        standoffKey,
        caseMountCount,
        [],
        `Sandwich spacer standoffs (${caseMountCount}× perimeter mounts).`,
      );
    } else {
      const shortScrewKey =
        insertSize === 'm3'
          ? 'hw:screw-m3-8mm'
          : insertSize === 'm2.5'
            ? 'hw:screw-m25-6mm'
            : 'hw:screw-m2-6mm';
      addItem(
        shortScrewKey,
        caseMountCount,
        [],
        `${project.case.mountStyle} enclosure / plate mounting screws.`,
      );

      if (isPrintedCase) {
        const insertKey =
          insertSize === 'm3'
            ? 'hw:insert-m3-brass'
            : insertSize === 'm2.5'
              ? 'hw:insert-m25-brass'
              : 'hw:insert-m2-brass';
        addItem(
          insertKey,
          caseMountCount,
          [],
          `Brass heat-set inserts for ${project.case.material.toUpperCase()} enclosure.`,
        );
      }
    }
  }

  // Poron gasket strips
  const isGasket = project.case.mountStyle === 'gasket' || project.plate.mountStyle === 'gasket';
  if (isGasket) {
    const stripCount = project.plate.gasketTabCount > 0 ? project.plate.gasketTabCount : 8;
    addItem(
      'hw:poron-gasket-strips',
      stripCount,
      [],
      `Poron gasket dampening strips for ${stripCount} plate gasket tabs.`,
    );
  }

  // SBC hardware
  if (sbc.enabled) {
    addItem('hw:screw-m25-6mm', 4, [], '4× M2.5 SBC PCB mounting screws.');
    addItem('hw:insert-m25-brass', 4, [], '4× M2.5 brass heat-set inserts for SBC mounts.');

    if (sbc.cooling === 'fan-30mm' || sbc.cooling === 'fan-40mm') {
      addItem('hw:screw-m3-14mm', 4, [], `4× M3 screws for ${sbc.cooling} active cooling fan.`);
    }

    if (sbc.placement === 'rear-bay' || project.case.mountStyle === 'cyberdeck-clamshell') {
      addItem('hw:screw-m25-6mm', 4, [], '4× M2.5 screws for sbc-access-cover.');
    }
  }

  // Trackball hardware
  if (peripherals.trackball) {
    if (peripherals.trackball.model === 'pimoroni-i2c') {
      addItem('hw:screw-m25-6mm', 4, [], '4× M2.5 mounting screws for Pimoroni I2C trackball.');
    } else {
      addItem('hw:screw-m25-6mm', 4, [], '4× M2.5 flange screws for trackball housing cup.');
      addItem('hw:screw-m2-6mm', 2, [], '2× M2 screws for PMW optical sensor PCB.');
    }
  }

  // Silicone rubber feet
  if (project.case.enabled || project.plate.bottomPlateEnabled) {
    const feetCount = switchCount >= 55 || sbc.enabled ? 6 : 4;
    addItem('hw:silicone-feet-8mm', feetCount, [], 'Anti-slip bottom case silicone bumpon feet.');
  }

  // --- 9. Resolve Catalog Parts, Spare Margin, Price Breaks & BomOverrides ---
  const overrideByPartKey = new Map<string, BomOverride>();
  for (const ov of project.bomOverrides) {
    overrideByPartKey.set(ov.partKey, ov);
  }
  const consumedOverrideKeys = new Set<string>();

  const activeItems: BomLineItem[] = [];
  const excludedItems: BomLineItem[] = [];

  for (const raw of rawMap.values()) {
    const part = getCatalogPart(raw.partKey);
    if (!part) {
      warnings.push({
        code: 'missing-catalog-part',
        severity: 'error',
        message: `Part key "${raw.partKey}" was not found in the BOM catalog.`,
        partKey: raw.partKey,
      });
      continue;
    }

    const override = overrideByPartKey.get(raw.partKey);
    if (override) {
      consumedOverrideKeys.add(raw.partKey);
    }

    let requiredQty = raw.requiredQty;
    let spareQty =
      part.applySpareMargin && spareMarginPercent > 0 && requiredQty > 0
        ? Math.max(1, Math.ceil((requiredQty * spareMarginPercent) / 100))
        : 0;
    let orderQty = requiredQty + spareQty;

    if (override?.quantity !== undefined) {
      requiredQty = override.quantity;
      spareQty = 0;
      orderQty = override.quantity;
    }

    // Supplier selection: override supplier (if matches listing) -> preferredSuppliers -> lowest cost
    let selectedListing = selectPreferredListing(part, preferredSuppliers);
    if (override?.supplier) {
      const resolvedOvSupplier = resolveSupplierByQuery(override.supplier);
      if (resolvedOvSupplier) {
        const matchedListing = part.listings.find((l) => l.supplier === resolvedOvSupplier.id);
        if (matchedListing) {
          selectedListing = matchedListing;
        }
      }
    }

    const resolvedSupplierId: SupplierId | undefined = override?.supplier
      ? (resolveSupplierByQuery(override.supplier)?.id ?? undefined)
      : selectedListing?.supplier;
    const supplierMeta = resolvedSupplierId ? getSupplierMeta(resolvedSupplierId) : undefined;
    const selectedSupplier = override?.supplier ?? supplierMeta?.name ?? 'Unspecified';

    const sku = override?.sku ?? selectedListing?.sku ?? part.mpn ?? part.partKey;
    const productUrl = override?.url ?? selectedListing?.productUrl ?? '';
    const packSize = selectedListing?.packSize ?? 1;
    const packsToOrder = orderQty === 0 ? 0 : Math.ceil(orderQty / Math.max(1, packSize));

    let { unitPriceEur, unitPriceUsd } = resolveListingUnitPrice(selectedListing, orderQty);
    if (override?.unitPrice !== undefined) {
      const ovCurrency = override.currency ?? currency;
      if (ovCurrency === 'EUR') {
        unitPriceEur = roundUnitPrice(override.unitPrice);
        unitPriceUsd = roundUnitPrice(override.unitPrice * EUR_TO_USD);
      } else {
        unitPriceUsd = roundUnitPrice(override.unitPrice);
        unitPriceEur = roundUnitPrice(override.unitPrice / EUR_TO_USD);
      }
    }

    const lineTotalEur = roundMoney(unitPriceEur * orderQty);
    const lineTotalUsd = roundMoney(unitPriceUsd * orderQty);
    const unitPrice = currency === 'EUR' ? unitPriceEur : unitPriceUsd;
    const lineTotal = currency === 'EUR' ? lineTotalEur : lineTotalUsd;

    const baseNotes = raw.notes.join(' ');
    const notes = override?.notes && override.notes.trim().length > 0 ? override.notes : baseNotes;
    const excluded = override?.excluded ?? false;

    const lineItem: BomLineItem = {
      partKey: part.partKey,
      category: override?.category ?? raw.categoryOverride ?? part.category,
      name: override?.label ?? part.name,
      description: part.description,
      ...(part.manufacturer ? { manufacturer: part.manufacturer } : {}),
      ...(part.mpn ? { mpn: part.mpn } : {}),
      ...(part.lcsc ? { lcsc: part.lcsc } : {}),
      ...(part.footprint ? { footprint: part.footprint } : {}),
      unit: part.unit,
      designators: dedupeAndSortRefs(raw.designators),
      requiredQty,
      spareQty,
      orderQty,
      packSize,
      packsToOrder,
      selectedSupplier,
      ...(resolvedSupplierId ? { selectedSupplierId: resolvedSupplierId } : {}),
      sku,
      productUrl,
      unitPriceEur,
      unitPriceUsd,
      lineTotalEur,
      lineTotalUsd,
      currency,
      unitPrice,
      lineTotal,
      smtAssemblyEligible: part.smtAssemblyEligible,
      excluded,
      overridden: override !== undefined,
      custom: false,
      ...(override ? { overrideId: override.id } : {}),
      notes,
      availableListings: part.listings,
    };

    if (excluded) {
      excludedItems.push(lineItem);
    } else {
      activeItems.push(lineItem);
    }
  }

  // Append custom BomOverrides whose partKey was not generated automatically.
  for (const override of project.bomOverrides) {
    if (consumedOverrideKeys.has(override.partKey)) continue;
    const catalogPart = getCatalogPart(override.partKey);
    const qty = override.quantity ?? 1;
    const ovListing = catalogPart
      ? selectPreferredListing(catalogPart, preferredSuppliers)
      : undefined;

    const resolvedSupplierId: SupplierId | undefined = override.supplier
      ? resolveSupplierByQuery(override.supplier)?.id
      : ovListing?.supplier;
    const supplierMeta = resolvedSupplierId ? getSupplierMeta(resolvedSupplierId) : undefined;
    const selectedSupplier = override.supplier ?? supplierMeta?.name ?? 'Custom';

    let { unitPriceEur, unitPriceUsd } = resolveListingUnitPrice(ovListing, qty);
    if (override.unitPrice !== undefined) {
      const ovCurrency = override.currency ?? currency;
      if (ovCurrency === 'EUR') {
        unitPriceEur = roundUnitPrice(override.unitPrice);
        unitPriceUsd = roundUnitPrice(override.unitPrice * EUR_TO_USD);
      } else {
        unitPriceUsd = roundUnitPrice(override.unitPrice);
        unitPriceEur = roundUnitPrice(override.unitPrice / EUR_TO_USD);
      }
    }

    const lineTotalEur = roundMoney(unitPriceEur * qty);
    const lineTotalUsd = roundMoney(unitPriceUsd * qty);
    const unitPrice = currency === 'EUR' ? unitPriceEur : unitPriceUsd;
    const lineTotal = currency === 'EUR' ? lineTotalEur : lineTotalUsd;

    const customItem: BomLineItem = {
      partKey: override.partKey,
      category: override.category ?? catalogPart?.category ?? 'other',
      name: override.label ?? catalogPart?.name ?? override.partKey,
      description: catalogPart?.description ?? 'Custom user-added BOM line item.',
      ...(catalogPart?.manufacturer ? { manufacturer: catalogPart.manufacturer } : {}),
      ...(catalogPart?.mpn ? { mpn: catalogPart.mpn } : {}),
      ...(catalogPart?.lcsc ? { lcsc: catalogPart.lcsc } : {}),
      ...(catalogPart?.footprint ? { footprint: catalogPart.footprint } : {}),
      unit: catalogPart?.unit ?? 'pcs',
      designators: [],
      requiredQty: qty,
      spareQty: 0,
      orderQty: qty,
      packSize: ovListing?.packSize ?? 1,
      packsToOrder: qty,
      selectedSupplier,
      ...(resolvedSupplierId ? { selectedSupplierId: resolvedSupplierId } : {}),
      sku: override.sku ?? ovListing?.sku ?? catalogPart?.mpn ?? override.partKey,
      productUrl: override.url ?? ovListing?.productUrl ?? '',
      unitPriceEur,
      unitPriceUsd,
      lineTotalEur,
      lineTotalUsd,
      currency,
      unitPrice,
      lineTotal,
      smtAssemblyEligible: catalogPart?.smtAssemblyEligible ?? false,
      excluded: override.excluded,
      overridden: true,
      custom: true,
      overrideId: override.id,
      notes: override.notes,
      availableListings: catalogPart?.listings ?? [],
    };

    if (override.excluded) {
      excludedItems.push(customItem);
    } else {
      activeItems.push(customItem);
    }
  }

  // Sort active & excluded items deterministically by category order.
  const sortByCategory = (a: BomLineItem, b: BomLineItem): number => {
    const ra = CATEGORY_RANK.get(a.category) ?? 99;
    const rb = CATEGORY_RANK.get(b.category) ?? 99;
    if (ra !== rb) return ra - rb;
    return a.partKey.localeCompare(b.partKey);
  };
  activeItems.sort(sortByCategory);
  excludedItems.sort(sortByCategory);

  // --- 10. Category & Supplier Summaries + Totals ---
  const categoryMap = new Map<BomCategory, BomCategorySummary>();
  for (const item of activeItems) {
    const existing = categoryMap.get(item.category);
    if (existing) {
      existing.itemCount += 1;
      existing.totalUnits += item.orderQty;
      existing.subtotalEur = roundMoney(existing.subtotalEur + item.lineTotalEur);
      existing.subtotalUsd = roundMoney(existing.subtotalUsd + item.lineTotalUsd);
      existing.subtotal = currency === 'EUR' ? existing.subtotalEur : existing.subtotalUsd;
    } else {
      categoryMap.set(item.category, {
        category: item.category,
        itemCount: 1,
        totalUnits: item.orderQty,
        subtotalEur: item.lineTotalEur,
        subtotalUsd: item.lineTotalUsd,
        subtotal: currency === 'EUR' ? item.lineTotalEur : item.lineTotalUsd,
      });
    }
  }
  const categorySummaries = [...categoryMap.values()].sort(
    (a, b) => (CATEGORY_RANK.get(a.category) ?? 99) - (CATEGORY_RANK.get(b.category) ?? 99),
  );

  const supplierMap = new Map<string, BomSupplierSummary>();
  for (const item of activeItems) {
    if (item.orderQty <= 0) continue;
    const key = item.selectedSupplierId ?? `custom:${item.selectedSupplier}`;
    const meta = item.selectedSupplierId ? getSupplierMeta(item.selectedSupplierId) : undefined;
    const existing = supplierMap.get(key);
    if (existing) {
      existing.itemCount += 1;
      existing.totalUnits += item.orderQty;
      existing.subtotalEur = roundMoney(existing.subtotalEur + item.lineTotalEur);
      existing.subtotalUsd = roundMoney(existing.subtotalUsd + item.lineTotalUsd);
    } else {
      supplierMap.set(key, {
        ...(item.selectedSupplierId ? { supplierId: item.selectedSupplierId } : {}),
        supplierName: meta?.name ?? item.selectedSupplier,
        itemCount: 1,
        totalUnits: item.orderQty,
        subtotalEur: item.lineTotalEur,
        subtotalUsd: item.lineTotalUsd,
        estimatedShippingEur: 0,
        estimatedShippingUsd: 0,
        freeShippingApplied: false,
        supportsShopifyCart: meta?.supportsShopifyCart ?? false,
        ...(meta?.shopifyDomain ? { shopifyDomain: meta.shopifyDomain } : {}),
      });
    }
  }

  let estimatedShippingEur = 0;
  for (const summary of supplierMap.values()) {
    if (!includeShippingEstimate || !summary.supplierId || summary.subtotalEur <= 0) {
      summary.estimatedShippingEur = 0;
      summary.estimatedShippingUsd = 0;
      summary.freeShippingApplied = false;
      continue;
    }
    const meta = getSupplierMeta(summary.supplierId);
    const free =
      meta.freeShippingThresholdEur !== undefined &&
      summary.subtotalEur >= meta.freeShippingThresholdEur;
    summary.freeShippingApplied = free;
    summary.estimatedShippingEur = free ? 0 : meta.estimatedShippingEur;
    summary.estimatedShippingUsd = roundMoney(summary.estimatedShippingEur * EUR_TO_USD);
    estimatedShippingEur = roundMoney(estimatedShippingEur + summary.estimatedShippingEur);
  }

  const supplierSummaries = [...supplierMap.values()].sort((a, b) =>
    a.supplierName.localeCompare(b.supplierName),
  );

  const partsSubtotalEur = roundMoney(
    activeItems.reduce((sum, item) => sum + item.lineTotalEur, 0),
  );
  const partsSubtotalUsd = roundMoney(
    activeItems.reduce((sum, item) => sum + item.lineTotalUsd, 0),
  );
  const estimatedShippingUsd = roundMoney(estimatedShippingEur * EUR_TO_USD);
  const grandTotalEur = roundMoney(partsSubtotalEur + estimatedShippingEur);
  const grandTotalUsd = roundMoney(partsSubtotalUsd + estimatedShippingUsd);

  const partsSubtotal = currency === 'EUR' ? partsSubtotalEur : partsSubtotalUsd;
  const estimatedShipping = currency === 'EUR' ? estimatedShippingEur : estimatedShippingUsd;
  const grandTotal = currency === 'EUR' ? grandTotalEur : grandTotalUsd;

  return {
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
    currency,
    spareMarginPercent,
    pcbQuantity,
    includeOptionalFab,
    includeShippingEstimate,
    items: activeItems,
    excludedItems,
    categorySummaries,
    supplierSummaries,
    keycapBreakdown,
    warnings,
    stats: {
      totalLineItems: activeItems.length + excludedItems.length,
      activeLineItems: activeItems.length,
      excludedLineItems: excludedItems.length,
      totalRequiredUnits: activeItems.reduce((sum, item) => sum + item.requiredQty, 0),
      totalOrderUnits: activeItems.reduce((sum, item) => sum + item.orderQty, 0),
      switchCount,
      diodeCount,
      stabilizerCount,
      smtEligibleLineItems: activeItems.filter((item) => item.smtAssemblyEligible).length,
      uniqueSuppliers: supplierSummaries.length,
    },
    totals: {
      partsSubtotalEur,
      partsSubtotalUsd,
      estimatedShippingEur,
      estimatedShippingUsd,
      grandTotalEur,
      grandTotalUsd,
      partsSubtotal,
      estimatedShipping,
      grandTotal,
    },
  };
}
