import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getWorkshopDefinition,
  isWorkshopId,
  parseWorkshopFromHash,
  refreshLocalTools,
  resetAppStore,
  setActiveWorkshop,
  setProjectName,
  setTheme,
  state,
  syncWorkshopWithHash,
  toggleTheme,
  WORKSHOP_IDS,
  WORKSHOPS,
} from './app-store';

describe('app-store', () => {
  beforeEach(() => {
    window.location.hash = '';
    delete document.documentElement.dataset.theme;
    resetAppStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '';
  });

  it('exposes all 7 workshops with unique IDs', () => {
    expect(WORKSHOPS).toHaveLength(7);
    expect(WORKSHOP_IDS).toEqual([
      'projects',
      'layout',
      'features',
      'plates',
      'pcb',
      'case',
      'bom',
    ]);
    for (const id of WORKSHOP_IDS) {
      expect(isWorkshopId(id)).toBe(true);
      expect(getWorkshopDefinition(id).id).toBe(id);
    }
    expect(isWorkshopId('invalid')).toBe(false);
  });

  it('initializes with default studio state', () => {
    expect(state.activeWorkshop).toBe('projects');
    expect(state.theme).toBe('dark');
    expect(state.projectName).toBe('Untitled Keyboard');
    expect(state.runtime).toBe('web');
  });

  it('parses valid workshop hashes and ignores invalid ones', () => {
    expect(parseWorkshopFromHash('#layout')).toBe('layout');
    expect(parseWorkshopFromHash('#/pcb')).toBe('pcb');
    expect(parseWorkshopFromHash('#  BOM ')).toBe('bom');
    expect(parseWorkshopFromHash('')).toBeNull();
    expect(parseWorkshopFromHash('#')).toBeNull();
    expect(parseWorkshopFromHash('#unknown-tab')).toBeNull();
  });

  it('updates activeWorkshop and syncs window.location.hash', () => {
    setActiveWorkshop('pcb', window);
    expect(state.activeWorkshop).toBe('pcb');
    expect(window.location.hash).toBe('#pcb');
  });

  it('syncs workshop state from initial hash and hashchange events', () => {
    window.location.hash = '#plates';
    const unsubscribe = syncWorkshopWithHash(window);
    expect(state.activeWorkshop).toBe('plates');

    window.location.hash = '#case';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(state.activeWorkshop).toBe('case');

    window.location.hash = '#nonexistent';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(state.activeWorkshop).toBe('case');

    unsubscribe();
    window.location.hash = '#bom';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(state.activeWorkshop).toBe('case');
  });

  it('toggles and applies theme to documentElement dataset', () => {
    setTheme('dark', document);
    expect(state.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    const next = toggleTheme(document);
    expect(next).toBe('light');
    expect(state.theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    const back = toggleTheme(document);
    expect(back).toBe('dark');
    expect(state.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('updates projectName with fallback for blank strings', () => {
    setProjectName('Cygnus Split 42');
    expect(state.projectName).toBe('Cygnus Split 42');

    setProjectName('   ');
    expect(state.projectName).toBe('Untitled Keyboard');
  });

  it('refreshes local tools from platform bridge', async () => {
    const tools = await refreshLocalTools();
    expect(tools).toEqual({
      kicadCli: null,
      freerouting: null,
      fastroute: null,
    });
    expect(state.localTools).toEqual(tools);
  });
});
