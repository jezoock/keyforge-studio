import { createProjectFromPreset } from '@keyforge/core-model';
import { generatePlateStack, validateWatertightStl } from '@keyforge/plate-engine';
import { getPlatformBridge, resetPlatformBridge } from '@keyforge/platform';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPlateFilename,
  buildPlateStackZipBytes,
  exportPlateLayerFile,
  exportPlateStackZip,
} from './plate-export-helpers';

describe('plate-export-helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetPlatformBridge();
  });

  it('builds consistent filenames across all export formats and sanitizes blank/dirty slugs', () => {
    expect(buildPlateFilename('wireless-65', 'switch-plate', 'svg-laser')).toBe(
      'wireless-65-switch-plate-laser.svg',
    );
    expect(buildPlateFilename('wireless-65', 'switch-plate', 'svg-preview')).toBe(
      'wireless-65-switch-plate-preview.svg',
    );
    expect(buildPlateFilename('wireless-65', 'bottom-plate', 'dxf')).toBe(
      'wireless-65-bottom-plate.dxf',
    );
    expect(buildPlateFilename('wireless-65', 'plate-foam', 'stl')).toBe(
      'wireless-65-plate-foam.stl',
    );

    expect(buildPlateFilename('  ', 'switch-plate', 'dxf')).toBe('keyboard-switch-plate.dxf');
    expect(buildPlateFilename('my/board 65%', 'top-bezel', 'stl')).toBe(
      'my-board-65-top-bezel.stl',
    );
  });

  it('exports single plate layer files via platform bridge for SVG, DXF, and watertight STL', async () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const stack = generatePlateStack(project);
    const switchPlate = stack.layers.find((l) => l.id === 'switch-plate');
    expect(switchPlate).toBeDefined();
    if (!switchPlate) return;

    const saveSpy = vi
      .spyOn(getPlatformBridge(), 'saveFile')
      .mockResolvedValue({ saved: true, path: 'mock-path' });

    const svgLaserRes = await exportPlateLayerFile(project.slug, switchPlate, 'svg-laser');
    expect(svgLaserRes.saved).toBe(true);
    expect(saveSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filename: `${project.slug}-switch-plate-laser.svg`,
        mimeType: 'image/svg+xml',
      }),
    );
    const svgLaserContent = saveSpy.mock.calls[0]?.[0]?.content;
    expect(typeof svgLaserContent).toBe('string');
    expect(svgLaserContent).toContain('<?xml');
    expect(svgLaserContent).toContain('<svg');
    expect(svgLaserContent).not.toContain('id="preview-fill"');

    await exportPlateLayerFile(project.slug, switchPlate, 'svg-preview');
    const svgPreviewContent = saveSpy.mock.calls[1]?.[0]?.content;
    expect(typeof svgPreviewContent).toBe('string');
    expect(svgPreviewContent).toContain('id="preview-fill"');

    await exportPlateLayerFile(project.slug, switchPlate, 'dxf');
    const dxfContent = saveSpy.mock.calls[2]?.[0]?.content;
    expect(typeof dxfContent).toBe('string');
    expect(dxfContent).toContain('AC1015');
    expect(dxfContent).toContain('OUTLINE');

    await exportPlateLayerFile(project.slug, switchPlate, 'stl');
    const stlContent = saveSpy.mock.calls[3]?.[0]?.content;
    expect(stlContent).toBeInstanceOf(Uint8Array);
    if (stlContent instanceof Uint8Array) {
      const report = validateWatertightStl(stlContent);
      expect(report.isValid).toBe(true);
      expect(report.isWatertight).toBe(true);
    }
  });

  it('packages recommended-only and all-6-layers ZIP bundles with valid SVG, DXF, watertight STL, and README.txt', async () => {
    const project = createProjectFromPreset('wireless-65-knob-oled');
    // wireless-65-knob-oled uses gasket mount with bottomPlateEnabled: false -> 3 recommended layers
    const stack = generatePlateStack(project);
    const recommendedLayers = stack.layers.filter((l) => l.recommended);
    expect(recommendedLayers).toHaveLength(3);
    expect(stack.layers).toHaveLength(6);

    // 1. Recommended only (default)
    const recZipBytes = buildPlateStackZipBytes(project, stack, { onlyRecommended: true });
    const recEntries = unzipSync(recZipBytes);
    const recKeys = Object.keys(recEntries).sort();

    // 3 layers * 3 formats + README.txt = 10 files
    expect(recKeys).toHaveLength(10);
    expect(recKeys).toContain('README.txt');

    for (const layer of recommendedLayers) {
      const svgKey = `svg/${project.slug}-${layer.id}-laser.svg`;
      const dxfKey = `dxf/${project.slug}-${layer.id}.dxf`;
      const stlKey = `stl/${project.slug}-${layer.id}.stl`;

      expect(recEntries[svgKey]).toBeDefined();
      expect(recEntries[dxfKey]).toBeDefined();
      expect(recEntries[stlKey]).toBeDefined();

      const svgText = strFromU8(recEntries[svgKey] as Uint8Array);
      expect(svgText).toContain('<svg');
      expect(svgText).toContain('outer-contour');

      const dxfText = strFromU8(recEntries[dxfKey] as Uint8Array);
      expect(dxfText).toContain('AC1015');
      expect(dxfText).toContain('EOF');

      const stlReport = validateWatertightStl(recEntries[stlKey] as Uint8Array);
      expect(stlReport.isValid).toBe(true);
      expect(stlReport.isWatertight).toBe(true);
    }

    const recReadme = strFromU8(recEntries['README.txt'] as Uint8Array);
    expect(recReadme).toContain(project.name);
    expect(recReadme).toContain('Recommended layers only');
    expect(recReadme).toContain(project.plate.material);
    expect(recReadme).toContain(project.plate.mountStyle);
    expect(recReadme).toContain('Switch Plate');
    expect(recReadme).toContain('Recommended Stack Height:');

    // 2. All 6 layers
    const allZipBytes = buildPlateStackZipBytes(project, stack, { onlyRecommended: false });
    const allEntries = unzipSync(allZipBytes);
    const allKeys = Object.keys(allEntries);

    // 6 layers * 3 formats + README.txt = 19 files
    expect(allKeys).toHaveLength(19);
    for (const layer of stack.layers) {
      const stlBytes = allEntries[`stl/${project.slug}-${layer.id}.stl`];
      expect(stlBytes).toBeDefined();
      const stlReport = validateWatertightStl(stlBytes as Uint8Array);
      expect(stlReport.isValid).toBe(true);
      expect(stlReport.isWatertight).toBe(true);
    }

    const allReadme = strFromU8(allEntries['README.txt'] as Uint8Array);
    expect(allReadme).toContain('All 6 layers');
    expect(allReadme).toContain('Top Bezel');
    expect(allReadme).toContain('Middle Spacer');

    // 3. exportPlateStackZip saves via platform bridge
    const saveSpy = vi.spyOn(getPlatformBridge(), 'saveFile').mockResolvedValue({ saved: true });
    const zipResult = await exportPlateStackZip(project, stack);
    expect(zipResult.saved).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: `${project.slug}-plates-pack.zip`,
        mimeType: 'application/zip',
      }),
    );
  });
});
