import { PRESET_IDS } from '@keyforge/core-model';
import { beforeEach, describe, expect, it } from 'vitest';
import { state as appState, resetAppStore } from './app-store';
import { deleteKeys, moveKeys } from './layout-actions';
import {
  applyDiagnosticQuickFix,
  applySolvedMatrix,
  clearSelection,
  cloneLayoutSnapshot,
  commitHistorySnapshot,
  exportKleRaw,
  importKleRaw,
  loadPreset,
  MAX_HISTORY_ENTRIES,
  MAX_ZOOM,
  MIN_ZOOM,
  mutateLayout,
  projectState,
  redo,
  resetPlateConfig,
  resetProjectStore,
  selectAllKeys,
  selectKey,
  selectKeys,
  setGridStep,
  setKeyMatrixCoord,
  setMatrixMode,
  setMatrixTopology,
  setOverlayFlag,
  setPan,
  setProjectName,
  setRawPanelOpen,
  setZoom,
  undo,
  updateHardware,
  updatePeripheralsConfig,
  updatePlateConfig,
  updatePowerConfig,
  updateSbcConfig,
} from './project-store';

describe('project-store', () => {
  beforeEach(() => {
    resetAppStore();
    resetProjectStore();
  });

  it('initializes with wireless-65-knob-oled preset and studio defaults', () => {
    expect(projectState.activePresetId).toBe('wireless-65-knob-oled');
    expect(projectState.project.layout.keys.length).toBeGreaterThan(50);
    expect(projectState.selectedKeyIds).toEqual([]);
    expect(projectState.historyPast).toEqual([]);
    expect(projectState.historyFuture).toEqual([]);
    expect(projectState.gridStepU).toBe(0.25);
    expect(projectState.showStabilizers).toBe(true);
    expect(projectState.showDimensionsMm).toBe(true);
    expect(projectState.showRotationOrigins).toBe(true);
    expect(projectState.rawPanelOpen).toBe(false);
    expect(projectState.zoom).toBe(1);
    expect(appState.projectName).toBe(projectState.project.name);
  });

  it('loads all 8 presets cleanly and syncs project name', () => {
    expect(PRESET_IDS).toHaveLength(8);
    for (const presetId of PRESET_IDS) {
      selectAllKeys();
      loadPreset(presetId);
      expect(projectState.activePresetId).toBe(presetId);
      expect(projectState.selectedKeyIds).toEqual([]);
      expect(projectState.historyPast).toEqual([]);
      expect(projectState.historyFuture).toEqual([]);
      expect(projectState.project.layout.keys.length).toBeGreaterThan(0);
      expect(appState.projectName).toBe(projectState.project.name);
    }
  });

  it('updates project name, slug, KLE meta name, and app store name with blank fallback', () => {
    setProjectName('KeyForge Alpha 60%');
    expect(projectState.project.name).toBe('KeyForge Alpha 60%');
    expect(projectState.project.slug).toBe('keyforge-alpha-60');
    expect(projectState.project.layout.meta.name).toBe('KeyForge Alpha 60%');
    expect(appState.projectName).toBe('KeyForge Alpha 60%');

    setProjectName('   ');
    expect(projectState.project.name).toBe('Untitled Keyboard');
    expect(appState.projectName).toBe('Untitled Keyboard');
  });

  it('handles undo/redo branching and caps history depth at MAX_HISTORY_ENTRIES', () => {
    const firstKeyId = projectState.project.layout.keys[0]?.id as string;
    const origX = projectState.project.layout.keys[0]?.x as number;

    expect(undo()).toBe(false);
    expect(redo()).toBe(false);

    mutateLayout((layout) => ({
      ...layout,
      keys: moveKeys(layout.keys, [firstKeyId], 1, 0),
    }));
    expect(projectState.activePresetId).toBe('custom');
    expect(projectState.project.layout.keys[0]?.x).toBe(origX + 1);
    expect(projectState.historyPast).toHaveLength(1);

    expect(undo()).toBe(true);
    expect(projectState.project.layout.keys[0]?.x).toBe(origX);
    expect(projectState.historyFuture).toHaveLength(1);

    expect(redo()).toBe(true);
    expect(projectState.project.layout.keys[0]?.x).toBe(origX + 1);

    // Branching after undo clears redo stack
    expect(undo()).toBe(true);
    mutateLayout((layout) => ({
      ...layout,
      keys: moveKeys(layout.keys, [firstKeyId], 2, 0),
    }));
    expect(projectState.historyFuture).toHaveLength(0);
    expect(projectState.project.layout.keys[0]?.x).toBe(origX + 2);

    // Depth cap at 100
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 15; i++) {
      mutateLayout((layout) => ({
        ...layout,
        keys: moveKeys(layout.keys, [firstKeyId], 0.25, 0),
      }));
    }
    expect(projectState.historyPast).toHaveLength(MAX_HISTORY_ENTRIES);
  });

  it('supports single-entry undo commits for drag previews', () => {
    const firstKeyId = projectState.project.layout.keys[0]?.id as string;
    const snapshot = cloneLayoutSnapshot(projectState.project.layout);
    const startX = snapshot.keys[0]?.x as number;

    mutateLayout(
      (layout) => ({ ...layout, keys: moveKeys(layout.keys, [firstKeyId], 0.25, 0) }),
      false,
    );
    mutateLayout(
      (layout) => ({ ...layout, keys: moveKeys(layout.keys, [firstKeyId], 0.5, 0) }),
      false,
    );
    expect(projectState.historyPast).toHaveLength(0);

    commitHistorySnapshot(snapshot);
    expect(projectState.historyPast).toHaveLength(1);
    expect(undo()).toBe(true);
    expect(projectState.project.layout.keys[0]?.x).toBe(startX);
  });

  it('supports multi-selection modes and prunes deleted keys', () => {
    const [k0, k1, k2] = projectState.project.layout.keys;
    const id0 = k0?.id as string;
    const id1 = k1?.id as string;
    const id2 = k2?.id as string;

    selectKey(id0, 'replace');
    expect(projectState.selectedKeyIds).toEqual([id0]);

    selectKey('does-not-exist', 'add');
    expect(projectState.selectedKeyIds).toEqual([id0]);

    selectKey(id1, 'add');
    expect(projectState.selectedKeyIds).toEqual([id0, id1]);

    selectKey(id0, 'toggle');
    expect(projectState.selectedKeyIds).toEqual([id1]);

    selectKey(id2, 'toggle');
    expect(projectState.selectedKeyIds).toEqual([id1, id2]);

    selectKeys([id0, id0, 'ghost', id2]);
    expect(projectState.selectedKeyIds).toEqual([id0, id2]);

    mutateLayout((layout) => ({ ...layout, keys: deleteKeys(layout.keys, [id0]) }));
    expect(projectState.selectedKeyIds).toEqual([id2]);

    selectAllKeys();
    expect(projectState.selectedKeyIds).toHaveLength(projectState.project.layout.keys.length);

    clearSelection();
    expect(projectState.selectedKeyIds).toEqual([]);
  });

  it('updates overlays, grid step, raw panel toggle, pan, and clamps zoom', () => {
    setGridStep(0.125);
    expect(projectState.gridStepU).toBe(0.125);

    setOverlayFlag('showStabilizers', false);
    setOverlayFlag('showDimensionsMm', false);
    setOverlayFlag('showRotationOrigins', false);
    expect(projectState.showStabilizers).toBe(false);
    expect(projectState.showDimensionsMm).toBe(false);
    expect(projectState.showRotationOrigins).toBe(false);

    setRawPanelOpen(true);
    expect(projectState.rawPanelOpen).toBe(true);

    setZoom(10);
    expect(projectState.zoom).toBe(MAX_ZOOM);
    setZoom(0.01);
    expect(projectState.zoom).toBe(MIN_ZOOM);
    setZoom(Number.NaN);
    expect(projectState.zoom).toBe(1);

    setPan(120.456, -45.2);
    expect(projectState.panX).toBe(120.46);
    expect(projectState.panY).toBe(-45.2);
  });

  it('imports valid KLE raw data / JSON, records history, and rejects invalid input safely', () => {
    const prevKeyCount = projectState.project.layout.keys.length;

    const bad = importKleRaw('{ unclosed');
    expect(bad.ok).toBe(false);
    expect(projectState.project.layout.keys).toHaveLength(prevKeyCount);
    expect(projectState.historyPast).toHaveLength(0);

    const rawSnippet = `{name:"Test Raw"},\n["Esc",{w:1.5},"Tab"],\n[{w:1.25,h:2,x2:-0.25,w2:1.5,h2:1},"Enter"]`;
    const ok = importKleRaw(rawSnippet);
    expect(ok).toEqual({ ok: true });
    expect(projectState.activePresetId).toBe('custom');
    expect(projectState.project.name).toBe('Test Raw');
    expect(projectState.project.layout.keys).toHaveLength(3);
    expect(projectState.historyPast).toHaveLength(1);

    // Undo restores previous preset layout
    expect(undo()).toBe(true);
    expect(projectState.project.layout.keys).toHaveLength(prevKeyCount);
  });

  it('round-trips exported KLE in both Raw Data and standard JSON Array formats', () => {
    loadPreset('iso-60-fr');
    const originalCount = projectState.project.layout.keys.length;

    const rawExport = exportKleRaw({ rawDataFormat: true, includeMetadata: true, pretty: true });
    expect(rawExport.startsWith('[')).toBe(false);
    expect(importKleRaw(rawExport)).toEqual({ ok: true });
    expect(projectState.project.layout.keys).toHaveLength(originalCount);

    const jsonExport = exportKleRaw({ rawDataFormat: false, includeMetadata: true, pretty: true });
    expect(jsonExport.startsWith('[')).toBe(true);
    expect(importKleRaw(jsonExport)).toEqual({ ok: true });
    expect(projectState.project.layout.keys).toHaveLength(originalCount);
  });

  it('mutates hardware, power, peripherals, and SBC configs and toggles showMatrixOverlay', () => {
    expect(projectState.showMatrixOverlay).toBe(false);
    setOverlayFlag('showMatrixOverlay', true);
    expect(projectState.showMatrixOverlay).toBe(true);

    updateHardware({ connectivity: 'wired', controller: 'promicro-rp2040', diodePackage: 'do-35' });
    expect(projectState.activePresetId).toBe('custom');
    expect(projectState.project.hardware.controller).toBe('promicro-rp2040');
    expect(projectState.project.hardware.diodePackage).toBe('do-35');

    updatePowerConfig({ enabled: true, batteryModel: 'lipo-603048-1000', bmsProtection: true });
    expect(projectState.project.hardware.power.batteryModel).toBe('lipo-603048-1000');

    updatePeripheralsConfig({ rgbPerKey: false, rgbUnderglow: 12 });
    expect(projectState.project.hardware.peripherals.rgbPerKey).toBe(false);
    expect(projectState.project.hardware.peripherals.rgbUnderglow).toBe(12);

    updateSbcConfig({ enabled: true, model: 'rpi-5', cooling: 'passive-heatsink' });
    expect(projectState.project.hardware.sbc.enabled).toBe(true);
    expect(projectState.project.hardware.sbc.model).toBe('rpi-5');
  });

  it('re-solves matrix modes/topologies, swaps manual coordinates, and applies diagnostic quick fixes', () => {
    loadPreset('ansi-60');
    setMatrixMode('geometric');
    expect(projectState.project.hardware.matrix.mode).toBe('geometric');
    expect(projectState.project.hardware.matrix.rows).toBe(5);
    expect(projectState.project.hardware.matrix.cols).toBe(14);

    // Quick-fix switches geometric overflow back to compact
    expect(applyDiagnosticQuickFix('switch-compact-matrix')).toBe(true);
    expect(projectState.project.hardware.matrix.mode).toBe('compact');
    expect(projectState.project.hardware.matrix.rows).toBe(8);
    expect(projectState.project.hardware.matrix.cols).toBe(8);

    // Manual coordinate editing swaps occupied slot cleanly
    const k0 = projectState.project.layout.keys[0]?.id as string;
    const k1 = projectState.project.layout.keys[1]?.id as string;
    const prev0 = { ...projectState.project.hardware.matrix.keyMap[k0] };
    const prev1 = { ...projectState.project.hardware.matrix.keyMap[k1] };

    setKeyMatrixCoord(k1, prev0.row as number, prev0.col as number);
    expect(projectState.project.hardware.matrix.mode).toBe('manual');
    expect(projectState.project.hardware.matrix.keyMap[k1]).toEqual({
      row: prev0.row,
      col: prev0.col,
    });
    expect(projectState.project.hardware.matrix.keyMap[k0]).toEqual({
      row: prev1.row,
      col: prev1.col,
    });
    expect(projectState.project.layout.keys[1]?.matrix).toEqual({
      row: prev0.row,
      col: prev0.col,
    });

    setMatrixTopology('duplex');
    expect(projectState.project.hardware.matrix.topology).toBe('duplex');
    expect(projectState.project.hardware.matrix.rows).toBe(8);

    setMatrixMode('compact');
    applySolvedMatrix();
    expect(projectState.project.hardware.matrix.rows).toBe(6);
    expect(projectState.project.hardware.matrix.cols).toBe(6);

    // Other quick fixes
    expect(applyDiagnosticQuickFix('switch-nicenano')).toBe(true);
    expect(projectState.project.hardware.controller).toBe('nicenano-v2');
    expect(applyDiagnosticQuickFix('switch-mcp73831')).toBe(true);
    expect(projectState.project.hardware.power.chargerCircuit).toBe('mcp73831-onboard');
    expect(applyDiagnosticQuickFix('switch-ups-5v')).toBe(true);
    expect(projectState.project.hardware.power.chargerCircuit).toBe('ups-5v-3a-sbc');
    expect(applyDiagnosticQuickFix('enable-fan-30mm')).toBe(true);
    expect(projectState.project.hardware.sbc.cooling).toBe('fan-30mm');
    expect(applyDiagnosticQuickFix('disable-rgb')).toBe(true);
    expect(projectState.project.hardware.peripherals.rgbPerKey).toBe(false);
    expect(projectState.project.hardware.peripherals.rgbUnderglow).toBe(0);
    expect(applyDiagnosticQuickFix('unknown-fix')).toBe(false);
  });

  it('updates plate config with finite numeric clamping and resets defaults matching switchType', () => {
    const beforeUpdatedAt = projectState.project.updatedAt;

    updatePlateConfig({
      mountStyle: 'gasket',
      material: 'polycarbonate',
      thicknessMm: 0.1,
      bottomPlateThicknessMm: -2,
      kerfCompensationMm: 1.5,
      edgeMarginMm: -3,
      cornerRadiusMm: -1,
      mountingHoleDiameterMm: 0.2,
      gasketTabCount: 99.6,
      acousticReliefCuts: true,
    });

    expect(projectState.activePresetId).toBe('custom');
    expect(projectState.project.updatedAt >= beforeUpdatedAt).toBe(true);
    expect(projectState.project.plate).toMatchObject({
      mountStyle: 'gasket',
      material: 'polycarbonate',
      thicknessMm: 0.5,
      bottomPlateThicknessMm: 0.5,
      kerfCompensationMm: 0.5,
      edgeMarginMm: 0,
      cornerRadiusMm: 0,
      mountingHoleDiameterMm: 1,
      gasketTabCount: 24,
      acousticReliefCuts: true,
    });

    updatePlateConfig({
      kerfCompensationMm: -2.0,
      gasketTabCount: -5,
    });
    expect(projectState.project.plate.kerfCompensationMm).toBe(-0.5);
    expect(projectState.project.plate.gasketTabCount).toBe(0);

    // Non-finite values preserve previous valid values
    updatePlateConfig({
      thicknessMm: Number.NaN,
      bottomPlateThicknessMm: Number.POSITIVE_INFINITY,
      kerfCompensationMm: Number.NaN,
      edgeMarginMm: Number.NEGATIVE_INFINITY,
      cornerRadiusMm: Number.NaN,
      mountingHoleDiameterMm: Number.POSITIVE_INFINITY,
      gasketTabCount: Number.NaN,
    });
    expect(projectState.project.plate.thicknessMm).toBe(0.5);
    expect(projectState.project.plate.bottomPlateThicknessMm).toBe(0.5);
    expect(projectState.project.plate.kerfCompensationMm).toBe(-0.5);
    expect(projectState.project.plate.edgeMarginMm).toBe(0);
    expect(projectState.project.plate.cornerRadiusMm).toBe(0);
    expect(projectState.project.plate.mountingHoleDiameterMm).toBe(1);
    expect(projectState.project.plate.gasketTabCount).toBe(0);

    // Float gasketTabCount rounds to nearest integer within [0, 24]
    updatePlateConfig({ gasketTabCount: 11.6, thicknessMm: 1.6 });
    expect(projectState.project.plate.gasketTabCount).toBe(12);
    expect(projectState.project.plate.thicknessMm).toBe(1.6);

    // Reset with Choc switchType uses choc-v1 cutoutStandard
    updateHardware({ switchType: 'choc-v1-hotswap' });
    resetPlateConfig();
    expect(projectState.project.plate).toEqual({
      enabled: true,
      material: 'fr4',
      thicknessMm: 1.5,
      mountStyle: 'tray',
      cutoutStandard: 'choc-v1',
      kerfCompensationMm: 0,
      edgeMarginMm: 4,
      cornerRadiusMm: 3,
      bottomPlateEnabled: true,
      bottomPlateThicknessMm: 1.6,
      acousticReliefCuts: false,
      mountingHoleDiameterMm: 2.2,
      gasketTabCount: 8,
    });

    // Reset with MX switchType uses mx-14mm cutoutStandard
    updateHardware({ switchType: 'mx-hotswap' });
    updatePlateConfig({ cutoutStandard: 'choc-v2', material: 'brass' });
    resetPlateConfig();
    expect(projectState.project.plate.cutoutStandard).toBe('mx-14mm');
    expect(projectState.project.plate.material).toBe('fr4');
  });
});
