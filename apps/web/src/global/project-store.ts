import {
  createProjectFromPreset,
  type KeyboardProject,
  type KleLayout,
  type PresetId,
  parseKleRaw,
  type SerializeKleOptions,
  serializeKleLayout,
  slugifyProjectName,
} from '@keyforge/core-model';
import { setProjectName as syncAppProjectName } from './app-store';
import { cloneKey } from './layout-actions';
import { createReactiveStore } from './reactive-store';

export type GridStepU = 0.125 | 0.25 | 0.5 | 1;

export type SelectionMode = 'replace' | 'toggle' | 'add';

export type OverlayFlag = 'showStabilizers' | 'showDimensionsMm' | 'showRotationOrigins';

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
  projectState.rawPanelOpen = initial.rawPanelOpen;
  projectState.zoom = initial.zoom;
  projectState.panX = initial.panX;
  projectState.panY = initial.panY;
  syncAppProjectName(initial.project.name);
}
