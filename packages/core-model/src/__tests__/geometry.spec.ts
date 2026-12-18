import { describe, expect, it } from 'vitest';
import {
  computeKeyGeometry,
  computeLayoutGeometry,
  getSwitchPitchForSwitchType,
  MODULE_FOOTPRINTS_MM,
  resolveKeyStabilizer,
  rotatePointMm,
  SWITCH_PITCH_MM,
} from '../geometry/index.js';
import { parseKleRaw } from '../kle/index.js';
import { getPresetById, PRESETS } from '../presets/index.js';
import { PhysicalKeySchema } from '../schema/kle.js';

describe('Layout millimeter geometry calculator', () => {
  it('provides accurate MX, Choc v1, and peripheral module footprint dimensions', () => {
    expect(SWITCH_PITCH_MM.mx).toEqual({ x: 19.05, y: 19.05 });
    expect(SWITCH_PITCH_MM['choc-v1']).toEqual({ x: 18, y: 17 });
    expect(SWITCH_PITCH_MM['choc-mx-spacing']).toEqual({ x: 19.05, y: 19.05 });

    expect(getSwitchPitchForSwitchType('mx-hotswap')).toEqual(SWITCH_PITCH_MM.mx);
    expect(getSwitchPitchForSwitchType('choc-v1-solder')).toEqual(SWITCH_PITCH_MM['choc-v1']);

    expect(MODULE_FOOTPRINTS_MM['azoteq-tps43']).toMatchObject({ widthMm: 43, heightMm: 40 });
    expect(MODULE_FOOTPRINTS_MM['azoteq-tps65']).toMatchObject({ widthMm: 65, heightMm: 49 });
    expect(MODULE_FOOTPRINTS_MM['cirque-23']).toMatchObject({ shape: 'circle', diameterMm: 23 });
    expect(MODULE_FOOTPRINTS_MM['cirque-35']).toMatchObject({ shape: 'circle', diameterMm: 35 });
    expect(MODULE_FOOTPRINTS_MM['cirque-40']).toMatchObject({ shape: 'circle', diameterMm: 40 });
    expect(MODULE_FOOTPRINTS_MM['pmw3360-25']).toMatchObject({ shape: 'circle', diameterMm: 25 });
    expect(MODULE_FOOTPRINTS_MM['pmw3360-34']).toMatchObject({ shape: 'circle', diameterMm: 34 });
    expect(MODULE_FOOTPRINTS_MM['pmw3360-38']).toMatchObject({ shape: 'circle', diameterMm: 38 });
    expect(MODULE_FOOTPRINTS_MM['pmw3389-34']).toMatchObject({ shape: 'circle', diameterMm: 34 });
    expect(MODULE_FOOTPRINTS_MM['pimoroni-i2c']).toMatchObject({ widthMm: 25, heightMm: 22 });
    expect(MODULE_FOOTPRINTS_MM['ssd1306-091']).toMatchObject({ widthMm: 38, heightMm: 12 });
    expect(MODULE_FOOTPRINTS_MM['nice-view']).toMatchObject({ widthMm: 36, heightMm: 14 });
  });

  it('computes exact mm centers and rectangles for MX and Choc v1 pitches', () => {
    const key = PhysicalKeySchema.parse({ id: 'k1', x: 2, y: 1, w: 1.5, h: 1 });

    const mx = computeKeyGeometry(key, SWITCH_PITCH_MM.mx);
    expect(mx.primaryRectMm).toEqual({
      x: 2 * 19.05,
      y: 19.05,
      width: 1.5 * 19.05,
      height: 19.05,
    });
    expect(mx.centerMm.x).toBeCloseTo(2.75 * 19.05, 5);
    expect(mx.centerMm.y).toBeCloseTo(1.5 * 19.05, 5);
    expect(mx.secondaryRectMm).toBeUndefined();
    expect(mx.polygonsMm).toHaveLength(1);
    expect(mx.resolvedStabilizer).toBeNull();

    const choc = computeKeyGeometry(key, SWITCH_PITCH_MM['choc-v1']);
    expect(choc.primaryRectMm).toEqual({
      x: 36,
      y: 17,
      width: 27,
      height: 17,
    });
    expect(choc.centerMm).toEqual({ x: 49.5, y: 25.5 });
  });

  it('computes rotated corners and center around custom rotation pivot', () => {
    const rotated = rotatePointMm({ x: 10, y: 0 }, { x: 0, y: 0 }, 90);
    expect(rotated.x).toBeCloseTo(0, 6);
    expect(rotated.y).toBeCloseTo(10, 6);

    const key = PhysicalKeySchema.parse({
      id: 'rot-1',
      x: 1,
      y: 0,
      w: 1,
      h: 1,
      rotationAngle: 90,
      rotationX: 0,
      rotationY: 0,
    });

    const geom = computeKeyGeometry(key, SWITCH_PITCH_MM.mx);
    // Unrotated center (1.5u, 0.5u) rotated +90 deg around (0, 0) => (-0.5u, 1.5u)
    expect(geom.centerMm.x).toBeCloseTo(-0.5 * 19.05, 5);
    expect(geom.centerMm.y).toBeCloseTo(1.5 * 19.05, 5);
    expect(geom.boundingBoxMm.minX).toBeCloseTo(-19.05, 5);
    expect(geom.boundingBoxMm.maxX).toBeCloseTo(0, 5);
    expect(geom.boundingBoxMm.minY).toBeCloseTo(19.05, 5);
    expect(geom.boundingBoxMm.maxY).toBeCloseTo(38.1, 5);
  });

  it('computes dual-rectangle L-shape geometry and vertical stabilizer for ISO Enter', () => {
    const layout = parseKleRaw([
      [{ x: 13.75, y: 1, w: 1.25, h: 2, w2: 1.5, h2: 1, x2: -0.25 }, 'Enter'],
    ]);
    const isoEnter = layout.keys[0];
    expect(isoEnter).toBeDefined();
    if (!isoEnter) return;

    const geom = computeKeyGeometry(isoEnter, SWITCH_PITCH_MM.mx);
    expect(geom.primaryRectMm).toEqual({
      x: 13.75 * 19.05,
      y: 19.05,
      width: 1.25 * 19.05,
      height: 2 * 19.05,
    });
    expect(geom.secondaryRectMm).toEqual({
      x: 13.5 * 19.05,
      y: 19.05,
      width: 1.5 * 19.05,
      height: 19.05,
    });
    expect(geom.polygonsMm).toHaveLength(2);
    expect(geom.boundingBoxMm.minX).toBeCloseTo(13.5 * 19.05, 5);
    expect(geom.boundingBoxMm.maxX).toBeCloseTo(15.0 * 19.05, 5);
    expect(geom.boundingBoxMm.minY).toBeCloseTo(19.05, 5);
    expect(geom.boundingBoxMm.maxY).toBeCloseTo(3 * 19.05, 5);
    expect(geom.centerMm.x).toBeCloseTo(14.375 * 19.05, 5);
    expect(geom.centerMm.y).toBeCloseTo(2 * 19.05, 5);
    expect(geom.resolvedStabilizer).toEqual({ size: 2, orientation: 'vertical' });
  });

  it('distinguishes horizontal/vertical stabilizers, explicit overrides, decals, and non-switch roles', () => {
    const space625 = PhysicalKeySchema.parse({ id: 'sp', x: 0, y: 0, w: 6.25, h: 1 });
    expect(resolveKeyStabilizer(space625)).toEqual({ size: 6.25, orientation: 'horizontal' });

    const numpadPlus = PhysicalKeySchema.parse({ id: 'plus', x: 0, y: 0, w: 1, h: 2 });
    expect(resolveKeyStabilizer(numpadPlus)).toEqual({ size: 2, orientation: 'vertical' });

    const caps175 = PhysicalKeySchema.parse({ id: 'caps', x: 0, y: 0, w: 1.75, h: 1 });
    expect(resolveKeyStabilizer(caps175)).toBeNull();

    const suppressed = PhysicalKeySchema.parse({
      id: 'no-stab',
      x: 0,
      y: 0,
      w: 2,
      h: 1,
      stabilizer: 'none',
    });
    expect(resolveKeyStabilizer(suppressed)).toBeNull();

    const explicit7u = PhysicalKeySchema.parse({
      id: 'sp7',
      x: 0,
      y: 0,
      w: 6.25,
      h: 1,
      stabilizer: '7u',
    });
    expect(resolveKeyStabilizer(explicit7u)).toEqual({ size: 7, orientation: 'horizontal' });

    const trackpad2u = PhysicalKeySchema.parse({
      id: 'tp',
      x: 0,
      y: 0,
      w: 3,
      h: 2,
      role: 'trackpad',
    });
    expect(resolveKeyStabilizer(trackpad2u)).toBeNull();

    const decal2u = PhysicalKeySchema.parse({
      id: 'dec',
      x: 0,
      y: 0,
      w: 3,
      h: 1,
      decal: true,
    });
    expect(resolveKeyStabilizer(decal2u)).toBeNull();
  });

  it('computes accurate layout bounding boxes, switch counts, and stabilizer summaries', () => {
    const empty = computeLayoutGeometry({ meta: parseKleRaw([]).meta, keys: [] });
    expect(empty.keyCount).toBe(0);
    expect(empty.switchCount).toBe(0);
    expect(empty.boundingBoxMm.widthMm).toBe(0);
    expect(empty.stabilizerSummary).toEqual({
      total: 0,
      bySize: {},
      horizontal: 0,
      vertical: 0,
    });

    const ansi60 = getPresetById('ansi-60');
    expect(ansi60).toBeDefined();
    if (ansi60) {
      const geom = computeLayoutGeometry(ansi60.layout, SWITCH_PITCH_MM.mx);
      expect(geom.keyCount).toBe(61);
      expect(geom.switchCount).toBe(61);
      expect(geom.boundingBoxMm.widthMm).toBeCloseTo(15 * 19.05, 5);
      expect(geom.boundingBoxMm.heightMm).toBeCloseTo(5 * 19.05, 5);
      expect(geom.stabilizerSummary).toEqual({
        total: 5,
        bySize: { '2u': 1, '2.25u': 2, '2.75u': 1, '6.25u': 1 },
        horizontal: 5,
        vertical: 0,
      });
    }

    const iso60 = getPresetById('iso-60-fr');
    expect(iso60).toBeDefined();
    if (iso60) {
      const geom = computeLayoutGeometry(iso60.layout, SWITCH_PITCH_MM.mx);
      expect(geom.keyCount).toBe(62);
      expect(geom.switchCount).toBe(62);
      expect(geom.boundingBoxMm.widthMm).toBeCloseTo(15 * 19.05, 5);
      expect(geom.boundingBoxMm.heightMm).toBeCloseTo(5 * 19.05, 5);
      expect(geom.stabilizerSummary).toEqual({
        total: 4,
        bySize: { '2u': 2, '2.75u': 1, '6.25u': 1 },
        horizontal: 3,
        vertical: 1,
      });
    }

    const ortho40 = getPresetById('ortho-40');
    expect(ortho40).toBeDefined();
    if (ortho40) {
      const pitch = getSwitchPitchForSwitchType(ortho40.hardware.switchType);
      const geom = computeLayoutGeometry(ortho40.layout, pitch);
      expect(geom.switchCount).toBe(48);
      expect(geom.boundingBoxMm.widthMm).toBeCloseTo(12 * 18, 5);
      expect(geom.boundingBoxMm.heightMm).toBeCloseTo(4 * 17, 5);
      expect(geom.stabilizerSummary.total).toBe(0);
    }

    const macropad = getPresetById('macropad-3x3-encoder');
    expect(macropad).toBeDefined();
    if (macropad) {
      const geom = computeLayoutGeometry(macropad.layout, SWITCH_PITCH_MM.mx);
      expect(geom.keyCount).toBe(10);
      expect(geom.switchCount).toBe(9);
    }
  });

  it('produces valid non-degenerate geometry across all 8 presets', () => {
    for (const preset of PRESETS) {
      const pitch = getSwitchPitchForSwitchType(preset.hardware.switchType);
      const geom = computeLayoutGeometry(preset.layout, pitch);
      expect(geom.switchCount).toBeGreaterThan(0);
      expect(geom.boundingBoxMm.widthMm).toBeGreaterThan(0);
      expect(geom.boundingBoxMm.heightMm).toBeGreaterThan(0);
    }
  });
});
