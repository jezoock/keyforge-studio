import {
  createProjectFromPreset,
  type KeyboardProject,
  PRESETS,
  wireless65KnobOledPreset,
} from '@keyforge/core-model';
import { describe, expect, it } from 'vitest';
import { generateKicadProject } from '../generators/index.js';
import { validateKicadProjectFiles } from '../validation/index.js';

function assertNoAuxOverlap(project: KeyboardProject): void {
  const { design } = generateKicadProject(project);
  const aux = design.components.filter(
    (c) => c.block !== 'matrix' && c.block !== 'mechanical' && c.block !== 'rgb' && !c.pcbOnly,
  );
  // Check aux-to-aux overlaps (courtyards with slight tolerance for touching silkscreen margins).
  for (let i = 0; i < aux.length; i++) {
    const a = aux[i];
    if (!a) continue;
    for (let j = i + 1; j < aux.length; j++) {
      const b = aux[j];
      if (!b) continue;
      // Display header sits inside its dedicated OLED zone key; skip encoder push diodes if tied.
      const overlaps = !(
        a.courtyard.maxX <= b.courtyard.minX ||
        a.courtyard.minX >= b.courtyard.maxX ||
        a.courtyard.maxY <= b.courtyard.minY ||
        a.courtyard.minY >= b.courtyard.maxY
      );
      expect(overlaps, `Aux footprints ${a.ref} and ${b.ref} overlap on ${project.id}`).toBe(false);
    }
  }
}

describe('KiCad 8/9 generator across all 8 presets', () => {
  it('generates valid, deterministic KiCad bundles with zero errors for every preset', () => {
    expect(PRESETS).toHaveLength(8);

    for (const preset of PRESETS) {
      const first = generateKicadProject(preset);
      const second = generateKicadProject(preset);

      // Strict 100% determinism across repeated calls.
      expect(second.projectJson).toBe(first.projectJson);
      expect(second.schematic).toBe(first.schematic);
      expect(second.pcb).toBe(first.pcb);

      const report = validateKicadProjectFiles(first);
      expect(
        report.errors,
        `Validation errors on preset "${preset.id}": ${JSON.stringify(report.errors)}`,
      ).toEqual([]);
      expect(report.isValid).toBe(true);
      expect(report.summary.schematicFloatingPins).toBe(0);
      expect(report.summary.pcbEdgeCutSegments).toBeGreaterThanOrEqual(4);
      expect(report.summary.pcbCopperZones).toBeGreaterThanOrEqual(1);

      assertNoAuxOverlap(preset);
    }
  }, 30_000);
});

describe('Matrix diode polarity (col2row, row2col, Japanese duplex)', () => {
  it('wires standard col2row polarity cleanly', () => {
    const base = createProjectFromPreset('macropad-3x3-encoder');
    base.hardware.matrix.topology = 'standard';
    base.hardware.matrixDirection = 'col2row';

    const { design } = generateKicadProject(base);
    const sw1 = design.components.find((c) => c.ref === 'SW1');
    const d1 = design.components.find((c) => c.ref === 'D1');
    expect(sw1?.pinNets['1']).toMatch(/^COL_\d+$/);
    expect(sw1?.pinNets['2']).toBe('SW_D_1');
    expect(d1?.pinNets['2']).toBe('SW_D_1'); // anode
    expect(d1?.pinNets['1']).toMatch(/^ROW_\d+$/); // cathode
  });

  it('wires standard row2col polarity cleanly', () => {
    const base = createProjectFromPreset('macropad-3x3-encoder');
    base.hardware.matrix.topology = 'standard';
    base.hardware.matrixDirection = 'row2col';

    const { design } = generateKicadProject(base);
    const sw1 = design.components.find((c) => c.ref === 'SW1');
    const d1 = design.components.find((c) => c.ref === 'D1');
    expect(sw1?.pinNets['1']).toMatch(/^ROW_\d+$/);
    expect(sw1?.pinNets['2']).toBe('SW_D_1');
    expect(d1?.pinNets['2']).toBe('SW_D_1'); // anode
    expect(d1?.pinNets['1']).toMatch(/^COL_\d+$/); // cathode
  });

  it('wires alternating anti-parallel Japanese duplex polarity cleanly', () => {
    const base = createProjectFromPreset('wireless-65-knob-oled');
    base.hardware.matrix.topology = 'duplex';

    const { design } = generateKicadProject(base);
    const half0Sw = design.components.find((c) => {
      if (!c.keyId || !c.ref.startsWith('SW')) return false;
      const entry = design.hardwarePlan.matrix.entries.find((e) => e.keyId === c.keyId);
      return entry?.duplexHalf === 0;
    });
    const half1Sw = design.components.find((c) => {
      if (!c.keyId || !c.ref.startsWith('SW')) return false;
      const entry = design.hardwarePlan.matrix.entries.find((e) => e.keyId === c.keyId);
      return entry?.duplexHalf === 1;
    });

    expect(half0Sw).toBeDefined();
    expect(half1Sw).toBeDefined();

    const half0Diode = design.components.find(
      (c) => c.keyId === half0Sw?.keyId && c.ref.startsWith('D'),
    );
    const half1Diode = design.components.find(
      (c) => c.keyId === half1Sw?.keyId && c.ref.startsWith('D'),
    );

    // Half 0: COL -> SW -> D.A -> D.K -> ROW
    expect(half0Sw?.pinNets['1']).toMatch(/^COL_\d+$/);
    expect(half0Diode?.pinNets['1']).toMatch(/^ROW_\d+$/);

    // Half 1: ROW -> SW -> D.A -> D.K -> COL
    expect(half1Sw?.pinNets['1']).toMatch(/^ROW_\d+$/);
    expect(half1Diode?.pinNets['1']).toMatch(/^COL_\d+$/);
  });
});

describe('Full-feature stress fixture', () => {
  it('handles duplex + Nice!Nano + full power/BMS/fuel gauge + trackpad + trackball + RGB + SBC + 4-layer stackup', () => {
    const stress = structuredClone(wireless65KnobOledPreset);
    stress.id = 'stress-all-features';
    stress.slug = 'stress-all-features';
    stress.name = 'KeyForge Stress Test 4L';
    stress.hardware.controller = 'nicenano-v2';
    stress.hardware.matrix.topology = 'duplex';
    stress.hardware.power = {
      enabled: true,
      batteryModel: 'lipo-603048-1000',
      chargerCircuit: 'mcp73831-onboard',
      bmsProtection: true,
      fuelGauge: true,
      powerSwitch: true,
      batteryConnector: 'jst-ph-2',
    };
    stress.hardware.peripherals = {
      encoders: [{ id: 'enc-stress', model: 'ec11', pushSwitch: true }],
      display: { model: 'ssd1306-091', bus: 'i2c' },
      trackpad: { model: 'azoteq-tps43', bus: 'i2c' },
      trackball: { model: 'pmw3360-34', bus: 'spi', bearingType: 'ceramic-2.5mm' },
      rgbPerKey: true,
      rgbUnderglow: 6,
      resetSwitch: true,
    };
    stress.hardware.sbc = {
      enabled: true,
      model: 'rpi-5',
      placement: 'rear-bay',
      keyboardLink: 'internal-usb-jst',
      externalUsbPassThrough: true,
      cooling: 'fan-30mm',
      exposeGpioSlot: true,
    };
    stress.pcb = {
      ...stress.pcb,
      layers: 4,
      copperWeightOz: 2,
      edgeCutShape: 'rounded',
    };

    const files = generateKicadProject(stress);
    const report = validateKicadProjectFiles(files);

    expect(report.errors).toEqual([]);
    expect(report.isValid).toBe(true);
    expect(report.summary.schematicFloatingPins).toBe(0);
    expect(report.summary.pcbKeepoutZones).toBe(2); // trackpad + trackball
    expect(report.summary.pcbCopperZones).toBe(3); // B.Cu GND + In1.Cu GND + In2.Cu +3V3

    const refs = new Set(files.design.components.map((c) => c.ref));
    for (const expectedRef of [
      'U1',
      'J_BAT',
      'SW_PWR',
      'U_CHG',
      'R_PROG',
      'C_CHG_IN',
      'C_CHG_OUT',
      'LED_CHG',
      'R_CHG_LED',
      'U_BMS',
      'Q_BMS',
      'R_BMS_VCC',
      'R_BMS_CS',
      'C_BMS',
      'U_FG',
      'C_FG',
      'R_SDA',
      'R_SCL',
      'ENC1',
      'J_DISP',
      'J_TP',
      'J_TB',
      'SW_RST',
      'J_SBC_USB',
      'J_USB_SEL',
    ]) {
      expect(refs.has(expectedRef), `Missing expected ref ${expectedRef}`).toBe(true);
    }

    // Check LCSC tags on key BOM items.
    const uChg = files.design.components.find((c) => c.ref === 'U_CHG');
    const uBms = files.design.components.find((c) => c.ref === 'U_BMS');
    const qBms = files.design.components.find((c) => c.ref === 'Q_BMS');
    const uFg = files.design.components.find((c) => c.ref === 'U_FG');
    const jTp = files.design.components.find((c) => c.ref === 'J_TP');
    expect(uChg?.lcsc).toBe('C424093');
    expect(uBms?.lcsc).toBe('C351410');
    expect(qBms?.lcsc).toBe('C16052');
    expect(uFg?.lcsc).toBe('C2682616');
    expect(jTp?.lcsc).toBe('C2856800');

    // Verify 4-layer stackup in raw .kicad_pcb S-expression.
    expect(files.pcb).toContain('(1 "In1.Cu" signal)');
    expect(files.pcb).toContain('(2 "In2.Cu" signal)');
    assertNoAuxOverlap(stress);
  });

  it('supports Cirque 12-pin FFC, nice!view SPI, Pimoroni trackball, TP4056, BQ24074, UPS, and UART SBC link', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    project.hardware.controller = 'promicro-rp2040';
    project.hardware.power = {
      enabled: true,
      batteryModel: 'lipo-402030-250',
      chargerCircuit: 'tp4056-module',
      bmsProtection: false,
      fuelGauge: false,
      powerSwitch: false,
      batteryConnector: 'jst-sh-2',
    };
    project.hardware.peripherals = {
      encoders: [],
      display: { model: 'nice-view', bus: 'spi' },
      trackpad: { model: 'cirque-35', bus: 'spi' },
      trackball: { model: 'pimoroni-i2c', bus: 'i2c', bearingType: 'none' },
      rgbPerKey: false,
      rgbUnderglow: 2,
      resetSwitch: true,
    };
    project.hardware.sbc = {
      enabled: true,
      model: 'rpi-zero-2w',
      placement: 'under-pcb',
      keyboardLink: 'uart',
      externalUsbPassThrough: false,
      cooling: 'passive-heatsink',
      exposeGpioSlot: false,
    };
    project.pcb.edgeCutShape = 'rectangular';

    const files = generateKicadProject(project);
    const report = validateKicadProjectFiles(files);
    expect(report.errors).toEqual([]);
    expect(report.isValid).toBe(true);

    const refs = new Set(files.design.components.map((c) => c.ref));
    expect(refs.has('U_CHG')).toBe(true);
    expect(refs.has('J_DISP')).toBe(true);
    expect(refs.has('J_TP')).toBe(true);
    expect(refs.has('J_TB')).toBe(true);
    expect(refs.has('J_SBC_UART')).toBe(true);

    const jTp = files.design.components.find((c) => c.ref === 'J_TP');
    expect(jTp?.footprintName).toBe('KeyForge:Conn_FFC_12Pin_0.5mm');
    expect(jTp?.pinNets['3']).toBe('SPI_MOSI');
    expect(jTp?.pinNets['4']).toBe('SPI_SCK');
  });
});
