import { describe, expect, it } from 'vitest';
import {
  KLE_LABEL_MAP,
  type KleLayout,
  KleParseError,
  parseKleRaw,
  serializeKleLayout,
  serializeKleToArray,
} from '../kle/index.js';
import { PRESETS } from '../presets/index.js';

function assertKleEquivalent(actual: KleLayout, expected: KleLayout): void {
  expect(actual.meta).toEqual(expected.meta);
  expect(actual.keys).toHaveLength(expected.keys.length);

  for (let i = 0; i < expected.keys.length; i++) {
    const a = actual.keys[i];
    const e = expected.keys[i];
    expect(a).toBeDefined();
    expect(e).toBeDefined();
    if (!a || !e) continue;

    expect(a.x).toBeCloseTo(e.x, 5);
    expect(a.y).toBeCloseTo(e.y, 5);
    expect(a.w).toBeCloseTo(e.w, 5);
    expect(a.h).toBeCloseTo(e.h, 5);
    expect(a.x2).toBeCloseTo(e.x2, 5);
    expect(a.y2).toBeCloseTo(e.y2, 5);
    expect(a.w2).toBeCloseTo(e.w2, 5);
    expect(a.h2).toBeCloseTo(e.h2, 5);
    expect(a.rotationAngle).toBeCloseTo(e.rotationAngle, 5);
    expect(a.rotationX).toBeCloseTo(e.rotationX, 5);
    expect(a.rotationY).toBeCloseTo(e.rotationY, 5);
    expect(a.color).toBe(e.color);
    expect(a.defaultTextColor).toBe(e.defaultTextColor);
    expect(a.defaultTextSize).toBeCloseTo(e.defaultTextSize, 5);
    expect(a.labels).toEqual(e.labels);
    expect(a.align).toBe(e.align);
    expect(a.profile).toBe(e.profile);
    expect(a.nub).toBe(e.nub);
    expect(a.stepped).toBe(e.stepped);
    expect(a.decal).toBe(e.decal);
    expect(a.ghost).toBe(e.ghost);

    for (let slot = 0; slot < 12; slot++) {
      const aColor = a.textColor[slot] ?? a.defaultTextColor;
      const eColor = e.textColor[slot] ?? e.defaultTextColor;
      if (e.labels[slot]) {
        expect(aColor).toBe(eColor);
      }
      const aSize = a.textSize[slot] ?? a.defaultTextSize;
      const eSize = e.textSize[slot] ?? e.defaultTextSize;
      if (e.labels[slot]) {
        expect(aSize).toBeCloseTo(eSize, 5);
      }
    }
  }
}

describe('KLE parser & serializer', () => {
  it('parses full JSON5 array with comments, trailing commas, and unquoted keys', () => {
    const json5 = `[
      // Layout header
      { name: 'Mini Pad', author: "Tester", backcolor: "#111111", pcb: true, plate: false, },
      [{ c: '#ff5500', t: '#ffffff' }, 'Esc', { w: 2 }, 'Space',],
      ['A', 'B', 'C'],
    ]`;

    const layout = parseKleRaw(json5);
    expect(layout.meta.name).toBe('Mini Pad');
    expect(layout.meta.author).toBe('Tester');
    expect(layout.meta.backcolor).toBe('#111111');
    expect(layout.meta.pcb).toBe(true);
    expect(layout.meta.plate).toBe(false);
    expect(layout.keys).toHaveLength(5);

    expect(layout.keys[0]).toMatchObject({ x: 0, y: 0, w: 1, h: 1, color: '#ff5500' });
    expect(layout.keys[1]).toMatchObject({ x: 1, y: 0, w: 2, h: 1, w2: 2, h2: 1 });
    expect(layout.keys[2]).toMatchObject({ x: 0, y: 1, w: 1, h: 1 });
  });

  it('parses raw KLE copy-paste without outer brackets (with and without metadata)', () => {
    const rawWithMeta = `{name:"Test", author:"Bob"},
["A","B"],
["C","D"]`;
    const withMeta = parseKleRaw(rawWithMeta);
    expect(withMeta.meta.name).toBe('Test');
    expect(withMeta.meta.author).toBe('Bob');
    expect(withMeta.keys.map((k) => k.labels[0])).toEqual(['A', 'B', 'C', 'D']);
    expect(withMeta.keys[2]).toMatchObject({ x: 0, y: 1 });

    const rawRowsOnly = `["Esc","1"],
["Tab","Q"]`;
    const rowsOnly = parseKleRaw(rawRowsOnly);
    expect(rowsOnly.meta.name).toBe('');
    expect(rowsOnly.keys).toHaveLength(4);
    expect(rowsOnly.keys[2]).toMatchObject({ x: 0, y: 1 });
    expect(rowsOnly.keys[3]).toMatchObject({ x: 1, y: 1 });
  });

  it('correctly handles rx and ry rotation cluster resets and relative x/y offsets', () => {
    const kle = [
      [{ r: 15, rx: 3, ry: 2 }, 'L1', 'L2'],
      ['L3'],
      [{ r: -15, rx: 10, ry: 1, x: 0.5, y: -0.5 }, 'R1'],
      ['R2'],
    ];

    const layout = parseKleRaw(kle);
    expect(layout.keys).toHaveLength(5);

    expect(layout.keys[0]).toMatchObject({
      x: 3,
      y: 2,
      rotationAngle: 15,
      rotationX: 3,
      rotationY: 2,
    });
    expect(layout.keys[1]).toMatchObject({ x: 4, y: 2 });
    // Row 1 resets x to rotationX = 3 and increments y to 3
    expect(layout.keys[2]).toMatchObject({ x: 3, y: 3, rotationX: 3, rotationY: 2 });
    // New rx/ry resets origin to (10, 1), then adds (0.5, -0.5) => (10.5, 0.5)
    expect(layout.keys[3]).toMatchObject({
      x: 10.5,
      y: 0.5,
      rotationAngle: -15,
      rotationX: 10,
      rotationY: 1,
    });
    // Next row resets x to rotationX = 10 and increments y to 1.5
    expect(layout.keys[4]).toMatchObject({
      x: 10,
      y: 1.5,
      rotationAngle: -15,
      rotationX: 10,
      rotationY: 1,
    });
  });

  it('parses ISO Enter L-shape, stepped Caps Lock, homing nub, decal, and ghost flags', () => {
    const layout = parseKleRaw([
      [
        { l: true, w: 1.25, w2: 1.75 },
        'Caps',
        { n: true },
        'F',
        { d: true },
        'Logo',
        { g: true },
        'Ghost',
        { x: 0.25, w: 1.25, h: 2, w2: 1.5, h2: 1, x2: -0.25 },
        'Enter',
      ],
    ]);

    expect(layout.keys[0]).toMatchObject({
      stepped: true,
      w: 1.25,
      h: 1,
      w2: 1.75,
      h2: 1,
      x2: 0,
      y2: 0,
    });
    expect(layout.keys[1]).toMatchObject({ nub: true, stepped: false });
    expect(layout.keys[2]).toMatchObject({ decal: true, nub: false });
    expect(layout.keys[3]).toMatchObject({ ghost: true, decal: false });
    expect(layout.keys[4]).toMatchObject({
      w: 1.25,
      h: 2,
      w2: 1.5,
      h2: 1,
      x2: -0.25,
      y2: 0,
      ghost: false,
    });
  });

  it('maps legends accurately across all 8 alignment modes (0..7)', () => {
    expect(KLE_LABEL_MAP).toHaveLength(8);
    // Align 0 maps all 12 positions uniquely
    const align0 = parseKleRaw([[{ a: 0 }, '0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11']]);
    expect(align0.keys[0]?.labels).toEqual([
      '0',
      '8',
      '2',
      '6',
      '9',
      '7',
      '1',
      '10',
      '3',
      '4',
      '11',
      '5',
    ]);

    // Align 1: center x => TL->TC(1), BL->BC(7), ML->MC(4), FL->9, FR->11
    const align1 = parseKleRaw([[{ a: 1 }, 'T\nB\n\n\nFL\nFR\nM']]);
    expect(align1.keys[0]?.labels[1]).toBe('T');
    expect(align1.keys[0]?.labels[7]).toBe('B');
    expect(align1.keys[0]?.labels[9]).toBe('FL');
    expect(align1.keys[0]?.labels[11]).toBe('FR');
    expect(align1.keys[0]?.labels[4]).toBe('M');

    // Align 2: center y => ML(3), MR(5), FL(9), FR(11), MC(4 at index 8)
    const align2 = parseKleRaw([[{ a: 2 }, 'ML\n\nMR\n\nFL\nFR\n\n\nMC']]);
    expect(align2.keys[0]?.labels[3]).toBe('ML');
    expect(align2.keys[0]?.labels[5]).toBe('MR');
    expect(align2.keys[0]?.labels[9]).toBe('FL');
    expect(align2.keys[0]?.labels[11]).toBe('FR');
    expect(align2.keys[0]?.labels[4]).toBe('MC');

    // Align 3: center x & y => MC(4), FL(9), FR(11)
    const align3 = parseKleRaw([[{ a: 3 }, 'MC\n\n\n\nFL\nFR']]);
    expect(align3.keys[0]?.labels[4]).toBe('MC');
    expect(align3.keys[0]?.labels[9]).toBe('FL');
    expect(align3.keys[0]?.labels[11]).toBe('FR');

    // Align 4 (default): TL(0), BL(6), TR(2), BR(8), FC(10)
    const align4 = parseKleRaw([['TL\nBL\nTR\nBR\nFC']]);
    expect(align4.keys[0]?.labels[0]).toBe('TL');
    expect(align4.keys[0]?.labels[6]).toBe('BL');
    expect(align4.keys[0]?.labels[2]).toBe('TR');
    expect(align4.keys[0]?.labels[8]).toBe('BR');
    expect(align4.keys[0]?.labels[10]).toBe('FC');

    // Align 5: center front & x => TC(1), BC(7), FC(10), MC(4)
    const align5 = parseKleRaw([[{ a: 5 }, 'TC\nBC\n\n\nFC\n\nMC']]);
    expect(align5.keys[0]?.labels[1]).toBe('TC');
    expect(align5.keys[0]?.labels[7]).toBe('BC');
    expect(align5.keys[0]?.labels[10]).toBe('FC');
    expect(align5.keys[0]?.labels[4]).toBe('MC');

    // Align 6: center front & y => ML(3), MR(5), FC(10), MC(4)
    const align6 = parseKleRaw([[{ a: 6 }, 'ML\n\nMR\n\nFC\n\n\n\nMC']]);
    expect(align6.keys[0]?.labels[3]).toBe('ML');
    expect(align6.keys[0]?.labels[5]).toBe('MR');
    expect(align6.keys[0]?.labels[10]).toBe('FC');
    expect(align6.keys[0]?.labels[4]).toBe('MC');

    // Align 7: center front & x & y => MC(4), FC(10)
    const align7 = parseKleRaw([[{ a: 7 }, 'MC\n\n\n\nFC']]);
    expect(align7.keys[0]?.labels[4]).toBe('MC');
    expect(align7.keys[0]?.labels[10]).toBe('FC');
  });

  it('parses and resets per-legend text colors (t) and text sizes (f, f2, fa)', () => {
    const layout = parseKleRaw([
      [
        { t: '#111111\n#222222\n\n#333333', f: 4, fa: [0, 2, 0, 2] },
        '!\n1\n\n§',
        { t: '\n#ff0000', f2: 5 },
        '@\n2',
        { t: '#000000', f: 3 },
        'A\nB',
      ],
    ]);

    const k0 = layout.keys[0];
    expect(k0?.defaultTextColor).toBe('#111111');
    expect(k0?.textColor[6]).toBe('#222222');
    expect(k0?.textColor[8]).toBe('#333333');
    expect(k0?.defaultTextSize).toBe(4);
    expect(k0?.textSize[0]).toBeUndefined();
    expect(k0?.textSize[6]).toBe(2);
    expect(k0?.textSize[8]).toBe(2);

    const k1 = layout.keys[1];
    // t started with "\n" so defaultTextColor stays #111111
    expect(k1?.defaultTextColor).toBe('#111111');
    expect(k1?.textColor[6]).toBe('#ff0000');
    expect(k1?.textSize[6]).toBe(5);

    const k2 = layout.keys[2];
    // t and f reset overrides back to defaults
    expect(k2?.defaultTextColor).toBe('#000000');
    expect(k2?.textColor).toEqual([]);
    expect(k2?.defaultTextSize).toBe(3);
    expect(k2?.textSize).toEqual([]);
  });

  it('throws descriptive KleParseError on malformed or invalid inputs', () => {
    expect(() => parseKleRaw('')).toThrow(KleParseError);
    expect(() => parseKleRaw('   \n  ')).toThrow(KleParseError);
    expect(() => parseKleRaw('{invalid: [}')).toThrow(KleParseError);
    expect(() => parseKleRaw('123')).toThrow(KleParseError);
    expect(() => parseKleRaw('["Esc"]')).toThrow(KleParseError);
    expect(() => parseKleRaw('[[123]]')).toThrow(KleParseError);
    expect(() => parseKleRaw('[{"name":"ok"}, {"bad":"notARow"}]')).toThrow(KleParseError);
    expect(() => parseKleRaw('[[{w: 0}, "A"]]')).toThrow(KleParseError);
    expect(() => parseKleRaw('[[{a: 9}, "A"]]')).toThrow(KleParseError);
  });

  it('round-trips complex rotated ergonomic clusters, multi-color, and multi-size keys', () => {
    const complex = parseKleRaw([
      { name: 'Complex Ergo', author: 'KeyForge', backcolor: '#20242a', switchMount: 'mx' },
      [
        { c: '#334155', t: '#f8fafc\n#38bdf8', f: 4, fa: [0, 2], a: 4 },
        '!\n1',
        { a: 7, t: '#fbbf24', f: 5 },
        'Fn',
      ],
      [{ r: 12, rx: 4, ry: 2, a: 4, c: '#cbd5e1', t: '#0f172a', f: 3 }, 'Q', { w: 1.5 }, 'Tab'],
      [{ r: -12, rx: 9, ry: 2, x: 0.5 }, 'P', { l: true, w: 1.25, w2: 1.75 }, 'Step'],
      [{ r: 0, rx: 0, ry: 0, x: 13.75, y: 1, w: 1.25, h: 2, w2: 1.5, h2: 1, x2: -0.25 }, 'Enter'],
    ]);

    const jsonText = serializeKleLayout(complex, { pretty: true });
    const reparsedJson = parseKleRaw(jsonText);
    assertKleEquivalent(reparsedJson, complex);

    const rawText = serializeKleLayout(complex, { rawDataFormat: true, pretty: true });
    expect(rawText.startsWith('[')).toBe(false);
    const reparsedRaw = parseKleRaw(rawText);
    assertKleEquivalent(reparsedRaw, complex);

    const arr = serializeKleToArray(complex, { includeMetadata: false });
    expect(Array.isArray(arr[0])).toBe(true);
  });

  it('preserves primary-slot f size when f2 is set on centered alignment (a=7)', () => {
    const layout = parseKleRaw([[{ a: 7, f: 5, f2: 2 }, 'MC\n\n\n\nFC']]);
    const key = layout.keys[0];
    expect(key?.labels[4]).toBe('MC');
    expect(key?.labels[10]).toBe('FC');
    expect(key?.defaultTextSize).toBe(5);
    expect(key?.textSize[4]).toBeUndefined();
    expect(key?.textSize[10]).toBe(2);
  });

  it('preserves custom primary-slot textColor override across KLE round-trip', () => {
    const layout = parseKleRaw([['!\n1']]);
    const key = layout.keys[0];
    expect(key).toBeDefined();
    if (!key) return;
    key.defaultTextColor = '#000000';
    key.textColor = ['#ff0000'];

    const reparsed = parseKleRaw(serializeKleLayout(layout));
    const reparsedKey = reparsed.keys[0];
    expect(reparsedKey).toBeDefined();
    // Slot 0 effective color must remain #ff0000 and slot 6 must remain #000000
    expect(reparsedKey?.textColor[0] ?? reparsedKey?.defaultTextColor).toBe('#ff0000');
    expect(reparsedKey?.textColor[6] ?? reparsedKey?.defaultTextColor).toBe('#000000');
  });

  it('round-trips all 8 preset layouts identically through KLE serialization', () => {
    for (const preset of PRESETS) {
      const serialized = serializeKleLayout(preset.layout);
      const reparsed = parseKleRaw(serialized);
      assertKleEquivalent(reparsed, preset.layout);

      const serializedRaw = serializeKleLayout(preset.layout, {
        rawDataFormat: true,
        pretty: false,
      });
      const reparsedRaw = parseKleRaw(serializedRaw);
      assertKleEquivalent(reparsedRaw, preset.layout);
    }
  });
});
