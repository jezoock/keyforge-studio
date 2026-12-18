import {
  createProjectFromPreset,
  PcbConfigSchema,
  PcbPlacementOverrideSchema,
} from '@keyforge/core-model';
import {
  applyRoutingToDesign,
  buildPcbDesign,
  generateKicadPcb,
  generateKicadPro,
  generateKicadSch,
  routePcbDesign,
  runPcbDrc,
  validateKicadProjectFiles,
} from '@keyforge/pcb-engine';
import { getPlatformBridge, resetPlatformBridge } from '@keyforge/platform';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppStore } from '../../global/app-store';
import {
  clearPcbPlacementOverrides,
  loadPreset,
  projectState,
  resetPcbConfig,
  resetProjectStore,
  setPcbPlacementOverride,
  updatePcbConfig,
  updatePcbRoutingRules,
} from '../../global/project-store';
import {
  handlePcbRouterWorkerMessage,
  type PcbRouterWorkerResponse,
  runPcbAutorouterWorker,
} from '../../workers/pcb-router.worker';
import {
  buildPcbSingleFileSpec,
  buildPcbZipBytes,
  exportPcbProjectZip,
  exportPcbSingleFile,
  type PcbExportFileKind,
} from './pcb-export-helpers';
import {
  formatComponentHudText,
  getKeyModules,
  getSilkscreenStroke,
  getSolderMaskFill,
  outlineToSvgPath,
  toPlainProjectForPcb,
} from './pcb-studio-helpers';

describe('PCB Studio integration, store actions, helpers, worker, and exports', () => {
  beforeEach(() => {
    resetAppStore();
    resetProjectStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetPlatformBridge();
  });

  it('keeps buildPcbDesign and KiCad PCB output byte-for-byte identical when placementOverrides is empty', () => {
    const projectWithout = createProjectFromPreset('macropad-3x3-encoder');
    const projectEmpty = {
      ...projectWithout,
      pcb: PcbConfigSchema.parse({ ...projectWithout.pcb, placementOverrides: {} }),
    };

    const d1 = buildPcbDesign(projectWithout);
    const d2 = buildPcbDesign(projectEmpty);
    expect(d2).toEqual(d1);
    expect(generateKicadPcb(projectEmpty, d2)).toBe(generateKicadPcb(projectWithout, d1));
  });

  it('applies placementOverrides (dxMm, dyMm, rotationDeg, side) in buildPcbDesign', () => {
    const baseProject = createProjectFromPreset('macropad-3x3-encoder');
    const baseDesign = buildPcbDesign(baseProject);
    const baseU1 = baseDesign.components.find((c) => c.ref === 'U1');
    expect(baseU1).toBeDefined();
    if (!baseU1) return;

    const overriddenProject = {
      ...baseProject,
      pcb: {
        ...baseProject.pcb,
        placementOverrides: {
          U1: PcbPlacementOverrideSchema.parse({
            dxMm: 12,
            dyMm: -6,
            rotationDeg: 90,
            side: 'B.Cu',
          }),
        },
      },
    };
    const overDesign = buildPcbDesign(overriddenProject);
    const overU1 = overDesign.components.find((c) => c.ref === 'U1');
    expect(overU1).toBeDefined();
    if (!overU1) return;

    expect(overU1.side).toBe('B.Cu');
    expect(overU1.rotationDeg).toBe(90);
    expect(overU1.x).not.toBe(baseU1.x);
  });

  it('updates PCB config, routing rules, and placement overrides with strict clamping in project-store', () => {
    updatePcbConfig({
      layers: 4,
      thicknessMm: 10,
      edgeMarginMm: -5,
      cornerRadiusMm: 50,
      solderMaskColor: 'purple',
      silkscreenColor: 'black',
    });

    expect(projectState.project.pcb.layers).toBe(4);
    expect(projectState.project.pcb.thicknessMm).toBe(3.2);
    expect(projectState.project.pcb.edgeMarginMm).toBe(0);
    expect(projectState.project.pcb.cornerRadiusMm).toBe(20);
    expect(projectState.project.pcb.solderMaskColor).toBe('purple');
    expect(projectState.project.pcb.silkscreenColor).toBe('black');

    updatePcbConfig({
      thicknessMm: 0.1,
      edgeMarginMm: 99,
      cornerRadiusMm: -4,
    });
    expect(projectState.project.pcb.thicknessMm).toBe(0.4);
    expect(projectState.project.pcb.edgeMarginMm).toBe(30);
    expect(projectState.project.pcb.cornerRadiusMm).toBe(0);

    // Routing rules clamping and viaDrill <= viaDiameter - 0.15 invariant
    updatePcbRoutingRules({
      signalWidthMm: 0.01,
      powerWidthMm: 9.0,
      clearanceMm: 0.02,
      viaDiameterMm: 0.4,
      viaDrillMm: 0.35,
    });
    expect(projectState.project.pcb.routingRules).toEqual({
      signalWidthMm: 0.1,
      powerWidthMm: 3.0,
      clearanceMm: 0.1,
      viaDiameterMm: 0.4,
      viaDrillMm: 0.25,
    });

    // Preserves routingRules & placementOverrides across updatePcbConfig
    setPcbPlacementOverride('U1', { dxMm: 200, dyMm: -200, rotationDeg: 270, side: 'B.Cu' });
    expect(projectState.project.pcb.placementOverrides.U1).toEqual({
      dxMm: 120,
      dyMm: -120,
      rotationDeg: 270,
      side: 'B.Cu',
    });

    updatePcbConfig({ thicknessMm: 1.2 });
    expect(projectState.project.pcb.routingRules.viaDiameterMm).toBe(0.4);
    expect(projectState.project.pcb.placementOverrides.U1?.dxMm).toBe(120);

    // All-default override removes the key cleanly
    setPcbPlacementOverride('U1', { dxMm: 0, dyMm: 0 });
    expect(projectState.project.pcb.placementOverrides.U1).toBeUndefined();

    setPcbPlacementOverride('SW_RST', { dxMm: 4, dyMm: -2 });
    expect(Object.keys(projectState.project.pcb.placementOverrides)).toEqual(['SW_RST']);
    clearPcbPlacementOverrides();
    expect(projectState.project.pcb.placementOverrides).toEqual({});

    resetPcbConfig();
    expect(projectState.project.pcb).toEqual(PcbConfigSchema.parse({}));
  });

  it('clones reactive project safely for worker/structuredClone and builds exact SVG outline paths', () => {
    setPcbPlacementOverride('U1', { dxMm: 2, dyMm: 3 });
    const plain = toPlainProjectForPcb(projectState.project);
    expect(() => structuredClone(plain)).not.toThrow();

    const roundedDesign = buildPcbDesign(plain);
    const roundedPath = outlineToSvgPath(roundedDesign.outline);
    expect(roundedPath.startsWith('M ')).toBe(true);
    expect(roundedPath).toContain(' A ');
    expect(roundedPath.endsWith(' Z')).toBe(true);

    updatePcbConfig({ edgeCutShape: 'rectangular' });
    const rectDesign = buildPcbDesign(toPlainProjectForPcb(projectState.project));
    const rectPath = outlineToSvgPath(rectDesign.outline);
    expect(rectPath).not.toContain(' A ');
    expect(rectPath).toContain(' L ');

    updatePcbConfig({ edgeCutShape: 'tight-contour' });
    const tightDesign = buildPcbDesign(toPlainProjectForPcb(projectState.project));
    const tightPath = outlineToSvgPath(tightDesign.outline);
    expect(tightPath.startsWith('M ')).toBe(true);
    expect(tightPath.endsWith(' Z')).toBe(true);

    // Polygon fallback when segments are empty
    const fallbackPath = outlineToSvgPath({
      ...rectDesign.outline,
      segments: [],
    });
    expect(fallbackPath.startsWith('M ')).toBe(true);

    const modules = getKeyModules(roundedDesign);
    expect(modules.some((m) => m.ref === 'U1')).toBe(true);
    expect(modules.every((m) => m.block !== 'matrix' && m.block !== 'mechanical')).toBe(true);

    const u1 = modules.find((m) => m.ref === 'U1');
    expect(u1).toBeDefined();
    if (u1) {
      expect(formatComponentHudText(u1)).toContain('U1 ·');
    }

    expect(getSolderMaskFill('purple')).toBe('#4c1d95');
    expect(getSilkscreenStroke('white', true, 'light')).toBe('#f1f5f9');
    expect(getSilkscreenStroke('black', true, 'dark')).toBe('#0f172a');
    expect(getSilkscreenStroke('white', false, 'light')).toBe('#334155');
  });

  it('runs autorouter via worker entrypoint and exports complete routed KiCad + JLCPCB ZIP pack', async () => {
    loadPreset('macropad-3x3-encoder');
    const plain = toPlainProjectForPcb(projectState.project);
    const baseDesign = buildPcbDesign(plain);

    const workerResult = await runPcbAutorouterWorker(baseDesign, { gridStepMm: 0.5 });
    expect(workerResult.drc.errorCount).toBe(0);
    expect(workerResult.stats.trackCount).toBeGreaterThan(0);

    // Also verify message-based worker handler
    const events: PcbRouterWorkerResponse[] = [];
    handlePcbRouterWorkerMessage(
      { type: 'route', design: baseDesign, options: { gridStepMm: 1.0 } },
      (msg) => events.push(msg),
    );
    expect(events.some((e) => e.type === 'progress')).toBe(true);
    expect(events.at(-1)?.type).toBe('done');

    const routedDesign = applyRoutingToDesign(baseDesign, {
      tracks: workerResult.tracks,
      vias: workerResult.vias,
    });
    const drc = runPcbDrc(routedDesign);

    // Verify all 8 single-file export specs
    const kinds: PcbExportFileKind[] = [
      'kicad_pro',
      'kicad_sch',
      'kicad_pcb',
      'dsn',
      'kicad_jobset',
      'workflow_yml',
      'bom_csv',
      'cpl_csv',
    ];
    const saveSpy = vi
      .spyOn(getPlatformBridge(), 'saveFile')
      .mockResolvedValue({ saved: true, path: 'mock-save' });

    for (const kind of kinds) {
      const spec = buildPcbSingleFileSpec(plain, routedDesign, kind);
      expect(spec.content.length).toBeGreaterThan(20);
      const res = await exportPcbSingleFile(plain, routedDesign, kind);
      expect(res.saved).toBe(true);
    }
    expect(saveSpy).toHaveBeenCalledTimes(kinds.length);

    // Build and inspect full ZIP bundle
    const zipBytes = buildPcbZipBytes(plain, routedDesign, drc);
    const entries = unzipSync(zipBytes);
    const slug = plain.slug;
    const expectedFiles = [
      `${slug}.kicad_pro`,
      `${slug}.kicad_sch`,
      `${slug}.kicad_pcb`,
      `${slug}.dsn`,
      `${slug}.kicad_jobset`,
      '.github/workflows/build-pcb.yml',
      'fabrication/jlcpcb-bom.csv',
      'fabrication/jlcpcb-cpl.csv',
      'README.txt',
    ];
    expect(Object.keys(entries).sort()).toEqual(expectedFiles.sort());

    const pcbContent = strFromU8(entries[`${slug}.kicad_pcb`] as Uint8Array);
    expect(pcbContent).toContain('(segment ');
    const validation = validateKicadProjectFiles({
      projectJson: generateKicadPro(plain, routedDesign),
      schematic: generateKicadSch(plain, routedDesign),
      pcb: pcbContent,
      design: routedDesign,
    });
    expect(validation.isValid).toBe(true);
    expect(validation.summary.pcbTracks).toBe(workerResult.stats.trackCount);

    const zipRes = await exportPcbProjectZip(plain, routedDesign, drc);
    expect(zipRes.saved).toBe(true);
    expect(zipRes.filename).toBe(`${slug}-kicad-pcb-pack.zip`);

    // Sanity check direct routePcbDesign parity
    const direct = routePcbDesign(baseDesign, { gridStepMm: 0.5 });
    expect(direct.tracks).toEqual(workerResult.tracks);
    expect(direct.vias).toEqual(workerResult.vias);
  }, 15_000);
});
