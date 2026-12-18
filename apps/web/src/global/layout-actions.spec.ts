import { createEmptyLabels, type PhysicalKey } from '@keyforge/core-model';
import { describe, expect, it } from 'vitest';
import {
  applyQuickKeyShape,
  cloneKey,
  createKeyAfterSelection,
  createKeyOnNewRow,
  createSpecialZoneKey,
  deleteKeys,
  duplicateKeys,
  generateNextKeyId,
  moveKeys,
  patchKeys,
  resizeKeys,
  roundU,
  setKeyLabel,
} from './layout-actions';
import {
  getKeycapColors,
  getKeyRectsPx,
  getLegendPosition,
  getStabilizerSpanU,
  hasSecondaryRect,
  KEY_UNIT_PX,
  keyIntersectsRectPx,
  kleTextSizeToPx,
  normalizeHexInput,
  shadeHexColor,
} from './layout-visuals';

function makeKey(overrides: Partial<PhysicalKey> = {}): PhysicalKey {
  const w = overrides.w ?? 1;
  const h = overrides.h ?? 1;
  return {
    id: overrides.id ?? 'key-0',
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    w,
    h,
    x2: overrides.x2 ?? 0,
    y2: overrides.y2 ?? 0,
    w2: overrides.w2 ?? w,
    h2: overrides.h2 ?? h,
    rotationAngle: overrides.rotationAngle ?? 0,
    rotationX: overrides.rotationX ?? 0,
    rotationY: overrides.rotationY ?? 0,
    color: overrides.color ?? '#cccccc',
    defaultTextColor: overrides.defaultTextColor ?? '#000000',
    textColor: overrides.textColor ?? [],
    defaultTextSize: overrides.defaultTextSize ?? 3,
    textSize: overrides.textSize ?? [],
    labels: overrides.labels ?? createEmptyLabels(),
    align: overrides.align ?? 4,
    profile: overrides.profile ?? '',
    nub: overrides.nub ?? false,
    stepped: overrides.stepped ?? false,
    decal: overrides.decal ?? false,
    ghost: overrides.ghost ?? false,
    role: overrides.role ?? 'switch',
    stabilizer: overrides.stabilizer ?? 'auto',
    matrix: overrides.matrix ?? null,
    ...(overrides.moduleId !== undefined ? { moduleId: overrides.moduleId } : {}),
  };
}

describe('layout-actions', () => {
  it('rounds coordinates cleanly and avoids -0 or NaN', () => {
    expect(roundU(0.1 + 0.2)).toBe(0.3);
    expect(Object.is(roundU(-0), 0)).toBe(true);
    expect(roundU(Number.NaN)).toBe(0);
    expect(roundU(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('generates deterministic unique key IDs', () => {
    expect(generateNextKeyId([])).toBe('key-0');
    expect(generateNextKeyId([makeKey({ id: 'key-0' }), makeKey({ id: 'key-5' })])).toBe('key-6');
    expect(generateNextKeyId([makeKey({ id: 'custom' })])).toBe('key-0');
    expect(generateNextKeyId([makeKey({ id: 'sw-2' })], 'sw')).toBe('sw-3');
  });

  it('creates keys after selection or at end of last row without mutating input', () => {
    const emptyRes = createKeyAfterSelection([], []);
    expect(emptyRes.newKey).toMatchObject({ id: 'key-0', x: 0, y: 0, w: 1, h: 1 });
    expect(emptyRes.keys).toHaveLength(1);

    const k0 = makeKey({
      id: 'key-0',
      x: 0,
      y: 0,
      w: 1.5,
      color: '#1e293b',
      defaultTextColor: '#f8fafc',
      profile: 'Cherry',
      rotationAngle: 12,
      rotationX: 3,
      rotationY: 2,
    });
    const k1 = makeKey({ id: 'key-1', x: 2, y: 2, w: 2 });
    const keys = [k0, k1];

    const afterSelected = createKeyAfterSelection(keys, ['key-0']);
    expect(keys).toHaveLength(2);
    expect(afterSelected.newKey).toMatchObject({
      id: 'key-2',
      x: 1.5,
      y: 0,
      color: '#1e293b',
      defaultTextColor: '#f8fafc',
      profile: 'Cherry',
      rotationAngle: 12,
      rotationX: 3,
      rotationY: 2,
    });

    const afterLastRow = createKeyAfterSelection(keys, []);
    expect(afterLastRow.newKey).toMatchObject({ id: 'key-2', x: 4, y: 2 });
  });

  it('creates a key on a new row at x=0, y=maxRowY+1 and resets rotation', () => {
    expect(createKeyOnNewRow([]).newKey).toMatchObject({ x: 0, y: 0, id: 'key-0' });

    const keys = [
      makeKey({ id: 'key-0', x: 3, y: 0 }),
      makeKey({ id: 'key-1', x: 4, y: 2.5, rotationAngle: 15, color: '#334155' }),
    ];
    const res = createKeyOnNewRow(keys);
    expect(res.newKey).toMatchObject({
      id: 'key-2',
      x: 0,
      y: 3.5,
      rotationAngle: 0,
      rotationX: 0,
      rotationY: 0,
      color: '#334155',
    });
  });

  it('creates pre-sized special zone keys for encoder, oled, trackpad, and trackball', () => {
    const base = [makeKey({ id: 'key-0', x: 0, y: 0, w: 1 })];

    const enc = createSpecialZoneKey(base, ['key-0'], 'encoder');
    expect(enc.newKey).toMatchObject({
      role: 'encoder',
      w: 1,
      h: 1,
      w2: 1,
      h2: 1,
      x: 1,
      y: 0,
      stabilizer: 'none',
      moduleId: 'encoder-1',
    });
    expect(enc.newKey.labels[4]).toBe('EC11');

    const enc2 = createSpecialZoneKey(enc.keys, [enc.newKey.id], 'encoder');
    expect(enc2.newKey.moduleId).toBe('encoder-2');

    const oled = createSpecialZoneKey(base, [], 'oled');
    expect(oled.newKey).toMatchObject({
      role: 'oled',
      w: 2,
      h: 0.75,
      moduleId: 'display-1',
    });

    const pad = createSpecialZoneKey(base, [], 'trackpad');
    expect(pad.newKey).toMatchObject({
      role: 'trackpad',
      w: 2.25,
      h: 2.1,
      moduleId: 'trackpad-1',
    });

    const ball = createSpecialZoneKey(base, [], 'trackball');
    expect(ball.newKey).toMatchObject({
      role: 'trackball',
      w: 2,
      h: 2,
      moduleId: 'trackball-1',
    });
  });

  it('duplicates single key with +w offset and multi-selection with +0.25u offset', () => {
    const keys = [
      makeKey({ id: 'key-0', x: 0, y: 0, w: 2.25, matrix: { row: 0, col: 0 } }),
      makeKey({ id: 'key-1', x: 3, y: 0, w: 1, role: 'encoder', moduleId: 'encoder-1' }),
    ];

    expect(duplicateKeys(keys, []).newIds).toEqual([]);

    const single = duplicateKeys(keys, ['key-0']);
    expect(single.newIds).toEqual(['key-2']);
    expect(single.keys).toHaveLength(3);
    expect(single.keys[2]).toMatchObject({ id: 'key-2', x: 2.25, y: 0, w: 2.25, matrix: null });

    const multi = duplicateKeys(keys, ['key-0', 'key-1']);
    expect(multi.newIds).toEqual(['key-2', 'key-3']);
    expect(multi.keys[2]).toMatchObject({ id: 'key-2', x: 0.25, y: 0.25 });
    expect(multi.keys[3]).toMatchObject({
      id: 'key-3',
      x: 3.25,
      y: 0.25,
      role: 'encoder',
      moduleId: 'encoder-2',
    });
    expect(keys[0]?.matrix).toEqual({ row: 0, col: 0 });
  });

  it('deletes selected keys cleanly without mutating original array', () => {
    const keys = [makeKey({ id: 'key-0' }), makeKey({ id: 'key-1' }), makeKey({ id: 'key-2' })];
    const next = deleteKeys(keys, ['key-0', 'key-2']);
    expect(next.map((k) => k.id)).toEqual(['key-1']);
    expect(keys).toHaveLength(3);
  });

  it('moves selected keys with 4-decimal rounding and ignores NaN deltas', () => {
    const keys = [makeKey({ id: 'key-0', x: 0.1, y: 0.2 }), makeKey({ id: 'key-1', x: 5, y: 5 })];
    const moved = moveKeys(keys, ['key-0'], 0.2, -0.33333);
    expect(moved[0]).toMatchObject({ x: 0.3, y: -0.1333 });
    expect(moved[1]).toMatchObject({ x: 5, y: 5 });

    const nanSafe = moveKeys(keys, ['key-0'], Number.NaN, Number.POSITIVE_INFINITY);
    expect(nanSafe[0]).toMatchObject({ x: 0.1, y: 0.2 });
  });

  it('resizes rectangular keys in sync, clamps >= 0.5, and preserves L-shaped secondary rect', () => {
    const rectKey = makeKey({ id: 'key-0', w: 1, h: 1, w2: 1, h2: 1 });
    const isoEnter = makeKey({
      id: 'key-1',
      w: 1.25,
      h: 2,
      x2: -0.25,
      y2: 0,
      w2: 1.5,
      h2: 1,
    });

    const grown = resizeKeys([rectKey, isoEnter], ['key-0', 'key-1'], 0.5, 0.25);
    expect(grown[0]).toMatchObject({ w: 1.5, h: 1.25, w2: 1.5, h2: 1.25 });
    expect(grown[1]).toMatchObject({ w: 1.75, h: 2.25, x2: -0.25, y2: 0, w2: 1.5, h2: 1 });

    const clamped = resizeKeys([rectKey], ['key-0'], -10, -5);
    expect(clamped[0]).toMatchObject({ w: 0.5, h: 0.5, w2: 0.5, h2: 0.5 });

    const nanSafe = resizeKeys([rectKey], ['key-0'], Number.NaN, Number.NEGATIVE_INFINITY);
    expect(nanSafe[0]).toMatchObject({ w: 1, h: 1 });
  });

  it('patches batch properties, clamps align, trims/clears moduleId, and syncs rect w2/h2', () => {
    const keys = [
      makeKey({ id: 'key-0', moduleId: 'old-1' }),
      makeKey({ id: 'key-1', color: '#aaaaaa' }),
    ];

    const patched = patchKeys(keys, ['key-0', 'key-1'], {
      w: 2.25,
      rotationAngle: 15.123456,
      rotationX: 4,
      rotationY: 1,
      color: '#0284c7',
      defaultTextColor: '#ffffff',
      textColor: ['#fde047'],
      defaultTextSize: 4,
      textSize: [5],
      align: 99,
      profile: 'SA',
      stepped: true,
      nub: true,
      decal: true,
      ghost: true,
      role: 'blocker',
      stabilizer: '2.25u',
      moduleId: '   ',
    });

    for (const k of patched) {
      expect(k).toMatchObject({
        w: 2.25,
        w2: 2.25,
        rotationAngle: 15.1235,
        rotationX: 4,
        rotationY: 1,
        color: '#0284c7',
        defaultTextColor: '#ffffff',
        textColor: ['#fde047'],
        defaultTextSize: 4,
        textSize: [5],
        align: 7,
        profile: 'SA',
        stepped: true,
        nub: true,
        decal: true,
        ghost: true,
        role: 'blocker',
        stabilizer: '2.25u',
      });
      expect(k.moduleId).toBeUndefined();
    }

    const withModule = patchKeys(patched, ['key-0'], { moduleId: '  oled-1  ' });
    expect(withModule[0]?.moduleId).toBe('oled-1');
    expect(withModule[1]?.moduleId).toBeUndefined();
  });

  it('updates any of the 12 KLE legend slots immutably and ignores invalid indices', () => {
    const keys = [makeKey({ id: 'key-0' }), makeKey({ id: 'key-1' })];
    const updated = setKeyLabel(keys, ['key-0', 'key-1'], 11, 'Fn');
    expect(updated[0]?.labels[11]).toBe('Fn');
    expect(updated[1]?.labels[11]).toBe('Fn');
    expect(keys[0]?.labels[11]).toBe('');

    const outOfRange = setKeyLabel(keys, ['key-0'], 12, 'Bad');
    expect(outOfRange[0]?.labels).toEqual(createEmptyLabels());
    expect(cloneKey(keys[0] as PhysicalKey).id).toBe('key-0');
  });

  it('applies all 5 quick keycap shapes accurately', () => {
    const base = [makeKey({ id: 'key-0' })];

    expect(applyQuickKeyShape(base, ['key-0'], 'iso-enter')[0]).toMatchObject({
      w: 1.25,
      h: 2,
      x2: -0.25,
      y2: 0,
      w2: 1.5,
      h2: 1,
      stepped: false,
    });

    expect(applyQuickKeyShape(base, ['key-0'], 'stepped-caps')[0]).toMatchObject({
      w: 1.25,
      h: 1,
      w2: 1.75,
      h2: 1,
      stepped: true,
      stabilizer: 'none',
    });

    expect(applyQuickKeyShape(base, ['key-0'], 'space-625u')[0]).toMatchObject({
      w: 6.25,
      h: 1,
      w2: 6.25,
      h2: 1,
      stepped: false,
    });

    expect(applyQuickKeyShape(base, ['key-0'], 'space-7u')[0]).toMatchObject({
      w: 7,
      h: 1,
      w2: 7,
      h2: 1,
    });

    const reset = applyQuickKeyShape(
      applyQuickKeyShape(base, ['key-0'], 'iso-enter'),
      ['key-0'],
      'standard-1u',
    );
    expect(reset[0]).toMatchObject({ w: 1, h: 1, x2: 0, y2: 0, w2: 1, h2: 1, stepped: false });
  });
});

describe('layout-visuals', () => {
  it('computes keycap bevel shades and normalizes hex inputs', () => {
    expect(normalizeHexInput('#abc')).toBe('#aabbcc');
    expect(normalizeHexInput('not-a-hex', '#123456')).toBe('#123456');
    expect(shadeHexColor('#808080', 0.5)).toBe('#404040');
    const dark = getKeycapColors('#1e293b');
    const light = getKeycapColors('#f1f5f9');
    expect(dark.outer).not.toBe(dark.inner);
    expect(light.outer).not.toBe(light.inner);
  });

  it('detects secondary rects and marquee intersections including rotation', () => {
    const iso = makeKey({ id: 'iso', x: 1, y: 1, w: 1.25, h: 2, x2: -0.25, y2: 0, w2: 1.5, h2: 1 });
    expect(hasSecondaryRect(iso)).toBe(true);
    const rects = getKeyRectsPx(iso);
    expect(rects.secondary).toBeDefined();
    expect(
      keyIntersectsRectPx(iso, {
        x: 0.8 * KEY_UNIT_PX,
        y: 1.1 * KEY_UNIT_PX,
        width: 20,
        height: 20,
      }),
    ).toBe(true);
    expect(keyIntersectsRectPx(iso, { x: 500, y: 500, width: 20, height: 20 })).toBe(false);
  });

  it('computes legend positions, font sizes, and stabilizer spans', () => {
    const outer = { x: 0, y: 0, width: 52, height: 52 };
    const inner = { x: 5, y: 3, width: 42, height: 40 };
    expect(getLegendPosition(0, outer, inner).anchor).toBe('start');
    expect(getLegendPosition(4, outer, inner).anchor).toBe('middle');
    expect(getLegendPosition(10, outer, inner).isFront).toBe(true);
    expect(kleTextSizeToPx(3)).toBeGreaterThan(kleTextSizeToPx(1));
    expect(getStabilizerSpanU(7)).toBeCloseTo(6, 2);
    expect(getStabilizerSpanU(6.25)).toBeCloseTo(5.25, 2);
    expect(getStabilizerSpanU(2)).toBeCloseTo(1.25, 2);
  });
});
