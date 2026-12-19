import {
  type BomOverride,
  type BomOverrideInput,
  BomOverrideSchema,
  type CaseConfig,
  CaseConfigSchema,
  createProjectFromPreset,
  type HardwareConfig,
  type KeyboardProject,
  type KeyMatrixCoord,
  type KleLayout,
  type MatrixMode,
  type MatrixTopology,
  type PcbConfig,
  PcbConfigSchema,
  type PcbPlacementOverride,
  type PcbTraceRouting,
  type PeripheralsConfig,
  type PlateConfig,
  PlateConfigSchema,
  type PowerConfig,
  type PresetId,
  parseKleRaw,
  type SbcConfig,
  type SerializeKleOptions,
  type SourcingPreferences,
  serializeKleLayout,
  slugifyProjectName,
  solveHardwarePlan,
} from '@keyforge/core-model';
import { setProjectName as syncAppProjectName } from './app-store';
import { cloneKey } from './layout-actions';
import { createReactiveStore } from './reactive-store';

export type GridStepU = 0.125 | 0.25 | 0.5 | 1;

export type SelectionMode = 'replace' | 'toggle' | 'add';

export type OverlayFlag =
  'showStabilizers' | 'showDimensionsMm' | 'showRotationOrigins' | 'showMatrixOverlay';

export type ImportKleResult = { ok: true } | { ok: false; error: string };

export const DEFAULT_PRESET_ID: PresetId = 'wireless-65-knob-oled';
export const MAX_HISTORY_ENTRIES = 100;
export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 2.5;

export const GRID_STEP_OPTIONS: readonly GridStepU[] = [0.125, 0.25, 0.5, 1] as const;

export interface ProjectState {
  project: KeyboardProject;
  activePresetId: PresetId | 'custom';
  selectedKeyIds: string[];
  historyPast: KleLayout[];
  historyFuture: KleLayout[];
  gridStepU: GridStepU;
  showStabilizers: boolean;
  showDimensionsMm: boolean;
  showRotationOrigins: boolean;
  showMatrixOverlay: boolean;
  rawPanelOpen: boolean;
  zoom: number;
  panX: number;
  panY: number;
}

/**
 * Produces a plain deep clone safe against `@stencil/store` Proxy wrappers
 * (which cannot be passed directly to `structuredClone`).
 */
export function cloneLayoutSnapshot(layout: KleLayout): KleLayout {
  const plain: KleLayout = {
    meta: {
      ...layout.meta,
      background: layout.meta.background ? { ...layout.meta.background } : null,
    },
    keys: layout.keys.map(cloneKey),
  };
  return structuredClone(plain);
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return 1;
  }
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  return Math.round(clamped * 100) / 100;
}

function createInitialProjectState(): ProjectState {
  const project = createProjectFromPreset(DEFAULT_PRESET_ID);
  return {
    project,
    activePresetId: DEFAULT_PRESET_ID,
    selectedKeyIds: [],
    historyPast: [],
    historyFuture: [],
    gridStepU: 0.25,
    showStabilizers: true,
    showDimensionsMm: true,
    showRotationOrigins: true,
    showMatrixOverlay: false,
    rawPanelOpen: false,
    zoom: 1,
    panX: 0,
    panY: 0,
  };
}

export const projectStore = createReactiveStore(createInitialProjectState());

export const projectState = projectStore.state;

syncAppProjectName(projectState.project.name);

function pushHistorySnapshot(snapshot: KleLayout): void {
  const nextPast = [...projectState.historyPast, cloneLayoutSnapshot(snapshot)];
  if (nextPast.length > MAX_HISTORY_ENTRIES) {
    projectState.historyPast = nextPast.slice(nextPast.length - MAX_HISTORY_ENTRIES);
  } else {
    projectState.historyPast = nextPast;
  }
  projectState.historyFuture = [];
}

function pruneSelection(layout: KleLayout): void {
  const validIds = new Set(layout.keys.map((key) => key.id));
  const filtered = projectState.selectedKeyIds.filter((id) => validIds.has(id));
  if (filtered.length !== projectState.selectedKeyIds.length) {
    projectState.selectedKeyIds = filtered;
  }
}

export function loadPreset(id: PresetId): void {
  const nextProject = createProjectFromPreset(id);
  projectState.project = nextProject;
  projectState.activePresetId = id;
  projectState.selectedKeyIds = [];
  projectState.historyPast = [];
  projectState.historyFuture = [];
  syncAppProjectName(nextProject.name);
}

export function setProjectName(name: string): void {
  const trimmed = name.trim();
  const nextName = trimmed.length > 0 ? trimmed : 'Untitled Keyboard';
  projectState.project = {
    ...projectState.project,
    name: nextName,
    slug: slugifyProjectName(nextName),
    updatedAt: new Date().toISOString(),
    layout: {
      ...projectState.project.layout,
      meta: {
        ...projectState.project.layout.meta,
        name: nextName,
      },
    },
  };
  syncAppProjectName(nextName);
}

export function mutateLayout(
  mutator: (layout: KleLayout) => KleLayout,
  recordHistory = true,
): void {
  const previousSnapshot = recordHistory ? cloneLayoutSnapshot(projectState.project.layout) : null;
  const workingCopy = cloneLayoutSnapshot(projectState.project.layout);
  const nextLayout = cloneLayoutSnapshot(mutator(workingCopy));

  if (previousSnapshot) {
    pushHistorySnapshot(previousSnapshot);
  }

  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    layout: nextLayout,
  };
  projectState.activePresetId = 'custom';
  pruneSelection(nextLayout);
}

export function commitHistorySnapshot(snapshot: KleLayout): void {
  pushHistorySnapshot(snapshot);
  projectState.activePresetId = 'custom';
}

export function undo(): boolean {
  if (projectState.historyPast.length === 0) {
    return false;
  }
  const previous = projectState.historyPast[projectState.historyPast.length - 1];
  if (!previous) {
    return false;
  }

  const currentSnapshot = cloneLayoutSnapshot(projectState.project.layout);
  projectState.historyPast = projectState.historyPast.slice(0, -1);
  const nextFuture = [...projectState.historyFuture, currentSnapshot];
  projectState.historyFuture =
    nextFuture.length > MAX_HISTORY_ENTRIES
      ? nextFuture.slice(nextFuture.length - MAX_HISTORY_ENTRIES)
      : nextFuture;

  const restored = cloneLayoutSnapshot(previous);
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    layout: restored,
  };
  pruneSelection(restored);
  return true;
}

export function redo(): boolean {
  if (projectState.historyFuture.length === 0) {
    return false;
  }
  const next = projectState.historyFuture[projectState.historyFuture.length - 1];
  if (!next) {
    return false;
  }

  const currentSnapshot = cloneLayoutSnapshot(projectState.project.layout);
  projectState.historyFuture = projectState.historyFuture.slice(0, -1);
  const nextPast = [...projectState.historyPast, currentSnapshot];
  projectState.historyPast =
    nextPast.length > MAX_HISTORY_ENTRIES
      ? nextPast.slice(nextPast.length - MAX_HISTORY_ENTRIES)
      : nextPast;

  const restored = cloneLayoutSnapshot(next);
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    layout: restored,
  };
  pruneSelection(restored);
  return true;
}

export function selectKey(id: string, mode: SelectionMode = 'replace'): void {
  const exists = projectState.project.layout.keys.some((key) => key.id === id);
  if (!exists) {
    return;
  }

  if (mode === 'replace') {
    projectState.selectedKeyIds = [id];
    return;
  }

  if (mode === 'add') {
    if (!projectState.selectedKeyIds.includes(id)) {
      projectState.selectedKeyIds = [...projectState.selectedKeyIds, id];
    }
    return;
  }

  if (projectState.selectedKeyIds.includes(id)) {
    projectState.selectedKeyIds = projectState.selectedKeyIds.filter((item) => item !== id);
  } else {
    projectState.selectedKeyIds = [...projectState.selectedKeyIds, id];
  }
}

export function selectKeys(ids: readonly string[]): void {
  const validIds = new Set(projectState.project.layout.keys.map((key) => key.id));
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (validIds.has(id) && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  projectState.selectedKeyIds = unique;
}

export function selectAllKeys(): void {
  projectState.selectedKeyIds = projectState.project.layout.keys.map((key) => key.id);
}

export function clearSelection(): void {
  if (projectState.selectedKeyIds.length > 0) {
    projectState.selectedKeyIds = [];
  }
}

export function setGridStep(step: GridStepU): void {
  projectState.gridStepU = step;
}

export function setOverlayFlag(flag: OverlayFlag, value: boolean): void {
  projectState[flag] = value;
}

export function setRawPanelOpen(open: boolean): void {
  projectState.rawPanelOpen = open;
}

export function setZoom(zoom: number): void {
  projectState.zoom = clampZoom(zoom);
}

export function setPan(panX: number, panY: number): void {
  projectState.panX = Number.isFinite(panX) ? Math.round(panX * 100) / 100 : 0;
  projectState.panY = Number.isFinite(panY) ? Math.round(panY * 100) / 100 : 0;
}

export function importKleRaw(rawText: string): ImportKleResult {
  try {
    const parsed = parseKleRaw(rawText);
    const previousSnapshot = cloneLayoutSnapshot(projectState.project.layout);
    pushHistorySnapshot(previousSnapshot);

    const nextName = parsed.meta.name.trim() || projectState.project.name;
    projectState.project = {
      ...projectState.project,
      name: nextName,
      slug: slugifyProjectName(nextName),
      updatedAt: new Date().toISOString(),
      layout: cloneLayoutSnapshot(parsed),
    };
    projectState.activePresetId = 'custom';
    projectState.selectedKeyIds = [];
    syncAppProjectName(nextName);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message };
  }
}

export function exportKleRaw(options: SerializeKleOptions = {}): string {
  return serializeKleLayout(projectState.project.layout, options);
}

function cloneHardwareConfig(hardware: HardwareConfig): HardwareConfig {
  const plainKeyMap: Record<string, KeyMatrixCoord> = {};
  for (const [id, coord] of Object.entries(hardware.matrix.keyMap)) {
    plainKeyMap[id] =
      coord.duplexHalf !== undefined
        ? { row: coord.row, col: coord.col, duplexHalf: coord.duplexHalf }
        : { row: coord.row, col: coord.col };
  }
  return {
    ...hardware,
    power: {
      ...hardware.power,
      ...(hardware.power.batteryDimensionsMm
        ? { batteryDimensionsMm: { ...hardware.power.batteryDimensionsMm } }
        : {}),
    },
    peripherals: {
      ...hardware.peripherals,
      encoders: hardware.peripherals.encoders.map((enc) => ({ ...enc })),
      display: hardware.peripherals.display ? { ...hardware.peripherals.display } : null,
      trackpad: hardware.peripherals.trackpad ? { ...hardware.peripherals.trackpad } : null,
      trackball: hardware.peripherals.trackball ? { ...hardware.peripherals.trackball } : null,
    },
    sbc: {
      ...hardware.sbc,
      ...(hardware.sbc.customDimensions
        ? {
            customDimensions: {
              ...hardware.sbc.customDimensions,
              mountingHoleSpacingMm: { ...hardware.sbc.customDimensions.mountingHoleSpacingMm },
              ports: hardware.sbc.customDimensions.ports.map((port) => ({ ...port })),
            },
          }
        : {}),
    },
    matrix: {
      ...hardware.matrix,
      rowPins: [...hardware.matrix.rowPins],
      colPins: [...hardware.matrix.colPins],
      keyMap: plainKeyMap,
    },
  };
}

function commitHardware(nextHardware: HardwareConfig, nextLayout?: KleLayout): void {
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    hardware: nextHardware,
    ...(nextLayout ? { layout: nextLayout } : {}),
  };
  projectState.activePresetId = 'custom';
}

export function updateHardware(patch: Partial<HardwareConfig>): void {
  const current = cloneHardwareConfig(projectState.project.hardware);
  const next: HardwareConfig = {
    ...current,
    ...patch,
    power: patch.power ? { ...current.power, ...patch.power } : current.power,
    peripherals: patch.peripherals
      ? { ...current.peripherals, ...patch.peripherals }
      : current.peripherals,
    sbc: patch.sbc ? { ...current.sbc, ...patch.sbc } : current.sbc,
    matrix: patch.matrix ? { ...current.matrix, ...patch.matrix } : current.matrix,
  };
  commitHardware(next);
}

export function updatePowerConfig(patch: Partial<PowerConfig>): void {
  const current = cloneHardwareConfig(projectState.project.hardware);
  commitHardware({
    ...current,
    power: {
      ...current.power,
      ...patch,
    },
  });
}

export function updatePeripheralsConfig(patch: Partial<PeripheralsConfig>): void {
  const current = cloneHardwareConfig(projectState.project.hardware);
  commitHardware({
    ...current,
    peripherals: {
      ...current.peripherals,
      ...patch,
    },
  });
}

export function updateSbcConfig(patch: Partial<SbcConfig>): void {
  const current = cloneHardwareConfig(projectState.project.hardware);
  commitHardware({
    ...current,
    sbc: {
      ...current.sbc,
      ...patch,
    },
  });
}

function clampFiniteMin(value: number | undefined, fallback: number, min: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, value);
}

function clampFiniteRange(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function clampIntRange(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function updatePlateConfig(patch: Partial<PlateConfig>): void {
  const current: PlateConfig = { ...projectState.project.plate };
  const nextPlate: PlateConfig = {
    ...current,
    ...patch,
    thicknessMm: clampFiniteMin(patch.thicknessMm, current.thicknessMm, 0.5),
    bottomPlateThicknessMm: clampFiniteMin(
      patch.bottomPlateThicknessMm,
      current.bottomPlateThicknessMm,
      0.5,
    ),
    kerfCompensationMm: clampFiniteRange(
      patch.kerfCompensationMm,
      current.kerfCompensationMm,
      -0.5,
      0.5,
    ),
    edgeMarginMm: clampFiniteMin(patch.edgeMarginMm, current.edgeMarginMm, 0),
    cornerRadiusMm: clampFiniteMin(patch.cornerRadiusMm, current.cornerRadiusMm, 0),
    mountingHoleDiameterMm: clampFiniteMin(
      patch.mountingHoleDiameterMm,
      current.mountingHoleDiameterMm,
      1,
    ),
    gasketTabCount: clampIntRange(patch.gasketTabCount, current.gasketTabCount, 0, 24),
  };

  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    plate: nextPlate,
  };
  projectState.activePresetId = 'custom';
}

export function resetPlateConfig(): void {
  const isChoc = projectState.project.hardware.switchType.startsWith('choc');
  const nextPlate = PlateConfigSchema.parse({
    cutoutStandard: isChoc ? 'choc-v1' : 'mx-14mm',
  });
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    plate: nextPlate,
  };
  projectState.activePresetId = 'custom';
}

function clonePcbConfig(pcb: PcbConfig): PcbConfig {
  const placementOverrides: Record<string, PcbPlacementOverride> = {};
  for (const [ref, ov] of Object.entries(pcb.placementOverrides ?? {})) {
    placementOverrides[ref] = {
      dxMm: ov.dxMm,
      dyMm: ov.dyMm,
      ...(ov.rotationDeg !== undefined ? { rotationDeg: ov.rotationDeg } : {}),
      ...(ov.side !== undefined ? { side: ov.side } : {}),
    };
  }
  return {
    ...pcb,
    routingRules: { ...pcb.routingRules },
    placementOverrides,
  };
}

function commitPcbConfig(nextPcb: PcbConfig): void {
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    pcb: nextPcb,
  };
  projectState.activePresetId = 'custom';
}

export function updatePcbConfig(patch: Partial<PcbConfig>): void {
  const current = clonePcbConfig(projectState.project.pcb);
  const nextPcb: PcbConfig = {
    ...current,
    ...patch,
    thicknessMm: clampFiniteRange(patch.thicknessMm, current.thicknessMm, 0.4, 3.2),
    edgeMarginMm: clampFiniteRange(patch.edgeMarginMm, current.edgeMarginMm, 0, 30),
    cornerRadiusMm: clampFiniteRange(patch.cornerRadiusMm, current.cornerRadiusMm, 0, 20),
    routingRules: patch.routingRules
      ? { ...current.routingRules, ...patch.routingRules }
      : current.routingRules,
    placementOverrides: patch.placementOverrides
      ? clonePcbConfig({ ...current, placementOverrides: patch.placementOverrides })
          .placementOverrides
      : current.placementOverrides,
  };
  commitPcbConfig(nextPcb);
}

export function updatePcbRoutingRules(patch: Partial<PcbTraceRouting>): void {
  const current = clonePcbConfig(projectState.project.pcb);
  const viaDiameterMm =
    Math.round(
      clampFiniteRange(patch.viaDiameterMm, current.routingRules.viaDiameterMm, 0.3, 2.0) * 1000,
    ) / 1000;
  const rawDrill =
    Math.round(
      clampFiniteRange(patch.viaDrillMm, current.routingRules.viaDrillMm, 0.15, 1.5) * 1000,
    ) / 1000;
  const viaDrillMm = Math.max(
    0.15,
    Math.round(Math.min(rawDrill, viaDiameterMm - 0.15) * 1000) / 1000,
  );
  const nextRules: PcbTraceRouting = {
    signalWidthMm:
      Math.round(
        clampFiniteRange(patch.signalWidthMm, current.routingRules.signalWidthMm, 0.1, 2.0) * 1000,
      ) / 1000,
    powerWidthMm:
      Math.round(
        clampFiniteRange(patch.powerWidthMm, current.routingRules.powerWidthMm, 0.2, 3.0) * 1000,
      ) / 1000,
    clearanceMm:
      Math.round(
        clampFiniteRange(patch.clearanceMm, current.routingRules.clearanceMm, 0.1, 2.0) * 1000,
      ) / 1000,
    viaDiameterMm,
    viaDrillMm,
  };
  commitPcbConfig({
    ...current,
    routingRules: nextRules,
  });
}

export function setPcbPlacementOverride(ref: string, override: PcbPlacementOverride | null): void {
  const key = ref.trim();
  if (!key) {
    return;
  }
  const current = clonePcbConfig(projectState.project.pcb);
  const nextOverrides = { ...current.placementOverrides };

  if (override === null) {
    delete nextOverrides[key];
    commitPcbConfig({ ...current, placementOverrides: nextOverrides });
    return;
  }

  const dxMm = Math.round(clampFiniteRange(override.dxMm, 0, -120, 120) * 100) / 100;
  const dyMm = Math.round(clampFiniteRange(override.dyMm, 0, -120, 120) * 100) / 100;
  const rotationDeg =
    override.rotationDeg !== undefined && Number.isFinite(override.rotationDeg)
      ? Math.round((((override.rotationDeg % 360) + 360) % 360) * 100) / 100
      : undefined;
  const side = override.side;

  if (dxMm === 0 && dyMm === 0 && rotationDeg === undefined && side === undefined) {
    delete nextOverrides[key];
  } else {
    nextOverrides[key] = {
      dxMm,
      dyMm,
      ...(rotationDeg !== undefined ? { rotationDeg } : {}),
      ...(side !== undefined ? { side } : {}),
    };
  }

  commitPcbConfig({ ...current, placementOverrides: nextOverrides });
}

export function clearPcbPlacementOverrides(): void {
  const current = clonePcbConfig(projectState.project.pcb);
  if (Object.keys(current.placementOverrides).length === 0) {
    return;
  }
  commitPcbConfig({
    ...current,
    placementOverrides: {},
  });
}

export function resetPcbConfig(): void {
  const nextPcb = PcbConfigSchema.parse({});
  commitPcbConfig(nextPcb);
}

function commitCaseConfig(nextCase: CaseConfig): void {
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    case: nextCase,
  };
  projectState.activePresetId = 'custom';
}

export function updateCaseConfig(patch: Partial<CaseConfig>): void {
  const current: CaseConfig = { ...projectState.project.case };
  const nextCase: CaseConfig = {
    ...current,
    ...patch,
    typingAngleDeg: clampFiniteRange(patch.typingAngleDeg, current.typingAngleDeg, 0, 15),
    frontHeightMm: clampFiniteRange(patch.frontHeightMm, current.frontHeightMm, 8, 45),
    wallThicknessMm: clampFiniteRange(patch.wallThicknessMm, current.wallThicknessMm, 1.5, 12),
    bezelWidthMm: clampFiniteRange(patch.bezelWidthMm, current.bezelWidthMm, 0, 25),
    bottomThicknessMm: clampFiniteRange(
      patch.bottomThicknessMm,
      current.bottomThicknessMm,
      1.5,
      12,
    ),
    internalClearanceMm: clampFiniteRange(
      patch.internalClearanceMm,
      current.internalClearanceMm,
      2,
      40,
    ),
    cornerRadiusMm: clampFiniteRange(patch.cornerRadiusMm, current.cornerRadiusMm, 0, 15),
    wristRestDepthMm: clampFiniteRange(patch.wristRestDepthMm, current.wristRestDepthMm, 40, 120),
    colorHex:
      typeof patch.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.colorHex.trim())
        ? patch.colorHex.trim().toLowerCase()
        : current.colorHex,
  };
  commitCaseConfig(nextCase);
}

export function resetCaseConfig(): void {
  const nextCase = CaseConfigSchema.parse({});
  commitCaseConfig(nextCase);
}

export type BomOverrideUpsertInput = Omit<BomOverrideInput, 'id'> & { id?: string };

function cloneSourcingPreferences(prefs: SourcingPreferences): SourcingPreferences {
  return {
    ...prefs,
    preferredSuppliers: [...prefs.preferredSuppliers],
  };
}

function cloneBomOverride(ov: BomOverride): BomOverride {
  return {
    ...ov,
  };
}

export function updateSourcingPreferences(patch: Partial<SourcingPreferences>): void {
  const current = cloneSourcingPreferences(projectState.project.sourcingPreferences);
  const nextPrefs: SourcingPreferences = {
    ...current,
    ...patch,
    preferredSuppliers: patch.preferredSuppliers
      ? [...patch.preferredSuppliers]
      : current.preferredSuppliers,
    spareMarginPercent: clampFiniteRange(
      patch.spareMarginPercent,
      current.spareMarginPercent,
      0,
      100,
    ),
    pcbQuantity: clampIntRange(patch.pcbQuantity, current.pcbQuantity, 1, 100),
  };

  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    sourcingPreferences: nextPrefs,
  };
  projectState.activePresetId = 'custom';
}

function makeStableOverrideId(partKey: string): string {
  const slug = partKey
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `ov-${slug || 'item'}`;
}

export function upsertBomOverride(override: BomOverrideUpsertInput): BomOverride {
  const partKey = override.partKey.trim();
  const currentOverrides = projectState.project.bomOverrides.map(cloneBomOverride);
  const existingIdx = currentOverrides.findIndex((item) => item.partKey === partKey);
  const existing = existingIdx >= 0 ? currentOverrides[existingIdx] : undefined;

  const mergedCandidate: BomOverrideInput = {
    ...(existing ? existing : {}),
    ...override,
    id: override.id?.trim() || existing?.id || makeStableOverrideId(partKey),
    partKey,
    excluded: override.excluded ?? existing?.excluded ?? false,
    notes: override.notes ?? existing?.notes ?? '',
  };

  const parsed = BomOverrideSchema.parse(mergedCandidate);
  if (existingIdx >= 0) {
    currentOverrides[existingIdx] = parsed;
  } else {
    currentOverrides.push(parsed);
  }

  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    bomOverrides: currentOverrides,
  };
  projectState.activePresetId = 'custom';
  return parsed;
}

export function removeBomOverride(partKey: string): void {
  const target = partKey.trim();
  const currentOverrides = projectState.project.bomOverrides.map(cloneBomOverride);
  const filtered = currentOverrides.filter((item) => item.partKey !== target);
  if (filtered.length === currentOverrides.length) {
    return;
  }

  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    bomOverrides: filtered,
  };
  projectState.activePresetId = 'custom';
}

export function clearBomOverrides(): void {
  if (projectState.project.bomOverrides.length === 0) {
    return;
  }
  projectState.project = {
    ...projectState.project,
    updatedAt: new Date().toISOString(),
    bomOverrides: [],
  };
  projectState.activePresetId = 'custom';
}

function buildSolvedUpdate(
  layout: KleLayout,
  hardware: HardwareConfig,
): { hardware: HardwareConfig; layout: KleLayout } {
  const solved = solveHardwarePlan(layout, hardware);
  const nextKeyMap: Record<string, KeyMatrixCoord> = {};
  for (const [id, coord] of Object.entries(solved.matrix.keyMap)) {
    nextKeyMap[id] =
      coord.duplexHalf !== undefined
        ? { row: coord.row, col: coord.col, duplexHalf: coord.duplexHalf }
        : { row: coord.row, col: coord.col };
  }

  const nextKeys = layout.keys.map((key) => {
    if (key.role !== 'switch' || key.decal) {
      return { ...key, matrix: null };
    }
    const coord = nextKeyMap[key.id] ?? null;
    return { ...key, matrix: coord };
  });

  return {
    hardware: {
      ...hardware,
      matrix: {
        mode: hardware.matrix.mode,
        topology: hardware.matrix.topology,
        rows: solved.matrix.rows,
        cols: solved.matrix.cols,
        rowPins: [...solved.matrix.rowPins],
        colPins: [...solved.matrix.colPins],
        keyMap: nextKeyMap,
      },
    },
    layout: {
      meta: {
        ...layout.meta,
        background: layout.meta.background ? { ...layout.meta.background } : null,
      },
      keys: nextKeys,
    },
  };
}

export function applySolvedMatrix(): void {
  const layout = cloneLayoutSnapshot(projectState.project.layout);
  const hardware = cloneHardwareConfig(projectState.project.hardware);
  const updated = buildSolvedUpdate(layout, hardware);
  commitHardware(updated.hardware, updated.layout);
}

export function setMatrixMode(mode: MatrixMode): void {
  const layout = cloneLayoutSnapshot(projectState.project.layout);
  const hardware = cloneHardwareConfig(projectState.project.hardware);
  hardware.matrix.mode = mode;
  const updated = buildSolvedUpdate(layout, hardware);
  commitHardware(updated.hardware, updated.layout);
}

export function setMatrixTopology(topology: MatrixTopology): void {
  const layout = cloneLayoutSnapshot(projectState.project.layout);
  const hardware = cloneHardwareConfig(projectState.project.hardware);
  hardware.matrix.topology = topology;
  const updated = buildSolvedUpdate(layout, hardware);
  commitHardware(updated.hardware, updated.layout);
}

export function setKeyMatrixCoord(
  keyId: string,
  row: number,
  col: number,
  duplexHalf?: 0 | 1,
): void {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
    return;
  }
  const layout = cloneLayoutSnapshot(projectState.project.layout);
  const hardware = cloneHardwareConfig(projectState.project.hardware);
  const isDuplex = hardware.matrix.topology === 'duplex';
  const targetHalf: 0 | 1 | undefined = isDuplex ? (duplexHalf === 1 ? 1 : 0) : undefined;
  const previousCoord = hardware.matrix.keyMap[keyId];
  const coord: KeyMatrixCoord =
    targetHalf !== undefined ? { row, col, duplexHalf: targetHalf } : { row, col };

  // Swap cleanly if another switch already occupies the target slot
  for (const [otherId, otherCoord] of Object.entries(hardware.matrix.keyMap)) {
    if (otherId === keyId) continue;
    const sameCell = otherCoord.row === row && otherCoord.col === col;
    const sameHalf = !isDuplex || (otherCoord.duplexHalf ?? 0) === targetHalf;
    if (sameCell && sameHalf) {
      if (previousCoord) {
        hardware.matrix.keyMap[otherId] = previousCoord;
      } else {
        delete hardware.matrix.keyMap[otherId];
      }
      break;
    }
  }

  hardware.matrix.mode = 'manual';
  hardware.matrix.keyMap[keyId] = coord;

  const updated = buildSolvedUpdate(layout, hardware);
  commitHardware(updated.hardware, updated.layout);
}

export function applyDiagnosticQuickFix(quickFixCode: string): boolean {
  const hardware = cloneHardwareConfig(projectState.project.hardware);
  const layout = cloneLayoutSnapshot(projectState.project.layout);

  switch (quickFixCode) {
    case 'switch-compact-matrix':
      hardware.matrix.mode = 'compact';
      break;
    case 'enable-duplex-matrix':
      hardware.matrix.topology = 'duplex';
      hardware.matrix.mode = 'compact';
      break;
    case 'switch-nicenano':
      hardware.controller = 'nicenano-v2';
      break;
    case 'upgrade-controller':
      hardware.controller =
        hardware.connectivity === 'wireless-ble' || hardware.controller === 'xiao-nrf52840'
          ? 'nicenano-v2'
          : 'promicro-rp2040';
      break;
    case 'switch-mcp73831':
      hardware.power.chargerCircuit = 'mcp73831-onboard';
      break;
    case 'switch-ups-5v':
      hardware.power.chargerCircuit = 'ups-5v-3a-sbc';
      break;
    case 'enable-fan-30mm':
      hardware.sbc.cooling = 'fan-30mm';
      break;
    case 'disable-rgb':
      hardware.peripherals.rgbPerKey = false;
      hardware.peripherals.rgbUnderglow = 0;
      break;
    default:
      return false;
  }

  const updated = buildSolvedUpdate(layout, hardware);
  commitHardware(updated.hardware, updated.layout);
  return true;
}

export function resetProjectStore(): void {
  const initial = createInitialProjectState();
  projectState.project = initial.project;
  projectState.activePresetId = initial.activePresetId;
  projectState.selectedKeyIds = initial.selectedKeyIds;
  projectState.historyPast = initial.historyPast;
  projectState.historyFuture = initial.historyFuture;
  projectState.gridStepU = initial.gridStepU;
  projectState.showStabilizers = initial.showStabilizers;
  projectState.showDimensionsMm = initial.showDimensionsMm;
  projectState.showRotationOrigins = initial.showRotationOrigins;
  projectState.showMatrixOverlay = initial.showMatrixOverlay;
  projectState.rawPanelOpen = initial.rawPanelOpen;
  projectState.zoom = initial.zoom;
  projectState.panX = initial.panX;
  projectState.panY = initial.panY;
  syncAppProjectName(initial.project.name);
}
