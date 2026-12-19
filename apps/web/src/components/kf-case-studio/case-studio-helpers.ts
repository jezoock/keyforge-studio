import type { CaseBox3D, CasePartArtifact } from '@keyforge/case-engine';
import type {
  CaseMaterial,
  CaseMountStyle,
  CaseProfile,
  HeatSetInsertSize,
  KeyboardProject,
} from '@keyforge/core-model';
import type { CameraPresetId, PrintBedSizeMm } from '../kf-viewport-3d/viewport-3d-helpers';

export type CaseInspectorTabId = 'enclosure' | 'view' | 'export';

export const CASE_INSPECTOR_TABS: readonly { id: CaseInspectorTabId; label: string }[] = [
  { id: 'enclosure', label: 'Enclosure' },
  { id: 'view', label: 'View/Cut' },
  { id: 'export', label: 'Export' },
];

export const CASE_MOUNT_STYLE_OPTIONS: readonly { value: CaseMountStyle; label: string }[] = [
  { value: 'tray', label: 'Tray Mount (Single Piece)' },
  { value: 'top-mount', label: 'Top Mount (2-Piece)' },
  { value: 'gasket', label: 'Gasket Mount (2-Piece)' },
  { value: 'sandwich', label: 'Sandwich (Stacked)' },
  { value: 'cyberdeck-clamshell', label: 'Cyberdeck Clamshell' },
];

export const CASE_PROFILE_OPTIONS: readonly { value: CaseProfile; label: string }[] = [
  { value: 'high-profile', label: 'High Profile (5.5 mm lip)' },
  { value: 'low-profile', label: 'Low Profile (2.0 mm lip)' },
  { value: 'floating', label: 'Floating Keys (0 mm lip)' },
];

export const CASE_MATERIAL_OPTIONS: readonly { value: CaseMaterial; label: string }[] = [
  { value: 'pla', label: 'PLA (Matte FDM)' },
  { value: 'petg', label: 'PETG (Satin FDM)' },
  { value: 'abs', label: 'ABS (Smooth FDM)' },
  { value: 'asa', label: 'ASA (UV Matte FDM)' },
  { value: 'resin', label: 'SLA Tough Resin' },
  { value: 'cnc-aluminum', label: 'CNC Aluminum 6061' },
  { value: 'acrylic-stacked', label: 'Stacked Frosted Acrylic' },
  { value: 'wood', label: 'CNC Hardwood' },
];

export const HEAT_SET_INSERT_OPTIONS: readonly { value: HeatSetInsertSize; label: string }[] = [
  { value: 'm2', label: 'M2 (Ø3.2 mm pocket)' },
  { value: 'm2.5', label: 'M2.5 (Ø4.0 mm pocket)' },
  { value: 'm3', label: 'M3 (Ø4.6 mm pocket)' },
];

export interface CaseColorSwatch {
  label: string;
  hex: string;
}

export const CASE_COLOR_SWATCHES: readonly CaseColorSwatch[] = [
  { label: 'Obsidian', hex: '#24292e' },
  { label: 'Slate', hex: '#475569' },
  { label: 'Silver Anodized', hex: '#cbd5e1' },
  { label: 'Glacier White', hex: '#f1f5f9' },
  { label: 'Midnight Blue', hex: '#1e3a5f' },
  { label: 'Forest Green', hex: '#1f4b3a' },
  { label: 'Crimson', hex: '#7f1d1d' },
  { label: 'Walnut', hex: '#6b4423' },
];

export const PRINT_BED_OPTIONS: readonly { sizeMm: PrintBedSizeMm; label: string }[] = [
  { sizeMm: 220, label: '220 mm' },
  { sizeMm: 256, label: '256 mm' },
  { sizeMm: 300, label: '300 mm' },
];

export const CAMERA_PRESETS: readonly { id: CameraPresetId; label: string }[] = [
  { id: 'iso', label: 'Iso' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'rear', label: 'Rear I/O' },
  { id: 'top', label: 'Top' },
  { id: 'bottom', label: 'Bottom' },
];

export const EXPLODED_LAYER_LEGEND: readonly {
  label: string;
  color: string;
  offsetHint: string;
}[] = [
  { label: 'Trackball Retainer Ring', color: '#64748b', offsetHint: '+126 mm' },
  { label: 'Top Case / Upper Deck', color: '#38bdf8', offsetHint: '+114 mm' },
  { label: 'Keycaps (KLE Colors)', color: '#cbd5e1', offsetHint: '+92 mm' },
  { label: 'Switches / Pointers / Display', color: '#0ea5e9', offsetHint: '+74 mm' },
  { label: 'Switch Plate', color: '#d4af37', offsetHint: '+62 mm' },
  { label: 'Poron Plate Foam', color: '#27272a', offsetHint: '+48 mm' },
  { label: 'Keyboard PCB', color: '#14532d', offsetHint: '+32 mm' },
  { label: 'SBC & Cooling / Battery', color: '#15803d', offsetHint: '+14–28 mm' },
  { label: 'Bottom Case (Anchor)', color: '#334155', offsetHint: '0 mm' },
  { label: 'SBC Access Cover', color: '#475569', offsetHint: '−48 mm' },
];

export function sanitizeCaseSlug(projectSlug: string): string {
  const cleaned = projectSlug
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'keyboard';
}

export function formatVolumeCm3(volumeMm3: number): string {
  if (!Number.isFinite(volumeMm3) || volumeMm3 <= 0) {
    return '0.0 cm³';
  }
  return `${(volumeMm3 / 1000).toFixed(1)} cm³`;
}

export function formatEnvelopeMm(bounds: CaseBox3D): string {
  return `${bounds.widthMm.toFixed(0)} × ${bounds.depthMm.toFixed(0)} × ${bounds.heightMm.toFixed(0)} mm`;
}

export function computeTotalVolumeMm3(parts: readonly CasePartArtifact[]): number {
  let sum = 0;
  for (const part of parts) {
    if (Number.isFinite(part.volumeMm3) && part.volumeMm3 > 0) {
      sum += part.volumeMm3;
    }
  }
  return sum;
}

export function getPrintBedFitForSize(
  printBed: { fits220: boolean; fits256: boolean; fits300: boolean },
  sizeMm: PrintBedSizeMm,
): boolean {
  if (sizeMm === 220) {
    return printBed.fits220;
  }
  if (sizeMm === 256) {
    return printBed.fits256;
  }
  return printBed.fits300;
}

/**
 * Produces a plain deep-cloned `KeyboardProject` safe against `@stencil/store` Proxy wrappers
 * and ready for `structuredClone` / Web Worker transfer.
 */
export function toPlainProjectForCase(project: KeyboardProject): KeyboardProject {
  const plainKeyMap: Record<string, { row: number; col: number; duplexHalf?: 0 | 1 }> = {};
  for (const [id, coord] of Object.entries(project.hardware.matrix.keyMap)) {
    plainKeyMap[id] =
      coord.duplexHalf !== undefined
        ? { row: coord.row, col: coord.col, duplexHalf: coord.duplexHalf }
        : { row: coord.row, col: coord.col };
  }

  const plainOverrides: Record<
    string,
    { dxMm: number; dyMm: number; rotationDeg?: number; side?: 'F.Cu' | 'B.Cu' }
  > = {};
  for (const [ref, ov] of Object.entries(project.pcb.placementOverrides ?? {})) {
    plainOverrides[ref] = {
      dxMm: ov.dxMm,
      dyMm: ov.dyMm,
      ...(ov.rotationDeg !== undefined ? { rotationDeg: ov.rotationDeg } : {}),
      ...(ov.side !== undefined ? { side: ov.side } : {}),
    };
  }

  return {
    ...project,
    layout: {
      meta: {
        ...project.layout.meta,
        background: project.layout.meta.background ? { ...project.layout.meta.background } : null,
      },
      keys: project.layout.keys.map((k) => ({
        ...k,
        labels: [...k.labels],
        textColor: [...k.textColor],
        textSize: [...k.textSize],
        matrix: k.matrix
          ? k.matrix.duplexHalf !== undefined
            ? { row: k.matrix.row, col: k.matrix.col, duplexHalf: k.matrix.duplexHalf }
            : { row: k.matrix.row, col: k.matrix.col }
          : null,
      })),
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
        keyMap: plainKeyMap,
      },
    },
    plate: { ...project.plate },
    pcb: {
      ...project.pcb,
      routingRules: { ...project.pcb.routingRules },
      placementOverrides: plainOverrides,
    },
    case: { ...project.case },
    bomOverrides: project.bomOverrides.map((b) => ({ ...b })),
    sourcingPreferences: {
      ...project.sourcingPreferences,
      preferredSuppliers: [...project.sourcingPreferences.preferredSuppliers],
    },
  };
}

/**
 * Computes a deterministic fingerprint of ONLY the geometry-affecting project fields
 * so purely cosmetic edits (e.g. case colorHex / PBR material) update Three.js instantaneously
 * without re-running OpenCASCADE WASM.
 */
export function buildCaseGeometryKey(
  project: KeyboardProject,
  splitEnabled: boolean,
  bedSizeMm: PrintBedSizeMm,
): string {
  const c = project.case;
  const geomPayload = {
    id: project.id,
    mountStyle: c.mountStyle,
    profile: c.profile,
    typingAngleDeg: c.typingAngleDeg,
    frontHeightMm: c.frontHeightMm,
    wallThicknessMm: c.wallThicknessMm,
    bezelWidthMm: c.bezelWidthMm,
    bottomThicknessMm: c.bottomThicknessMm,
    internalClearanceMm: c.internalClearanceMm,
    cornerRadiusMm: c.cornerRadiusMm,
    heatSetInsertSize: c.heatSetInsertSize,
    includeWristRest: c.includeWristRest,
    wristRestDepthMm: c.wristRestDepthMm,
    splitEnabled,
    bedSizeMm,
    plateThicknessMm: project.plate.thicknessMm,
    plateEdgeMarginMm: project.plate.edgeMarginMm,
    plateMountStyle: project.plate.mountStyle,
    plateGasketTabCount: project.plate.gasketTabCount,
    pcbThicknessMm: project.pcb.thicknessMm,
    pcbUsbSide: project.pcb.usbCutoutSide,
    pcbControllerPlacement: project.pcb.controllerPlacement,
    pcbEdgeMarginMm: project.pcb.edgeMarginMm,
    switchType: project.hardware.switchType,
    power: project.hardware.power,
    peripherals: project.hardware.peripherals,
    sbc: project.hardware.sbc,
    layoutKeys: project.layout.keys.map((k) => [
      k.id,
      k.x,
      k.y,
      k.w,
      k.h,
      k.x2,
      k.y2,
      k.w2,
      k.h2,
      k.rotationAngle,
      k.rotationX,
      k.rotationY,
      k.role,
      k.decal,
    ]),
  };
  return JSON.stringify(geomPayload);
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
