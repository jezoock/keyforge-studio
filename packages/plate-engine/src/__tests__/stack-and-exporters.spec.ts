import {
  ansi60Preset,
  createDefaultProject,
  cyberdeck65Rpi5Preset,
  type KeyboardProject,
  macropad3x3EncoderPreset,
  PRESETS,
} from '@keyforge/core-model';
import { describe, expect, it } from 'vitest';
import {
  exportPlateLayerToDxf,
  exportPlateLayerToStl,
  exportPlateLayerToSvg,
  generatePlateStack,
  isSimplePolygon,
  polygonBounds,
  polygonContainsPolygon,
  polygonsIntersect,
  validateWatertightStl,
} from '../index.js';
import type { PlateLayer } from '../types.js';

function assertLayerGeometryClean(layer: PlateLayer, context: string): void {
  expect(layer.bounds.minX, `${context} minX`).toBeCloseTo(0, 4);
  expect(layer.bounds.minY, `${context} minY`).toBeCloseTo(0, 4);
  expect(layer.widthMm, `${context} width`).toBeGreaterThan(0);
  expect(layer.heightMm, `${context} height`).toBeGreaterThan(0);
  expect(isSimplePolygon(layer.outerContour), `${context} outer simple`).toBe(true);

  for (const cutout of layer.cutouts) {
    expect(isSimplePolygon(cutout.polygon), `${context} cutout ${cutout.id} simple`).toBe(true);
    expect(
      polygonContainsPolygon(layer.outerContour, cutout.polygon, 0.2),
      `${context} cutout ${cutout.id} inside outer`,
    ).toBe(true);
  }

  for (let i = 0; i < layer.cutouts.length; i++) {
    for (let j = i + 1; j < layer.cutouts.length; j++) {
      const a = layer.cutouts[i];
      const b = layer.cutouts[j];
      if (!a || !b) continue;
      expect(
        polygonsIntersect(a.polygon, b.polygon),
        `${context} cutout overlap: ${a.id} vs ${b.id}`,
      ).toBe(false);
    }
  }
}

function assertExportsValid(layer: PlateLayer, context: string): void {
  // SVG laser mode
  const svgLaser = exportPlateLayerToSvg(layer, { mode: 'laser', includeDimensions: true });
  expect(svgLaser).toContain(`width="${Number((layer.widthMm + 28).toFixed(4))}mm"`);
  expect(svgLaser).toContain('viewBox=');
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgLaser, 'image/svg+xml');
  expect(doc.querySelector('parsererror'), `${context} SVG XML parse error`).toBeNull();
  expect(doc.querySelector('#layer-outline')).not.toBeNull();
  expect(doc.querySelector('#layer-dimensions')).not.toBeNull();

  // SVG preview mode
  const svgPreview = exportPlateLayerToSvg(layer, { mode: 'preview' });
  const previewDoc = parser.parseFromString(svgPreview, 'image/svg+xml');
  expect(
    previewDoc.querySelector('parsererror'),
    `${context} SVG preview XML parse error`,
  ).toBeNull();
  expect(previewDoc.querySelector('#preview-fill')?.getAttribute('fill-rule')).toBe('evenodd');

  // DXF R2000
  const dxf = exportPlateLayerToDxf(layer);
  expect(dxf).toContain('AC1015');
  expect(dxf).toContain('$INSUNITS\n70\n4');
  expect(dxf).toContain('$MEASUREMENT\n70\n1');
  expect(dxf).toContain('LWPOLYLINE');
  expect(dxf).toContain('0\nEOF\n');
  if (layer.cutouts.some((c) => c.circle !== undefined)) {
    expect(dxf).toContain('\nCIRCLE\n');
  }

  // Watertight Binary STL
  const stl = exportPlateLayerToStl(layer);
  const report = validateWatertightStl(stl);
  expect(report.isValid, `${context} STL valid: ${report.errors.join('; ')}`).toBe(true);
  expect(report.openEdges, `${context} STL openEdges`).toBe(0);
  expect(report.nonManifoldEdges, `${context} STL nonManifoldEdges`).toBe(0);
  expect(report.invertedEdges, `${context} STL invertedEdges`).toBe(0);
  expect(report.isWatertight, `${context} STL watertight: ${report.errors.join('; ')}`).toBe(true);
  expect(report.signedVolumeMm3, `${context} STL volume > 0`).toBeGreaterThan(0);

  const expectedVolume = layer.areaMm2 * layer.thicknessMm;
  const relErr = Math.abs(report.signedVolumeMm3 - expectedVolume) / expectedVolume;
  expect(
    relErr,
    `${context} STL volume ${report.signedVolumeMm3.toFixed(2)} vs expected ${expectedVolume.toFixed(2)}`,
  ).toBeLessThan(0.01);
}

describe('generatePlateStack & exporters across all 8 presets', () => {
  for (const preset of PRESETS) {
    it(`generates valid, non-overlapping layers and watertight STLs for preset "${preset.id}"`, () => {
      const result = generatePlateStack(preset);
      expect(result.layers.map((l) => l.id)).toEqual([
        'switch-plate',
        'top-bezel',
        'middle-spacer',
        'bottom-plate',
        'plate-foam',
        'case-foam',
      ]);
      expect(result.summary.layerCount).toBe(6);
      expect(result.summary.switchCutouts).toBeGreaterThan(0);
      expect(result.summary.totalThicknessMm).toBeGreaterThan(0);

      for (const layer of result.layers) {
        const ctx = `${preset.id}:${layer.id}`;
        assertLayerGeometryClean(layer, ctx);
        assertExportsValid(layer, ctx);
      }
    });
  }
});

describe('feature variations & edge cases', () => {
  it('supports DXF Y-up non-mirrored coordinates (Esc near maxY, Spacebar near minY)', () => {
    const result = generatePlateStack(ansi60Preset);
    const switchPlate = result.layers.find((l) => l.id === 'switch-plate');
    expect(switchPlate).toBeDefined();
    if (!switchPlate) return;

    const escKey = ansi60Preset.layout.keys.find((k) => k.labels[0] === 'Esc');
    const spaceKey = ansi60Preset.layout.keys.find((k) => k.w === 6.25);
    expect(escKey).toBeDefined();
    expect(spaceKey).toBeDefined();

    const escCutout = switchPlate.cutouts.find((c) => c.keyId === escKey?.id);
    const spaceCutout = switchPlate.cutouts.find(
      (c) => c.keyId === spaceKey?.id && c.kind === 'switch',
    );
    expect(escCutout).toBeDefined();
    expect(spaceCutout).toBeDefined();

    const escBox = polygonBounds(escCutout?.polygon ?? []);
    const spaceBox = polygonBounds(spaceCutout?.polygon ?? []);
    // Internal space is Y-down: Esc < Spacebar.
    expect(escBox.minY).toBeLessThan(spaceBox.minY);

    const dxf = exportPlateLayerToDxf(switchPlate);
    const lines = dxf.split('\n');
    const switchYCoords: number[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === 'LWPOLYLINE') {
        let layerName = '';
        for (let j = i + 1; j < Math.min(lines.length, i + 20); j += 2) {
          if (lines[j] === '8') {
            layerName = lines[j + 1] ?? '';
            break;
          }
        }
        if (layerName === 'SWITCHES') {
          for (let j = i + 1; j < lines.length; j += 2) {
            if (lines[j] === '0') break;
            if (lines[j] === '20') {
              switchYCoords.push(Number(lines[j + 1]));
            }
          }
        }
      }
    }
    const maxDxfY = Math.max(...switchYCoords);
    const minDxfY = Math.min(...switchYCoords);
    // In Y-up DXF space, Esc sits near maxY and Spacebar sits near minY.
    expect(maxDxfY).toBeCloseTo(switchPlate.heightMm - escBox.minY, 2);
    expect(minDxfY).toBeCloseTo(switchPlate.heightMm - spaceBox.maxY, 2);
    expect(maxDxfY).toBeGreaterThan(switchPlate.heightMm * 0.75);
    expect(minDxfY).toBeLessThan(switchPlate.heightMm * 0.25);
  });

  it('generates gasket tabs, sandwich SBC rear-bay spacers, SBC bottom holes, and relief cuts cleanly', () => {
    // 1. Cyberdeck 65% switched to sandwich mount with RPi 5 rear bay + acoustic relief cuts.
    const sandwichDeck: KeyboardProject = structuredClone(cyberdeck65Rpi5Preset);
    sandwichDeck.plate.mountStyle = 'sandwich';
    sandwichDeck.plate.acousticReliefCuts = true;
    const deckResult = generatePlateStack(sandwichDeck);

    const switchPlate = deckResult.layers.find((l) => l.id === 'switch-plate');
    const spacer = deckResult.layers.find((l) => l.id === 'middle-spacer');
    const bottom = deckResult.layers.find((l) => l.id === 'bottom-plate');
    expect(switchPlate?.cutouts.some((c) => c.kind === 'relief-cut')).toBe(true);
    expect(spacer?.recommended).toBe(true);
    expect(spacer?.quantity).toBeGreaterThanOrEqual(10);
    expect(spacer?.cutouts.some((c) => c.kind === 'io-slot')).toBe(true);
    expect(bottom?.cutouts.filter((c) => c.kind === 'sbc-mounting-hole')).toHaveLength(4);
    expect(deckResult.warnings.some((w) => w.code === 'sbc-rear-bay-expanded')).toBe(true);

    for (const layer of deckResult.layers) {
      assertLayerGeometryClean(layer, `sandwich-deck:${layer.id}`);
      assertExportsValid(layer, `sandwich-deck:${layer.id}`);
    }

    // 2. Kerf compensation expands outer contour and shrinks inner switch cutouts.
    const noKerf = generatePlateStack(ansi60Preset);
    const kerfProject = structuredClone(ansi60Preset);
    kerfProject.plate.kerfCompensationMm = 0.2;
    const withKerf = generatePlateStack(kerfProject);

    expect(withKerf.summary.widthMm).toBeCloseTo(noKerf.summary.widthMm + 0.2, 3);
    expect(withKerf.summary.heightMm).toBeCloseTo(noKerf.summary.heightMm + 0.2, 3);
    const nkSwitch = noKerf.layers[0]?.cutouts.find((c) => c.kind === 'switch' && !c.label);
    const wkSwitch = withKerf.layers[0]?.cutouts.find((c) => c.keyId === nkSwitch?.keyId);
    expect(polygonBounds(wkSwitch?.polygon ?? []).widthMm).toBeCloseTo(
      polygonBounds(nkSwitch?.polygon ?? []).widthMm - 0.2,
      3,
    );

    // 3. Gasket tabs increase outer span by 7.0 mm (3.5 mm protrusion on both opposite edges).
    const gasketNoTabs = structuredClone(ansi60Preset);
    gasketNoTabs.plate.mountStyle = 'gasket';
    gasketNoTabs.plate.gasketTabCount = 0;
    const gasketTabs = structuredClone(ansi60Preset);
    gasketTabs.plate.mountStyle = 'gasket';
    gasketTabs.plate.gasketTabCount = 8;
    const rNo = generatePlateStack(gasketNoTabs);
    const rYes = generatePlateStack(gasketTabs);
    expect(rYes.summary.widthMm).toBeCloseTo(rNo.summary.widthMm + 7.0, 3);
    expect(rYes.summary.heightMm).toBeCloseTo(rNo.summary.heightMm + 7.0, 3);
    assertExportsValid(rYes.layers[0] as PlateLayer, 'gasket-ansi60:switch-plate');
  });

  it('handles blocker keys (zero cutouts), Pimoroni trackball, and empty layout gracefully', () => {
    const withBlocker = structuredClone(macropad3x3EncoderPreset);
    const blockerTarget = withBlocker.layout.keys[0];
    expect(blockerTarget).toBeDefined();
    if (blockerTarget) {
      blockerTarget.role = 'blocker';
    }
    const bResult = generatePlateStack(withBlocker);
    expect(bResult.layers[0]?.cutouts.some((c) => c.keyId === blockerTarget?.id)).toBe(false);
    assertExportsValid(bResult.layers[0] as PlateLayer, 'blocker-macropad');

    const withPimoroni = structuredClone(macropad3x3EncoderPreset);
    const encKey = withPimoroni.layout.keys.find((k) => k.role === 'encoder');
    if (encKey) {
      encKey.role = 'trackball';
      withPimoroni.hardware.peripherals.encoders = [];
      withPimoroni.hardware.peripherals.trackball = {
        model: 'pimoroni-i2c',
        bus: 'i2c',
        bearingType: 'none',
        keyId: encKey.id,
      };
    }
    withPimoroni.plate.edgeMarginMm = 10;
    const pResult = generatePlateStack(withPimoroni);
    expect(pResult.warnings.some((w) => w.code === 'pimoroni-holes-on-bezel')).toBe(true);
    for (const layer of pResult.layers) {
      assertLayerGeometryClean(layer, `pimoroni:${layer.id}`);
      assertExportsValid(layer, `pimoroni:${layer.id}`);
    }

    const emptyProject = createDefaultProject({ name: 'Empty Test' });
    const emptyResult = generatePlateStack(emptyProject);
    expect(emptyResult.warnings.some((w) => w.code === 'empty-layout')).toBe(true);
    expect(emptyResult.summary.switchCutouts).toBe(0);
    assertExportsValid(emptyResult.layers[0] as PlateLayer, 'empty:switch-plate');
  });

  it('detects truncated and open-edge binary STL buffers in validateWatertightStl', () => {
    const truncated = new Uint8Array(40);
    const badReport = validateWatertightStl(truncated);
    expect(badReport.isValid).toBe(false);
    expect(badReport.isWatertight).toBe(false);

    const validStl = exportPlateLayerToStl(
      generatePlateStack(macropad3x3EncoderPreset).layers[0] as PlateLayer,
    );
    const view = new DataView(validStl.buffer, validStl.byteOffset, validStl.byteLength);
    const originalTris = view.getUint32(80, true);
    // Drop the last triangle to force open boundary edges.
    const damaged = validStl.slice(0, validStl.byteLength - 50);
    const dmgView = new DataView(damaged.buffer, damaged.byteOffset, damaged.byteLength);
    dmgView.setUint32(80, originalTris - 1, true);
    const dmgReport = validateWatertightStl(damaged);
    expect(dmgReport.isWatertight).toBe(false);
    expect(dmgReport.openEdges).toBeGreaterThan(0);
  });
});
