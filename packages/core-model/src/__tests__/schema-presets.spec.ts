import { describe, expect, it } from 'vitest';
import { createProjectFromPreset, getPresetById, PRESET_IDS, PRESETS } from '../presets/index.js';
import {
  BomOverrideSchema,
  createDefaultProject,
  HardwareConfigSchema,
  KeyboardProjectSchema,
  PhysicalKeySchema,
  ProjectParseError,
  ProjectValidationError,
  parseProjectJson,
  SourcingPreferencesSchema,
  serializeProjectJson,
  slugifyProjectName,
  validateProject,
} from '../schema/index.js';

describe('Project schema & 8 hardware presets', () => {
  it('exposes exactly 8 unique, schema-valid presets', () => {
    expect(PRESETS).toHaveLength(8);
    expect(PRESET_IDS).toHaveLength(8);

    const ids = new Set(PRESETS.map((p) => p.id));
    const slugs = new Set(PRESETS.map((p) => p.slug));
    expect(ids.size).toBe(8);
    expect(slugs.size).toBe(8);

    for (const preset of PRESETS) {
      expect(KeyboardProjectSchema.safeParse(preset).success).toBe(true);
      const validation = validateProject(preset);
      expect(validation.success).toBe(true);
    }
  });

  it('verifies hardware configurations and matrix pin consistency for every preset', () => {
    for (const preset of PRESETS) {
      const { matrix } = preset.hardware;
      expect(matrix.rowPins).toHaveLength(matrix.rows);
      expect(matrix.colPins).toHaveLength(matrix.cols);

      // All row and column pins must be distinct
      const allPins = [...matrix.rowPins, ...matrix.colPins];
      expect(new Set(allPins).size).toBe(allPins.length);

      const switchKeys = preset.layout.keys.filter((k) => k.role === 'switch' && !k.decal);
      expect(Object.keys(matrix.keyMap)).toHaveLength(switchKeys.length);

      const seenCoords = new Set<string>();
      for (const key of switchKeys) {
        expect(key.matrix).not.toBeNull();
        expect(matrix.keyMap[key.id]).toEqual(key.matrix);
        if (key.matrix) {
          expect(key.matrix.row).toBeGreaterThanOrEqual(0);
          expect(key.matrix.row).toBeLessThan(matrix.rows);
          expect(key.matrix.col).toBeGreaterThanOrEqual(0);
          expect(key.matrix.col).toBeLessThan(matrix.cols);
          const coordKey =
            matrix.topology === 'duplex'
              ? `${key.matrix.row}:${key.matrix.col}:${key.matrix.duplexHalf ?? 0}`
              : `${key.matrix.row}:${key.matrix.col}`;
          expect(seenCoords.has(coordKey)).toBe(false);
          seenCoords.add(coordKey);
        }
      }
    }

    expect(getPresetById('macropad-3x3-encoder')?.hardware).toMatchObject({
      controller: 'xiao-rp2040',
      switchType: 'mx-hotswap',
      peripherals: { encoders: [{ model: 'ec11', pushSwitch: true }] },
    });

    expect(getPresetById('ortho-40')?.hardware).toMatchObject({
      controller: 'promicro-rp2040',
      switchType: 'choc-v1-hotswap',
    });

    expect(getPresetById('ansi-60')?.plate.mountStyle).toBe('tray');
    expect(getPresetById('iso-60-fr')?.plate.mountStyle).toBe('gasket');

    expect(getPresetById('wireless-65-knob-oled')?.hardware).toMatchObject({
      connectivity: 'wireless-ble',
      controller: 'nicenano-v2',
      power: {
        enabled: true,
        batteryModel: 'lipo-402030-250',
        chargerCircuit: 'mcp73831-onboard',
        bmsProtection: true,
        fuelGauge: true,
      },
      peripherals: {
        encoders: [{ model: 'ec11' }],
        display: { model: 'ssd1306-091', bus: 'i2c' },
        rgbPerKey: true,
      },
    });

    expect(getPresetById('ergo-65-trackpad')?.hardware.peripherals.trackpad).toMatchObject({
      model: 'azoteq-tps43',
      bus: 'i2c',
    });

    expect(getPresetById('pro-75-trackball')?.hardware.peripherals.trackball).toMatchObject({
      model: 'pmw3360-34',
      bus: 'spi',
      bearingType: 'ceramic-2.5mm',
    });

    expect(getPresetById('cyberdeck-65-rpi5')).toMatchObject({
      hardware: {
        power: {
          enabled: true,
          chargerCircuit: 'ups-5v-3a-sbc',
        },
        peripherals: {
          trackpad: { model: 'azoteq-tps65', bus: 'i2c' },
        },
        sbc: {
          enabled: true,
          model: 'rpi-5',
          placement: 'rear-bay',
          keyboardLink: 'internal-usb-jst',
        },
      },
    });
  });

  it('creates isolated project clones from presets and rejects unknown IDs', () => {
    expect(getPresetById('non-existent')).toBeUndefined();
    expect(() => createProjectFromPreset('non-existent')).toThrow();

    const clone = createProjectFromPreset('ansi-60', { name: 'My Custom ANSI 60!' });
    const original = getPresetById('ansi-60');
    expect(original).toBeDefined();

    expect(clone.name).toBe('My Custom ANSI 60!');
    expect(clone.slug).toBe('my-custom-ansi-60');
    expect(clone.id).not.toBe(original?.id);

    clone.layout.keys[0]?.labels.splice(0, 1, 'MODIFIED');
    expect(original?.layout.keys[0]?.labels[0]).toBe('Esc');
  });

  it('round-trips all presets and sparse textColor/textSize arrays through project JSON', () => {
    for (const preset of PRESETS) {
      const json = serializeProjectJson(preset);
      const parsed = parseProjectJson(json);
      expect(parsed).toEqual(preset);
    }

    const projectWithSparseSlots = createDefaultProject({
      name: 'Sparse Test',
      layout: {
        meta: { name: 'Sparse Test' },
        keys: [
          PhysicalKeySchema.parse({
            id: 'k-sparse',
            x: 0,
            y: 0,
            labels: ['!', '', '', '', '', '', '1', '', '', '', '', ''],
            textColor: [
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              '#ff0000',
            ],
            textSize: [undefined, undefined, undefined, undefined, undefined, undefined, 2],
          }),
        ],
      },
    });

    const json = serializeProjectJson(projectWithSparseSlots, false);
    const roundTripped = parseProjectJson(json);
    expect(roundTripped.layout.keys[0]?.textColor[6]).toBe('#ff0000');
    expect(roundTripped.layout.keys[0]?.textColor[0]).toBeUndefined();
    expect(roundTripped.layout.keys[0]?.textSize[6]).toBe(2);
    expect(roundTripped.layout.keys[0]?.textSize[0]).toBeUndefined();
  });

  it('provides slugifyProjectName and createDefaultProject helpers', () => {
    expect(slugifyProjectName('Café Ergonomique 65%')).toBe('cafe-ergonomique-65');
    expect(slugifyProjectName('   ---   ')).toBe('untitled-keyboard');

    const def = createDefaultProject();
    expect(validateProject(def).success).toBe(true);
    expect(def.schemaVersion).toBe(1);
    expect(def.name).toBe('Untitled Keyboard');
    expect(def.slug).toBe('untitled-keyboard');
    expect(def.sourcingPreferences.currency).toBe('EUR');
    expect(def.sourcingPreferences.strategy).toBe('lowest-unit-cost');
  });

  it('rejects invalid inputs across project, key, hardware, and BOM schemas', () => {
    expect(() => parseProjectJson('')).toThrow(ProjectParseError);
    expect(() => parseProjectJson('{bad json')).toThrow(ProjectParseError);
    expect(() => parseProjectJson('{"schemaVersion": 2}')).toThrow(ProjectValidationError);

    expect(validateProject({ schemaVersion: 1, id: '', name: 'X' }).success).toBe(false);

    expect(
      PhysicalKeySchema.safeParse({
        id: 'bad-w',
        x: 0,
        y: 0,
        w: 0,
      }).success,
    ).toBe(false);

    expect(
      PhysicalKeySchema.safeParse({
        id: 'bad-labels',
        x: 0,
        y: 0,
        labels: ['only-one'],
      }).success,
    ).toBe(false);

    expect(
      PhysicalKeySchema.safeParse({
        id: 'bad-role',
        x: 0,
        y: 0,
        role: 'speaker',
      }).success,
    ).toBe(false);

    expect(
      PhysicalKeySchema.safeParse({
        id: 'bad-align',
        x: 0,
        y: 0,
        align: 8,
      }).success,
    ).toBe(false);

    expect(
      HardwareConfigSchema.safeParse({
        controller: 'unknown-mcu',
      }).success,
    ).toBe(false);

    expect(
      HardwareConfigSchema.safeParse({
        peripherals: { rgbUnderglow: 128 },
      }).success,
    ).toBe(false);

    expect(
      BomOverrideSchema.safeParse({
        id: 'bom-1',
        partKey: 'switches',
        unitPrice: -5,
      }).success,
    ).toBe(false);

    expect(
      SourcingPreferencesSchema.safeParse({
        currency: 'GBP',
      }).success,
    ).toBe(false);
  });
});
