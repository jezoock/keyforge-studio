import { describe, expect, it } from 'vitest';
import {
  BATTERY_SPECS,
  CHARGER_SPECS,
  CONTROLLERS,
  getBatterySpec,
  getChargerSpec,
  getControllerSpec,
  getSbcSpec,
  SBC_SPECS,
  solveHardwarePlan,
} from '../hardware/index.js';
import { getPresetById, PRESETS } from '../presets/index.js';
import { HardwareConfigSchema } from '../schema/hardware.js';

function clonePreset(id: string) {
  const preset = getPresetById(id);
  if (!preset) {
    throw new Error(`Preset not found: ${id}`);
  }
  return structuredClone(preset);
}

describe('Hardware specifications catalog', () => {
  it('defines exact specs and edge pinouts for all 4 V1 controllers', () => {
    expect(CONTROLLERS).toHaveLength(4);

    const proMicro = getControllerSpec('promicro-rp2040');
    expect(proMicro.pinCount).toBe(24);
    expect(proMicro.widthMm).toBe(18);
    expect(proMicro.lengthMm).toBe(33);
    expect(proMicro.usableGpioCount).toBe(18);
    expect(proMicro.usableGpioPins).toHaveLength(18);
    expect(proMicro.supportsBle).toBe(false);
    expect(proMicro.hasIntegratedCharger).toBe(false);
    expect(proMicro.defaultI2c).toEqual({ sda: 'GP2', scl: 'GP3' });
    expect(proMicro.defaultSpi).toEqual({ mosi: 'GP23', miso: 'GP20', sck: 'GP22' });
    expect(proMicro.defaultUart).toEqual({ tx: 'GP0', rx: 'GP1' });
    expect(proMicro.pins).toHaveLength(24);

    const niceNano = getControllerSpec('nicenano-v2');
    expect(niceNano.pinCount).toBe(24);
    expect(niceNano.usableGpioCount).toBe(18);
    expect(niceNano.usableGpioPins).toHaveLength(18);
    expect(niceNano.supportsBle).toBe(true);
    expect(niceNano.hasIntegratedCharger).toBe(true);
    expect(niceNano.defaultI2c).toEqual({ sda: 'P0.17', scl: 'P0.20' });
    expect(niceNano.defaultSpi).toEqual({ mosi: 'P0.10', miso: 'P1.11', sck: 'P1.13' });
    expect(niceNano.defaultUart).toEqual({ tx: 'P0.06', rx: 'P0.08' });
    expect(niceNano.pins).toHaveLength(24);

    const xiaoBle = getControllerSpec('xiao-nrf52840');
    expect(xiaoBle.pinCount).toBe(14);
    expect(xiaoBle.widthMm).toBe(21);
    expect(xiaoBle.lengthMm).toBe(17.5);
    expect(xiaoBle.usableGpioCount).toBe(11);
    expect(xiaoBle.supportsBle).toBe(true);
    expect(xiaoBle.hasIntegratedCharger).toBe(true);
    expect(xiaoBle.defaultI2c).toEqual({ sda: 'D4', scl: 'D5' });
    expect(xiaoBle.defaultSpi).toEqual({ sck: 'D8', miso: 'D9', mosi: 'D10' });
    expect(xiaoBle.defaultUart).toEqual({ tx: 'D6', rx: 'D7' });
    expect(xiaoBle.pins).toHaveLength(14);

    const xiaoRp = getControllerSpec('xiao-rp2040');
    expect(xiaoRp.pinCount).toBe(14);
    expect(xiaoRp.usableGpioCount).toBe(11);
    expect(xiaoRp.supportsBle).toBe(false);
    expect(xiaoRp.hasIntegratedCharger).toBe(false);
    expect(xiaoRp.pins).toHaveLength(14);

    expect(() => getControllerSpec('nonexistent' as 'xiao-rp2040')).toThrow();
  });

  it('defines all 6 battery models (including custom override) and all 5 charger specs', () => {
    expect(BATTERY_SPECS).toHaveLength(6);
    expect(getBatterySpec('lipo-402030-250')).toMatchObject({
      capacityMah: 250,
      lengthMm: 30,
      widthMm: 20,
      heightMm: 4,
      nominalVoltageV: 3.7,
    });
    expect(getBatterySpec('liion-18650-3500').capacityMah).toBe(3500);

    const custom = getBatterySpec('custom', {
      length: 55,
      width: 32,
      height: 8,
      capacityMah: 1500,
    });
    expect(custom.lengthMm).toBe(55);
    expect(custom.widthMm).toBe(32);
    expect(custom.heightMm).toBe(8);
    expect(custom.capacityMah).toBe(1500);

    expect(CHARGER_SPECS).toHaveLength(5);
    expect(getChargerSpec('controller-integrated').requiresControllerSupport).toBe(true);
    expect(getChargerSpec('mcp73831-onboard').chargeCurrentMa).toBe(500);
    expect(getChargerSpec('ups-5v-3a-sbc')).toMatchObject({
      provides5vBoost: true,
      maxOutputMa: 3000,
    });
  });

  it('defines all 7 SBC specs (6 named + custom override) with mechanical and thermal data', () => {
    expect(SBC_SPECS).toHaveLength(7);

    const rpi5 = getSbcSpec('rpi-5');
    expect(rpi5.mechanical.widthMm).toBe(85);
    expect(rpi5.mechanical.lengthMm).toBe(56);
    expect(rpi5.mechanical.mountingHoleSpacingMm).toEqual({ x: 58, y: 49 });
    expect(rpi5.activeCoolingRecommended).toBe(true);
    expect(rpi5.peakWatts).toBeGreaterThan(rpi5.typicalWatts);
    expect(rpi5.mechanical.ports.length).toBeGreaterThanOrEqual(6);

    const zero = getSbcSpec('rpi-zero-2w');
    expect(zero.mechanical.widthMm).toBe(65);
    expect(zero.mechanical.lengthMm).toBe(30);
    expect(zero.activeCoolingRecommended).toBe(false);

    const customSbc = getSbcSpec('custom', {
      widthMm: 100,
      lengthMm: 70,
      pcbThicknessMm: 1.6,
      maxComponentHeightMm: 18,
      mountingHoleSpacingMm: { x: 90, y: 60 },
      mountingHoleDiameterMm: 3.2,
      ports: [],
    });
    expect(customSbc.mechanical.widthMm).toBe(100);
    expect(customSbc.mechanical.mountingHoleSpacingMm).toEqual({ x: 90, y: 60 });
  });
});

describe('Matrix solver, bus allocation, power budget & diagnostics', () => {
  it('solves all 8 presets with zero blocking errors and within edge GPIO limits', () => {
    expect(PRESETS).toHaveLength(8);
    for (const preset of PRESETS) {
      const plan = solveHardwarePlan(preset.layout, preset.hardware);
      const errors = plan.diagnostics.filter((d) => d.severity === 'error');
      expect(errors, `${preset.id} errors: ${errors.map((e) => e.code).join(', ')}`).toHaveLength(
        0,
      );
      expect(plan.errorCount).toBe(0);
      expect(plan.pins.overflow).toBe(0);
      expect(plan.pins.usedGpio).toBeLessThanOrEqual(plan.pins.availableGpio);
      expect(plan.matrix.rowPins).toHaveLength(plan.matrix.rows);
      expect(plan.matrix.colPins).toHaveLength(plan.matrix.cols);
    }
  });

  it('compares geometric vs compact vs duplex matrix pin counts accurately', () => {
    const ansi = clonePreset('ansi-60');
    ansi.hardware.matrix.mode = 'geometric';
    const geoPlan = solveHardwarePlan(ansi.layout, ansi.hardware);
    expect(geoPlan.matrix.rows).toBe(5);
    expect(geoPlan.matrix.cols).toBe(14);
    expect(geoPlan.matrix.matrixPinCount).toBe(19);
    expect(geoPlan.matrix.geometricVsCompact.compactRows).toBe(8);
    expect(geoPlan.matrix.geometricVsCompact.compactCols).toBe(8);
    expect(geoPlan.matrix.geometricVsCompact.compactPins).toBe(16);
    expect(geoPlan.matrix.geometricVsCompact.savedPins).toBe(3);
    expect(geoPlan.pins.overflow).toBe(1);
    expect(geoPlan.diagnostics.find((d) => d.code === 'GPIO_OVERFLOW')?.quickFix?.code).toBe(
      'switch-compact-matrix',
    );

    const ortho = clonePreset('ortho-40');
    const orthoPlan = solveHardwarePlan(ortho.layout, ortho.hardware);
    expect(orthoPlan.matrix.geometricVsCompact.geometricPins).toBe(16);
    expect(orthoPlan.matrix.geometricVsCompact.compactPins).toBe(14);
    expect(orthoPlan.matrix.geometricVsCompact.savedPins).toBe(2);

    const wireless = clonePreset('wireless-65-knob-oled');
    const wPlan = solveHardwarePlan(wireless.layout, wireless.hardware);
    expect(wPlan.matrix.encoderPushCount).toBe(1);
    expect(wPlan.matrix.totalNodes).toBe(wPlan.matrix.switchCount + 1);
    expect(wPlan.matrix.topology).toBe('duplex');
    expect(wPlan.matrix.rows).toBe(6);
    expect(wPlan.matrix.cols).toBe(6);
    expect(wPlan.matrix.matrixPinCount).toBe(12);
    expect(wPlan.pins.usedGpio).toBe(17);
  });

  it('preserves valid manual matrix coords and auto-fills missing entries without collisions', () => {
    const macropad = clonePreset('macropad-3x3-encoder');
    const firstId = macropad.layout.keys[0]?.id as string;
    const secondId = macropad.layout.keys[1]?.id as string;
    macropad.hardware.matrix.mode = 'manual';
    macropad.hardware.matrix.topology = 'standard';
    macropad.hardware.matrix.keyMap = {
      [firstId]: { row: 2, col: 2 },
      // Deliberate duplicate slot on secondId — solver must relocate it cleanly
      [secondId]: { row: 2, col: 2 },
    };

    const plan = solveHardwarePlan(macropad.layout, macropad.hardware);
    expect(plan.matrix.keyMap[firstId]).toEqual({ row: 2, col: 2 });
    expect(plan.matrix.keyMap[secondId]).not.toEqual({ row: 2, col: 2 });

    const seen = new Set<string>();
    for (const entry of plan.matrix.entries) {
      const slot = `${entry.row}:${entry.col}`;
      expect(seen.has(slot)).toBe(false);
      seen.add(slot);
    }
  });

  it('shares I2C bus across OLED + Azoteq TPS43 + MAX17048 and allocates 1 RDY pin', () => {
    const project = clonePreset('ergo-65-trackpad');
    project.hardware.power.enabled = true;
    project.hardware.power.fuelGauge = true;
    project.hardware.power.chargerCircuit = 'mcp73831-onboard';
    project.hardware.peripherals.display = { model: 'ssd1306-091', bus: 'i2c' };
    project.hardware.peripherals.trackpad = { model: 'azoteq-tps43', bus: 'i2c' };

    const plan = solveHardwarePlan(project.layout, project.hardware);
    expect(plan.buses.i2c.enabled).toBe(true);
    expect(plan.buses.i2c.sda).toBe('GP2');
    expect(plan.buses.i2c.scl).toBe('GP3');
    expect(plan.buses.i2c.conflicts).toHaveLength(0);
    expect(plan.buses.i2c.devices.map((d) => d.address).sort()).toEqual(['0x36', '0x3C', '0x74']);
    const i2cBreakdown = plan.pins.breakdown.find((b) => b.category.includes('I2C'));
    expect(i2cBreakdown?.count).toBe(2);
    const trackpadInfo = plan.buses.i2c.devices.find((d) => d.id === 'trackpad');
    expect(trackpadInfo?.extraPin?.signal).toBe('TPS_RDY');
    expect(trackpadInfo?.extraPin?.mcuPin).toBeTruthy();
  });

  it('shares SPI bus across nice!view + PMW3360 with MISO, 2 dedicated CS pins, and MOTION', () => {
    const project = clonePreset('pro-75-trackball');
    project.hardware.peripherals.display = { model: 'nice-view', bus: 'spi' };
    project.hardware.peripherals.trackball = {
      model: 'pmw3360-34',
      bus: 'spi',
      bearingType: 'ceramic-2.5mm',
    };

    const plan = solveHardwarePlan(project.layout, project.hardware);
    expect(plan.buses.spi.enabled).toBe(true);
    expect(plan.buses.spi.mosi).toBe('GP23');
    expect(plan.buses.spi.sck).toBe('GP22');
    expect(plan.buses.spi.miso).toBe('GP20');
    expect(plan.buses.spi.devices).toHaveLength(2);

    const dispCs = plan.buses.spi.devices.find((d) => d.id === 'display')?.csPin;
    const tb = plan.buses.spi.devices.find((d) => d.id === 'trackball');
    expect(dispCs).toBeTruthy();
    expect(tb?.csPin).toBeTruthy();
    expect(dispCs).not.toBe(tb?.csPin);
    expect(tb?.extraPin?.signal).toBe('PMW_MOTION');

    const spiBreakdown = plan.pins.breakdown.find((b) => b.category.includes('SPI'));
    expect(spiBreakdown?.count).toBe(3);
  });

  it('allocates UART TX/RX when SBC keyboard link is uart and flags power/cooling/BLE/RGB rules', () => {
    const deck = clonePreset('cyberdeck-65-rpi5');
    deck.hardware.sbc.keyboardLink = 'uart';
    deck.hardware.sbc.cooling = 'passive-heatsink';
    deck.hardware.power.chargerCircuit = 'mcp73831-onboard';
    const deckPlan = solveHardwarePlan(deck.layout, deck.hardware);

    expect(deckPlan.buses.uart).toEqual({ enabled: true, tx: 'GP0', rx: 'GP1' });
    expect(deckPlan.diagnostics.some((d) => d.code === 'SBC_REQUIRES_UPS_POWER')).toBe(true);
    expect(
      deckPlan.diagnostics.find((d) => d.code === 'RPI5_COOLING_RECOMMENDED')?.quickFix?.code,
    ).toBe('enable-fan-30mm');

    // BLE mismatch + integrated charger mismatch + SBC BLE mismatch
    const badBle = clonePreset('ansi-60');
    badBle.hardware.connectivity = 'wireless-ble';
    badBle.hardware.controller = 'xiao-rp2040';
    badBle.hardware.power.enabled = true;
    badBle.hardware.power.chargerCircuit = 'controller-integrated';
    badBle.hardware.sbc.enabled = true;
    badBle.hardware.sbc.keyboardLink = 'ble';
    badBle.hardware.peripherals.rgbPerKey = true;
    const blePlan = solveHardwarePlan(badBle.layout, badBle.hardware);

    expect(blePlan.diagnostics.some((d) => d.code === 'GPIO_OVERFLOW')).toBe(true);
    expect(blePlan.diagnostics.find((d) => d.code === 'GPIO_OVERFLOW')?.quickFix?.code).toBe(
      'upgrade-controller',
    );
    expect(blePlan.diagnostics.some((d) => d.code === 'BLE_CONTROLLER_MISMATCH')).toBe(true);
    expect(blePlan.diagnostics.some((d) => d.code === 'CHARGER_REQUIRES_SUPPORTED_MCU')).toBe(true);
    expect(blePlan.diagnostics.some((d) => d.code === 'SBC_BLE_LINK_MISMATCH')).toBe(true);
    expect(blePlan.diagnostics.some((d) => d.code === 'BLE_RGB_BATTERY_DRAIN')).toBe(true);

    // Wired high USB current + unplaced peripheral info
    const wiredRgb = clonePreset('ansi-60');
    wiredRgb.hardware.peripherals.rgbPerKey = true;
    wiredRgb.hardware.peripherals.display = { model: 'ssd1306-091', bus: 'i2c' };
    const wiredPlan = solveHardwarePlan(wiredRgb.layout, wiredRgb.hardware);
    expect(wiredPlan.diagnostics.some((d) => d.code === 'USB_CURRENT_HIGH')).toBe(true);
    expect(wiredPlan.diagnostics.some((d) => d.code === 'PERIPHERAL_UNPLACED_IN_LAYOUT')).toBe(
      true,
    );
  });

  it('handles empty layouts cleanly without crashing', () => {
    const hw = HardwareConfigSchema.parse({});
    const plan = solveHardwarePlan({ meta: { name: 'Empty' } as never, keys: [] }, hw);
    expect(plan.matrix.rows).toBe(0);
    expect(plan.matrix.cols).toBe(0);
    expect(plan.matrix.totalNodes).toBe(0);
    expect(plan.pins.usedGpio).toBe(0);
    expect(plan.errorCount).toBe(0);
  });
});
