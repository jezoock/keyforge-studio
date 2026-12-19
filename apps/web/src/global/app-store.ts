import { getPlatformBridge, type LocalToolsStatus, type PlatformRuntime } from '@keyforge/platform';
import { createReactiveStore } from './reactive-store';

export type WorkshopId = 'projects' | 'layout' | 'features' | 'plates' | 'pcb' | 'case' | 'bom';

export type StudioTheme = 'dark' | 'light';

export interface WorkshopDefinition {
  id: WorkshopId;
  label: string;
  shortLabel: string;
  milestone: string;
  icon: string;
  summary: string;
  capabilities: string[];
}

export const WORKSHOPS: readonly WorkshopDefinition[] = [
  {
    id: 'projects',
    label: 'Projects & Templates',
    shortLabel: 'Projects',
    milestone: 'PR #02 — Project Model & Templates',
    icon: 'folder-open',
    summary:
      'Create, clone, import, and manage keyboard and cyberdeck projects with versioned project manifests.',
    capabilities: [
      'Starter templates (60%, 65%, Alice, Corne split, Cyberdeck)',
      'Project JSON import/export via @keyforge/platform bridge',
      'Local workspace autosave and revision snapshots',
    ],
  },
  {
    id: 'layout',
    label: 'KLE Layout Editor',
    shortLabel: 'Layout',
    milestone: 'PR #03 — KLE Parser & Visual Keymap Canvas',
    icon: 'grip',
    summary:
      'Design switch matrices, key sizes, rotations, and staggered or ergonomic split geometries with KLE compatibility.',
    capabilities: [
      'Keyboard Layout Editor (KLE) JSON import and serialization',
      'Interactive 2D canvas with 0.25u grid snapping & rotation pivots',
      'Switch footprint, stabilizer, and keycap legend inspection',
    ],
  },
  {
    id: 'features',
    label: 'Hardware Features & MCU',
    shortLabel: 'Features',
    milestone: 'PR #04 — MCU, Matrix & Peripherals Configurator',
    icon: 'sliders',
    summary:
      'Configure controller boards, pin assignments, rotary encoders, OLEDs, underglow RGB, and split interconnects.',
    capabilities: [
      'MCU presets (RP2040, Pro Micro, nice!nano, STM32)',
      'Automatic diode matrix & GPIO pin budget solver',
      'USB-C, reset/boot switches, TRRS/wireless, and display modules',
    ],
  },
  {
    id: 'plates',
    label: 'Switch & Bottom Plates',
    shortLabel: 'Plates',
    milestone: 'PR #05 — Parametric Plate & DXF/SVG/STL Generator',
    icon: 'code-block',
    summary:
      'Generate precision switch plates, stabilizer cutouts, acoustic reliefs, and laser-ready DXF/SVG/STL outputs.',
    capabilities: [
      'MX, Choc v1/v2, and Alps cutout profiles with kerf compensation',
      'Mounting styles: tray, gasket, top-mount, and sandwich',
      'Direct DXF, SVG, and 3D-printable STL export',
    ],
  },
  {
    id: 'pcb',
    label: 'KiCad PCB Generator',
    shortLabel: 'PCB',
    milestone: 'PR #09 — Interactive PCB Studio, Autorouter & KiCad Export',
    icon: 'source-code',
    summary:
      'Synthesize KiCad schematics and routed PCBs with hotswap/soldered footprints, DRC checks, and Gerber exports.',
    capabilities: [
      'KiCad 8 `.kicad_sch` and `.kicad_pcb` netlist generation',
      'Desktop integration with kicad-cli, Freerouting, and FastRoute',
      'Automated Gerber, drill, and pick-and-place fabrication bundle',
    ],
  },
  {
    id: 'case',
    label: '3D CAD Case Studio',
    shortLabel: 'Case',
    milestone: 'PR #11 — 3D CAD Case Studio, Exploded View, Section Cut & STEP/STL/3MF Export',
    icon: 'docs',
    summary:
      'Sculpt typing angles, bezels, gasket channels, wrist rests, and cyberdeck bays with live 3D viewport inspection.',
    capabilities: [
      'Parametric top/bottom case shells with adjustable typing angle',
      'Threaded heat-set insert bosses and USB-C port clearances',
      'Export watertight STL and STEP assemblies for CNC or 3D printing',
    ],
  },
  {
    id: 'bom',
    label: 'BOM & Live Pricing',
    shortLabel: 'BOM',
    milestone: 'PR #13 — Real-Time Multi-Supplier Pricing, Sourcing Optimizer & BOM Studio',
    icon: 'barcode',
    summary:
      'Compile complete bills of materials across switches, diodes, MCUs, PCB fab, and CNC/print quotes.',
    capabilities: [
      'Synchronized part counts derived directly from layout and PCB',
      'Supplier SKU mapping and tiered PCB/assembly cost breakdown',
      'CSV/JSON BOM export and JLCPCB/LCSC CPL compatibility',
    ],
  },
] as const;

export const WORKSHOP_IDS: readonly WorkshopId[] = WORKSHOPS.map((w) => w.id);

export interface AppState {
  activeWorkshop: WorkshopId;
  theme: StudioTheme;
  projectName: string;
  runtime: PlatformRuntime;
  localTools: LocalToolsStatus;
}

function createInitialState(): AppState {
  const bridge = getPlatformBridge();
  return {
    activeWorkshop: 'layout',
    theme: 'dark',
    projectName: 'Untitled Keyboard',
    runtime: bridge.runtime,
    localTools: {
      kicadCli: null,
      freerouting: null,
      fastroute: null,
    },
  };
}

export const appStore = createReactiveStore(createInitialState());

export const state = appStore.state;

export function isWorkshopId(value: string): value is WorkshopId {
  return (WORKSHOP_IDS as readonly string[]).includes(value);
}

export function getWorkshopDefinition(id: WorkshopId): WorkshopDefinition {
  const found = WORKSHOPS.find((item) => item.id === id);
  if (found) {
    return found;
  }
  const fallback = WORKSHOPS[0];
  if (!fallback) {
    throw new Error('WORKSHOPS must contain at least one entry.');
  }
  return fallback;
}

export function parseWorkshopFromHash(hash: string): WorkshopId | null {
  const cleaned = hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (!cleaned) {
    return null;
  }
  return isWorkshopId(cleaned) ? cleaned : null;
}

export function setActiveWorkshop(
  id: WorkshopId,
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): void {
  state.activeWorkshop = id;
  if (win) {
    const targetHash = `#${id}`;
    if (win.location.hash !== targetHash) {
      win.location.hash = targetHash;
    }
  }
}

export function syncWorkshopWithHash(
  win: Window | undefined = typeof window !== 'undefined' ? window : undefined,
): () => void {
  if (!win) {
    return () => undefined;
  }

  const applyFromLocation = () => {
    const parsed = parseWorkshopFromHash(win.location.hash);
    if (parsed) {
      state.activeWorkshop = parsed;
    }
  };

  applyFromLocation();
  win.addEventListener('hashchange', applyFromLocation);

  return () => {
    win.removeEventListener('hashchange', applyFromLocation);
  };
}

export function applyThemeToDocument(
  theme: StudioTheme,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  if (doc?.documentElement) {
    doc.documentElement.dataset.theme = theme;
  }
}

export function setTheme(
  theme: StudioTheme,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  state.theme = theme;
  applyThemeToDocument(theme, doc);
}

export function toggleTheme(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): StudioTheme {
  const next: StudioTheme = state.theme === 'dark' ? 'light' : 'dark';
  setTheme(next, doc);
  return next;
}

export function setProjectName(name: string): void {
  const trimmed = name.trim();
  state.projectName = trimmed.length > 0 ? trimmed : 'Untitled Keyboard';
}

export async function refreshLocalTools(): Promise<LocalToolsStatus> {
  const bridge = getPlatformBridge();
  state.runtime = bridge.runtime;
  const tools = await bridge.detectLocalTools();
  state.localTools = tools;
  return tools;
}

export function resetAppStore(): void {
  const initial = createInitialState();
  state.activeWorkshop = initial.activeWorkshop;
  state.theme = initial.theme;
  state.projectName = initial.projectName;
  state.runtime = initial.runtime;
  state.localTools = initial.localTools;
}
