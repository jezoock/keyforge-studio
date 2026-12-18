import { describe, expect, it } from 'vitest';
import {
  createRectPolygon,
  isSimplePolygon,
  minDistanceBetweenPolygons,
  offsetPolygonOutward,
  polygonBounds,
  polygonsIntersect,
} from '../geometry/polygon-2d.js';
import {
  generateDisplayBezelCutout,
  generateDisplayPlateCutouts,
  generateEncoderBezelCutout,
  generateEncoderPlateCutouts,
  generatePimoroniMountingHoles,
  generateSwitchCutouts,
  generateTrackballBezelCutouts,
  generateTrackballPlateCutouts,
  generateTrackpadBezelCutout,
  generateTrackpadPlateCutouts,
} from '../index.js';

describe('switch & stabilizer cutouts', () => {
  it('generates exact nominal dimensions for MX, MX tabs, Choc v1, and Choc v2', () => {
    const mx = generateSwitchCutouts({
      keyId: 'k1',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: null,
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    expect(mx).toHaveLength(1);
    const mxBox = polygonBounds(mx[0]?.polygon ?? []);
    expect(mxBox.widthMm).toBeCloseTo(14.0, 4);
    expect(mxBox.heightMm).toBeCloseTo(14.0, 4);
    expect(isSimplePolygon(mx[0]?.polygon ?? [])).toBe(true);

    const mxTabs = generateSwitchCutouts({
      keyId: 'k2',
      center: { x: 10, y: -5 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm-tabs',
      stabilizer: null,
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    expect(mxTabs).toHaveLength(1);
    expect(mxTabs[0]?.polygon).toHaveLength(20);
    const tabsBox = polygonBounds(mxTabs[0]?.polygon ?? []);
    expect(tabsBox.widthMm).toBeCloseTo(15.6, 4);
    expect(tabsBox.heightMm).toBeCloseTo(14.0, 4);
    expect(isSimplePolygon(mxTabs[0]?.polygon ?? [])).toBe(true);

    const choc1 = generateSwitchCutouts({
      keyId: 'k3',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'choc-v1',
      stabilizer: null,
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    const c1Box = polygonBounds(choc1[0]?.polygon ?? []);
    expect(c1Box.widthMm).toBeCloseTo(13.8, 4);
    expect(c1Box.heightMm).toBeCloseTo(13.8, 4);

    const choc2 = generateSwitchCutouts({
      keyId: 'k4',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'choc-v2',
      stabilizer: null,
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    const c2Box = polygonBounds(choc2[0]?.polygon ?? []);
    expect(c2Box.widthMm).toBeCloseTo(14.0, 4);
    expect(c2Box.heightMm).toBeCloseTo(14.0, 4);
  });

  it('applies positive and negative kerf compensation accurately', () => {
    const outer = createRectPolygon(0, 0, 100, 50);
    const expandedOuter = offsetPolygonOutward(outer, 0.2 / 2);
    const outerBox = polygonBounds(expandedOuter);
    expect(outerBox.widthMm).toBeCloseTo(100.2, 4);
    expect(outerBox.heightMm).toBeCloseTo(50.2, 4);

    const laserCut = generateSwitchCutouts({
      keyId: 'laser',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: null,
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0.2,
    });
    const laserBox = polygonBounds(laserCut[0]?.polygon ?? []);
    expect(laserBox.widthMm).toBeCloseTo(13.8, 4);
    expect(laserBox.heightMm).toBeCloseTo(13.8, 4);

    const fdmCut = generateSwitchCutouts({
      keyId: 'fdm',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: null,
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: -0.2,
    });
    const fdmBox = polygonBounds(fdmCut[0]?.polygon ?? []);
    expect(fdmBox.widthMm).toBeCloseTo(14.2, 4);
    expect(fdmBox.heightMm).toBeCloseTo(14.2, 4);
  });

  it('keeps mx-14mm-tabs and cherry-pcb 2u merged polygons simple across extreme kerf ±0.5 mm', () => {
    for (const kerf of [-0.5, -0.2, 0, 0.2, 0.5]) {
      for (const std of ['mx-14mm', 'mx-14mm-tabs'] as const) {
        const merged = generateSwitchCutouts({
          keyId: `k-${std}-${kerf}`,
          center: { x: 0, y: 0 },
          rotationAngleDeg: 0,
          cutoutStandard: std,
          stabilizer: { size: 2, orientation: 'horizontal' },
          stabilizerType: 'cherry-pcb',
          kerfCompensationMm: kerf,
        });
        expect(merged).toHaveLength(1);
        expect(isSimplePolygon(merged[0]?.polygon ?? [])).toBe(true);
      }
    }
  });

  it('generates disjoint stabilizer cutouts for 6u/6.25u/7u, cherry-plate, costar, and choc', () => {
    const pcb625 = generateSwitchCutouts({
      keyId: 'space',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: { size: 6.25, orientation: 'horizontal' },
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    expect(pcb625).toHaveLength(3);
    const stabABox = polygonBounds(pcb625[1]?.polygon ?? []);
    const stabBBox = polygonBounds(pcb625[2]?.polygon ?? []);
    const centerDist = (stabBBox.minX + stabBBox.maxX) / 2 - (stabABox.minX + stabABox.maxX) / 2;
    expect(centerDist).toBeCloseTo(100.0, 3);
    expect(stabABox.widthMm).toBeCloseTo(6.75, 3);
    expect(stabABox.heightMm).toBeCloseTo(15.0, 3);
    expect(polygonsIntersect(pcb625[0]?.polygon ?? [], pcb625[1]?.polygon ?? [])).toBe(false);
    expect(polygonsIntersect(pcb625[1]?.polygon ?? [], pcb625[2]?.polygon ?? [])).toBe(false);

    const plate2u = generateSwitchCutouts({
      keyId: 'enter',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: { size: 2, orientation: 'horizontal' },
      stabilizerType: 'cherry-plate',
      kerfCompensationMm: 0,
    });
    expect(plate2u).toHaveLength(3);
    const bridge = minDistanceBetweenPolygons(plate2u[0]?.polygon ?? [], plate2u[1]?.polygon ?? []);
    expect(bridge).toBeGreaterThan(1.5);
    expect(bridge).toBeLessThan(1.8);

    const costar2u = generateSwitchCutouts({
      keyId: 'bs',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: { size: 2, orientation: 'horizontal' },
      stabilizerType: 'costar',
      kerfCompensationMm: 0,
    });
    expect(costar2u).toHaveLength(3);
    const costarBox = polygonBounds(costar2u[1]?.polygon ?? []);
    expect(costarBox.widthMm).toBeCloseTo(3.3, 3);
    expect(costarBox.heightMm).toBeCloseTo(14.0, 3);
    expect(polygonsIntersect(costar2u[0]?.polygon ?? [], costar2u[1]?.polygon ?? [])).toBe(false);

    const choc2u = generateSwitchCutouts({
      keyId: 'choc-space',
      center: { x: 0, y: 0 },
      rotationAngleDeg: 0,
      cutoutStandard: 'choc-v1',
      stabilizer: { size: 2, orientation: 'horizontal' },
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    expect(choc2u).toHaveLength(3);
    const chocStabBoxA = polygonBounds(choc2u[1]?.polygon ?? []);
    const chocStabBoxB = polygonBounds(choc2u[2]?.polygon ?? []);
    expect(
      (chocStabBoxB.minX + chocStabBoxB.maxX) / 2 - (chocStabBoxA.minX + chocStabBoxA.maxX) / 2,
    ).toBeCloseTo(24.0, 3);
    expect(polygonsIntersect(choc2u[0]?.polygon ?? [], choc2u[1]?.polygon ?? [])).toBe(false);
  });

  it('rotates vertical stabilizers (ISO Enter) and arbitrary KLE angles accurately', () => {
    const isoEnter = generateSwitchCutouts({
      keyId: 'iso-enter',
      center: { x: 100, y: 50 },
      rotationAngleDeg: 0,
      cutoutStandard: 'mx-14mm',
      stabilizer: { size: 2, orientation: 'vertical' },
      stabilizerType: 'cherry-pcb',
      kerfCompensationMm: 0,
    });
    expect(isoEnter).toHaveLength(1);
    const box = polygonBounds(isoEnter[0]?.polygon ?? []);
    expect(box.heightMm).toBeGreaterThan(box.widthMm * 1.8);

    const angled = generateSwitchCutouts({
      keyId: 'rot',
      center: { x: 40, y: 40 },
      rotationAngleDeg: 15,
      cutoutStandard: 'mx-14mm',
      stabilizer: { size: 6.25, orientation: 'horizontal' },
      stabilizerType: 'cherry-plate',
      kerfCompensationMm: 0,
    });
    expect(angled).toHaveLength(3);
    for (const c of angled) {
      expect(isSimplePolygon(c.polygon)).toBe(true);
    }
    expect(polygonsIntersect(angled[0]?.polygon ?? [], angled[1]?.polygon ?? [])).toBe(false);
    expect(polygonsIntersect(angled[0]?.polygon ?? [], angled[2]?.polygon ?? [])).toBe(false);
  });
});

describe('peripheral cutouts', () => {
  it('generates EC11 encoder switch cutout and Ø19 mm bezel window', () => {
    const plate = generateEncoderPlateCutouts('e1', { x: 50, y: 50 }, 0, 0);
    expect(plate.primary).toHaveLength(1);
    const pBox = polygonBounds(plate.primary[0]?.polygon ?? []);
    expect(pBox.widthMm).toBeCloseTo(14.0, 3);
    expect(pBox.heightMm).toBeCloseTo(14.0, 3);

    const bezel = generateEncoderBezelCutout('e1', { x: 50, y: 50 }, 0);
    expect(bezel.circle?.radius).toBeCloseTo(9.5, 4);
  });

  it('generates OLED cutouts for ssd1306-091, ssd1306-096, and nice-view', () => {
    for (const [model, expW, expH] of [
      ['ssd1306-091', 38.4, 12.4],
      ['ssd1306-096', 27.7, 28.2],
      ['nice-view', 36.4, 14.4],
    ] as const) {
      const bundle = generateDisplayPlateCutouts('d1', model, { x: 0, y: 0 }, 0, 0, true);
      expect(bundle.primary).toHaveLength(1);
      const box = polygonBounds(bundle.primary[0]?.polygon ?? []);
      expect(box.widthMm).toBeCloseTo(expW, 3);
      expect(box.heightMm).toBeCloseTo(expH, 3);
      expect(bundle.secondary).toHaveLength(4);
      for (const hole of bundle.secondary) {
        expect(hole.circle?.radius).toBeCloseTo(1.1, 3);
        expect(polygonsIntersect(bundle.primary[0]?.polygon ?? [], hole.polygon)).toBe(false);
      }

      const bezel = generateDisplayBezelCutout('d1', model, { x: 0, y: 0 }, 0, 0);
      expect(isSimplePolygon(bezel.polygon)).toBe(true);
    }
  });

  it('generates trackpad cutouts and non-overlapping FFC slots for Azoteq & Cirque', () => {
    for (const model of [
      'azoteq-tps43',
      'azoteq-tps65',
      'cirque-23',
      'cirque-35',
      'cirque-40',
    ] as const) {
      const bundle = generateTrackpadPlateCutouts('tp1', model, { x: 0, y: 0 }, 0, 0, true);
      expect(bundle.primary).toHaveLength(1);
      expect(bundle.ffcCandidates).toHaveLength(4);
      for (const ffc of bundle.ffcCandidates ?? []) {
        expect(polygonsIntersect(bundle.primary[0]?.polygon ?? [], ffc.polygon)).toBe(false);
      }
      if (model.startsWith('cirque-')) {
        expect(bundle.primary[0]?.circle).toBeDefined();
      }
      const bezel = generateTrackpadBezelCutout('tp1', model, { x: 0, y: 0 }, 0, 0);
      expect(isSimplePolygon(bezel.polygon)).toBe(true);
    }

    const tps43 = generateTrackpadPlateCutouts('tps43', 'azoteq-tps43', { x: 0, y: 0 }, 0, 0, true);
    const tps43Box = polygonBounds(tps43.primary[0]?.polygon ?? []);
    expect(tps43Box.widthMm).toBeCloseTo(43.4, 2);
    expect(tps43Box.heightMm).toBeCloseTo(40.4, 2);

    const cirque35 = generateTrackpadPlateCutouts('c35', 'cirque-35', { x: 0, y: 0 }, 0, 0, true);
    expect(cirque35.primary[0]?.circle?.radius).toBeCloseTo(17.7, 3);
  });

  it('generates PMW3360/3389 radial sockets and Pimoroni I2C breakout cutouts cleanly', () => {
    for (const [model, ballMm] of [
      ['pmw3360-25', 25],
      ['pmw3360-34', 34],
      ['pmw3360-38', 38],
      ['pmw3389-34', 34],
    ] as const) {
      const bundle = generateTrackballPlateCutouts('tb1', model, { x: 0, y: 0 }, 0, 0, true);
      expect(bundle.primary[0]?.circle?.radius).toBeCloseTo((ballMm + 4.0) / 2, 3);
      expect(bundle.secondary).toHaveLength(4);
      for (const hole of bundle.secondary) {
        expect(hole.circle?.radius).toBeCloseTo(1.35, 3);
        expect(polygonsIntersect(bundle.primary[0]?.polygon ?? [], hole.polygon)).toBe(false);
      }
      const bezel = generateTrackballBezelCutouts('tb1', model, { x: 0, y: 0 }, 0, 0);
      expect(bezel.window.circle?.radius).toBeCloseTo((ballMm + 1.2) / 2, 3);
    }

    const pimoroni = generateTrackballPlateCutouts(
      'pm',
      'pimoroni-i2c',
      { x: 0, y: 0 },
      0,
      0,
      true,
    );
    const pmBox = polygonBounds(pimoroni.primary[0]?.polygon ?? []);
    expect(pmBox.widthMm).toBeCloseTo(25.4, 2);
    expect(pmBox.heightMm).toBeCloseTo(22.4, 2);
    expect(pimoroni.secondary).toHaveLength(0);

    const pimBezel = generateTrackballBezelCutouts('pm', 'pimoroni-i2c', { x: 0, y: 0 }, 0, 0);
    expect(pimBezel.window.circle?.radius).toBeCloseTo(6.0, 3);
    expect(pimBezel.mountingHoles).toHaveLength(4);
    for (const h of pimBezel.mountingHoles) {
      expect(polygonsIntersect(pimBezel.window.polygon, h.polygon)).toBe(false);
    }

    const btmHoles = generatePimoroniMountingHoles('btm', { x: 0, y: 0 }, 0);
    expect(btmHoles).toHaveLength(4);
  });
});
