import type {
  KeyboardProject,
  PlateCutoutStandard,
  PlateMaterial,
  PlateMountStyle,
} from '@keyforge/core-model';
import {
  type PlateCutout,
  type PlateCutoutKind,
  type PlateLayer,
  type Point2D,
  polygonBounds,
} from '@keyforge/plate-engine';

export type PlateViewMode = 'preview' | 'laser';

export type CutoutSemanticGroup =
  'outline' | 'switches' | 'stabilizers' | 'peripherals' | 'mounting' | 'relief-cuts' | 'cavities';

export const MOUNT_STYLE_OPTIONS: readonly { value: PlateMountStyle; label: string }[] = [
  { value: 'tray', label: 'Tray Mount' },
  { value: 'gasket', label: 'Gasket Mount' },
  { value: 'top-mount', label: 'Top Mount' },
  { value: 'sandwich', label: 'Sandwich Stack' },
  { value: 'integrated', label: 'Integrated Plate' },
];

export const CUTOUT_STANDARD_OPTIONS: readonly { value: PlateCutoutStandard; label: string }[] = [
  { value: 'mx-14mm', label: 'Cherry MX 14×14 mm' },
  { value: 'mx-14mm-tabs', label: 'MX 14×14 mm + Snap Tabs' },
  { value: 'choc-v1', label: 'Kailh Choc v1 (13.8×13.8 mm)' },
  { value: 'choc-v2', label: 'Kailh Choc v2 (14.0×14.0 mm)' },
];

export const PLATE_MATERIAL_OPTIONS: readonly { value: PlateMaterial; label: string }[] = [
  { value: 'fr4', label: 'FR-4 Fiberglass' },
  { value: 'aluminum', label: 'Aluminum 5052 / 6061' },
  { value: 'brass', label: 'Brass C260' },
  { value: 'polycarbonate', label: 'Polycarbonate (PC)' },
  { value: 'pom', label: 'POM (Delrin / Acetal)' },
  { value: 'acrylic', label: 'Cast Acrylic' },
  { value: 'steel', label: 'Stainless Steel 304' },
];

export const THICKNESS_PRESETS_MM: readonly number[] = [1.2, 1.5, 1.6, 3.0];

export const MOUNTING_HOLE_PRESETS: readonly { label: string; diameterMm: number }[] = [
  { label: 'M2 (2.2)', diameterMm: 2.2 },
  { label: 'M2.5 (2.7)', diameterMm: 2.7 },
  { label: 'M3 (3.2)', diameterMm: 3.2 },
];

export interface LegendItem {
  group: CutoutSemanticGroup;
  label: string;
  previewColor: string;
  laserColor: string;
}

export const PLATE_LEGEND_ITEMS: readonly LegendItem[] = [
  { group: 'outline', label: 'Outline', previewColor: '#64748b', laserColor: '#e2e8f0' },
  { group: 'switches', label: 'Switches', previewColor: '#3b82f6', laserColor: '#ef4444' },
  { group: 'stabilizers', label: 'Stabilizers', previewColor: '#f97316', laserColor: '#ef4444' },
  { group: 'peripherals', label: 'Peripherals', previewColor: '#06b6d4', laserColor: '#ef4444' },
  { group: 'mounting', label: 'Mounting Holes', previewColor: '#94a3b8', laserColor: '#3b82f6' },
  { group: 'relief-cuts', label: 'Relief Cuts', previewColor: '#10b981', laserColor: '#22c55e' },
  { group: 'cavities', label: 'Cavities', previewColor: '#818cf8', laserColor: '#ef4444' },
];

export function getCutoutSemanticGroup(kind: PlateCutoutKind): CutoutSemanticGroup {
  switch (kind) {
    case 'switch':
      return 'switches';
    case 'stabilizer':
      return 'stabilizers';
    case 'encoder':
    case 'display':
    case 'trackpad':
    case 'trackball':
    case 'ffc-slot':
      return 'peripherals';
    case 'mounting-hole':
    case 'sbc-mounting-hole':
    case 'reset-hole':
      return 'mounting';
    case 'relief-cut':
      return 'relief-cuts';
    case 'bezel-window':
    case 'spacer-cavity':
    case 'io-slot':
      return 'cavities';
  }
}

export function getCutoutStrokeColor(
  group: CutoutSemanticGroup,
  mode: PlateViewMode,
  theme: 'dark' | 'light',
): string {
  if (mode === 'laser') {
    switch (group) {
      case 'outline':
        return theme === 'dark' ? '#e2e8f0' : '#0f172a';
      case 'switches':
      case 'stabilizers':
      case 'peripherals':
      case 'cavities':
        return '#ef4444';
      case 'mounting':
        return theme === 'dark' ? '#60a5fa' : '#0000ff';
      case 'relief-cuts':
        return theme === 'dark' ? '#22c55e' : '#00aa00';
    }
  }

  switch (group) {
    case 'outline':
      return theme === 'dark' ? '#94a3b8' : '#0f172a';
    case 'switches':
      return theme === 'dark' ? '#38bdf8' : '#2563eb';
    case 'stabilizers':
      return theme === 'dark' ? '#fb923c' : '#ea580c';
    case 'peripherals':
      return theme === 'dark' ? '#22d3ee' : '#0891b2';
    case 'mounting':
      return theme === 'dark' ? '#cbd5e1' : '#475569';
    case 'relief-cuts':
      return theme === 'dark' ? '#34d399' : '#059669';
    case 'cavities':
      return theme === 'dark' ? '#a5b4fc' : '#6366f1';
  }
}

export function polygonToSvgPath(poly: readonly Point2D[]): string {
  if (poly.length === 0) {
    return '';
  }
  const parts: string[] = [];
  for (let i = 0; i < poly.length; i++) {
    const pt = poly[i];
    if (!pt) continue;
    parts.push(`${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(3)} ${pt.y.toFixed(3)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

export function buildLayerBodyEvenOddPath(layer: PlateLayer): string {
  const paths: string[] = [polygonToSvgPath(layer.outerContour)];
  for (const cutout of layer.cutouts) {
    const p = polygonToSvgPath(cutout.polygon);
    if (p) {
      paths.push(p);
    }
  }
  return paths.join(' ');
}

export function formatCutoutHudText(cutout: PlateCutout): string {
  const title = cutout.label?.trim() || cutout.id;
  if (cutout.circle) {
    const diameter = cutout.circle.radius * 2;
    return `${title} · Ø ${diameter.toFixed(1)} mm`;
  }
  const bounds = polygonBounds(cutout.polygon);
  return `${title} · ${bounds.widthMm.toFixed(1)} × ${bounds.heightMm.toFixed(1)} mm`;
}

export function formatKerfHint(kerfMm: number): string {
  if (Math.abs(kerfMm) < 0.005) {
    return 'Nominal (0.00 mm)';
  }
  return kerfMm > 0 ? 'Laser +' : '3D Print -';
}

export function countLayerCutouts(layer: PlateLayer): {
  switches: number;
  stabilizers: number;
  peripherals: number;
  holes: number;
} {
  let switches = 0;
  let stabilizers = 0;
  let peripherals = 0;
  let holes = 0;

  for (const c of layer.cutouts) {
    switch (c.kind) {
      case 'switch':
        switches += 1;
        break;
      case 'stabilizer':
        stabilizers += 1;
        break;
      case 'encoder':
      case 'display':
      case 'trackpad':
      case 'trackball':
      case 'ffc-slot':
        peripherals += 1;
        break;
      case 'mounting-hole':
      case 'sbc-mounting-hole':
      case 'reset-hole':
        holes += 1;
        break;
      case 'relief-cut':
      case 'bezel-window':
      case 'spacer-cavity':
      case 'io-slot':
        break;
    }
  }

  return { switches, stabilizers, peripherals, holes };
}

/**
 * Creates a plain shallow-cloned KeyboardProject view without calling structuredClone
 * on `@stencil/store` Proxy wrappers.
 */
export function toPlainProjectForPlates(project: KeyboardProject): KeyboardProject {
  return {
    ...project,
    layout: {
      meta: {
        ...project.layout.meta,
        background: project.layout.meta.background ? { ...project.layout.meta.background } : null,
      },
      keys: project.layout.keys.map((k) => ({ ...k })),
    },
    hardware: {
      ...project.hardware,
      power: {
        ...project.hardware.power,
        ...(project.hardware.power.batteryDimensionsMm
          ? { batteryDimensionsMm: { ...project.hardware.power.batteryDimensionsMm } }
          : {}),
      },
      peripherals: {
        ...project.hardware.peripherals,
        encoders: project.hardware.peripherals.encoders.map((enc) => ({ ...enc })),
        display: project.hardware.peripherals.display
          ? { ...project.hardware.peripherals.display }
          : null,
        trackpad: project.hardware.peripherals.trackpad
          ? { ...project.hardware.peripherals.trackpad }
          : null,
        trackball: project.hardware.peripherals.trackball
          ? { ...project.hardware.peripherals.trackball }
          : null,
      },
      sbc: {
        ...project.hardware.sbc,
        ...(project.hardware.sbc.customDimensions
          ? {
              customDimensions: {
                ...project.hardware.sbc.customDimensions,
                mountingHoleSpacingMm: {
                  ...project.hardware.sbc.customDimensions.mountingHoleSpacingMm,
                },
                ports: project.hardware.sbc.customDimensions.ports.map((p) => ({ ...p })),
              },
            }
          : {}),
      },
      matrix: {
        ...project.hardware.matrix,
        rowPins: [...project.hardware.matrix.rowPins],
        colPins: [...project.hardware.matrix.colPins],
        keyMap: { ...project.hardware.matrix.keyMap },
      },
    },
    plate: { ...project.plate },
    pcb: {
      ...project.pcb,
      routingRules: { ...project.pcb.routingRules },
      placementOverrides: Object.fromEntries(
        Object.entries(project.pcb.placementOverrides ?? {}).map(([ref, ov]) => [ref, { ...ov }]),
      ),
    },
    case: { ...project.case },
  };
}

export function readSelectValue(event: CustomEvent): string {
  const detail = event.detail as { selectedOption?: HTMLOptionElement } | undefined;
  return detail?.selectedOption?.value ?? '';
}

export function readToggleChecked(event: Event): boolean {
  if ('detail' in event && event.detail && typeof event.detail === 'object') {
    const detail = event.detail as { checked?: boolean };
    return Boolean(detail.checked);
  }
  return false;
}
