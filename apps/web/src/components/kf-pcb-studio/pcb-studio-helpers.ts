import type {
  KeyboardProject,
  PcbAutoRouteEngine,
  PcbControllerPlacement,
  PcbEdgeCutShape,
  PcbFinish,
  PcbSilkscreenColor,
  PcbSolderMaskColor,
  Point2D,
} from '@keyforge/core-model';
import type {
  PcbComponentBlock,
  PcbComponentMetadata,
  PcbDesign,
  PcbOutline,
} from '@keyforge/pcb-engine';

export type PcbInspectorTabId = 'board' | 'placement' | 'pinout' | 'routing';

export type PcbLayerToggleId =
  'fCu' | 'bCu' | 'pads' | 'vias' | 'silk' | 'edge' | 'keepouts' | 'zones' | 'ratsnest' | 'drc';

export type PcbLayerVisibility = Record<PcbLayerToggleId, boolean>;

export const DEFAULT_PCB_LAYER_VISIBILITY: PcbLayerVisibility = {
  fCu: true,
  bCu: true,
  pads: true,
  vias: true,
  silk: true,
  edge: true,
  keepouts: true,
  zones: true,
  ratsnest: true,
  drc: true,
};

export interface PcbLayerDef {
  id: PcbLayerToggleId;
  label: string;
  swatchColor: string;
}

export const PCB_LAYER_DEFS: readonly PcbLayerDef[] = [
  { id: 'fCu', label: 'F.Cu Tracks', swatchColor: '#ef4444' },
  { id: 'bCu', label: 'B.Cu Tracks', swatchColor: '#3b82f6' },
  { id: 'pads', label: 'Copper Pads', swatchColor: '#eab308' },
  { id: 'vias', label: 'Plated Vias', swatchColor: '#38bdf8' },
  { id: 'silk', label: 'Silkscreen & Ref', swatchColor: '#e2e8f0' },
  { id: 'edge', label: 'Edge.Cuts', swatchColor: '#f59e0b' },
  { id: 'keepouts', label: 'Keepout Zones', swatchColor: '#f43f5e' },
  { id: 'zones', label: 'Copper Pours', swatchColor: '#10b981' },
  { id: 'ratsnest', label: 'Airwires', swatchColor: '#94a3b8' },
  { id: 'drc', label: 'DRC Markers', swatchColor: '#dc2626' },
];

export const PCB_INSPECTOR_TABS: readonly { id: PcbInspectorTabId; label: string }[] = [
  { id: 'board', label: 'Board & Rules' },
  { id: 'placement', label: 'Placement' },
  { id: 'pinout', label: 'Pinout & Buses' },
  { id: 'routing', label: 'Route & Export' },
];

export const PCB_FINISH_OPTIONS: readonly { value: PcbFinish; label: string }[] = [
  { value: 'enig', label: 'ENIG (Immersion Gold)' },
  { value: 'lead-free-hasl', label: 'Lead-Free HASL' },
  { value: 'hasl', label: 'HASL (Leaded)' },
];

export interface PcbMaskColorDef {
  value: PcbSolderMaskColor;
  label: string;
  fillHex: string;
  borderHex: string;
}

export const PCB_MASK_COLORS: readonly PcbMaskColorDef[] = [
  { value: 'matte-black', label: 'Matte Black', fillHex: '#181a20', borderHex: '#334155' },
  { value: 'black', label: 'Gloss Black', fillHex: '#0b0e14', borderHex: '#334155' },
  { value: 'green', label: 'Classic Green', fillHex: '#14532d', borderHex: '#22c55e' },
  { value: 'blue', label: 'Royal Blue', fillHex: '#1e3a8a', borderHex: '#3b82f6' },
  { value: 'red', label: 'Crimson Red', fillHex: '#7f1d1d', borderHex: '#ef4444' },
  { value: 'purple', label: 'Violet Purple', fillHex: '#4c1d95', borderHex: '#a855f7' },
  { value: 'white', label: 'Alpine White', fillHex: '#e2e8f0', borderHex: '#94a3b8' },
  { value: 'yellow', label: 'Amber Yellow', fillHex: '#854d0e', borderHex: '#eab308' },
];

export const PCB_SILKSCREEN_OPTIONS: readonly { value: PcbSilkscreenColor; label: string }[] = [
  { value: 'white', label: 'White' },
  { value: 'black', label: 'Black' },
];

export const PCB_EDGE_SHAPE_OPTIONS: readonly { value: PcbEdgeCutShape; label: string }[] = [
  { value: 'rounded', label: 'Rounded Corners' },
  { value: 'rectangular', label: 'Rectangular' },
  { value: 'tight-contour', label: 'Tight Contour' },
];

export const PCB_CONTROLLER_PLACEMENT_OPTIONS: readonly {
  value: PcbControllerPlacement;
  label: string;
}[] = [
  { value: 'top-center', label: 'Top Center' },
  { value: 'top-left', label: 'Top Left' },
  { value: 'top-right', label: 'Top Right' },
  { value: 'under-spacebar', label: 'Under Spacebar' },
  { value: 'bottom-center', label: 'Bottom Center' },
];

export const PCB_USB_SIDE_OPTIONS: readonly {
  value: 'top' | 'left' | 'right';
  label: string;
}[] = [
  { value: 'top', label: 'Top Edge' },
  { value: 'left', label: 'Left Edge' },
  { value: 'right', label: 'Right Edge' },
];

export const PCB_AUTOROUTE_ENGINE_OPTIONS: readonly {
  value: PcbAutoRouteEngine;
  label: string;
}[] = [
  { value: 'freerouting', label: 'Freerouting (.dsn/.ses)' },
  { value: 'fastroute', label: 'FastRoute CLI' },
  { value: 'manual', label: 'Manual / Embedded' },
];

export const PCB_THICKNESS_PRESETS: readonly number[] = [0.8, 1.2, 1.6, 2.0];

export function getSolderMaskFill(color: PcbSolderMaskColor): string {
  return PCB_MASK_COLORS.find((c) => c.value === color)?.fillHex ?? '#181a20';
}

export function getSilkscreenStroke(
  silkColor: PcbSilkscreenColor,
  showSolderMask: boolean,
  theme: 'dark' | 'light',
): string {
  if (!showSolderMask) {
    return theme === 'dark' ? '#cbd5e1' : '#334155';
  }
  return silkColor === 'black' ? '#0f172a' : '#f1f5f9';
}

export function getModuleBlockColor(block: PcbComponentBlock): string {
  switch (block) {
    case 'mcu':
      return '#38bdf8';
    case 'power':
      return '#22c55e';
    case 'peripherals':
      return '#a855f7';
    case 'sbc':
      return '#f97316';
    case 'rgb':
      return '#ec4899';
    case 'matrix':
      return '#64748b';
    case 'mechanical':
      return '#94a3b8';
  }
}

export function getKeyModules(design: PcbDesign): PcbComponentMetadata[] {
  return design.components.filter(
    (c) =>
      c.onBoard &&
      (c.block === 'mcu' || c.block === 'power' || c.block === 'peripherals' || c.block === 'sbc'),
  );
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

function mod2Pi(angle: number): number {
  const twoPi = Math.PI * 2;
  const r = angle % twoPi;
  return r < 0 ? r + twoPi : r;
}

function arcSegmentToSvgCommand(start: Point2D, mid: Point2D, end: Point2D): string {
  const x1 = start.x;
  const y1 = start.y;
  const xm = mid.x;
  const ym = mid.y;
  const x2 = end.x;
  const y2 = end.y;

  const d = 2 * (x1 * (ym - y2) + xm * (y2 - y1) + x2 * (y1 - ym));
  if (Math.abs(d) < 1e-7) {
    return `L ${x2.toFixed(3)} ${y2.toFixed(3)}`;
  }

  const s1 = x1 * x1 + y1 * y1;
  const sm = xm * xm + ym * ym;
  const s2 = x2 * x2 + y2 * y2;
  const ux = (s1 * (ym - y2) + sm * (y2 - y1) + s2 * (y1 - ym)) / d;
  const uy = (s1 * (x2 - xm) + sm * (x1 - x2) + s2 * (xm - x1)) / d;
  const radius = Math.hypot(x1 - ux, y1 - uy);

  if (!Number.isFinite(radius) || radius < 1e-5) {
    return `L ${x2.toFixed(3)} ${y2.toFixed(3)}`;
  }

  const a1 = Math.atan2(y1 - uy, x1 - ux);
  const am = Math.atan2(ym - uy, xm - ux);
  const a2 = Math.atan2(y2 - uy, x2 - ux);

  const cw12 = mod2Pi(a2 - a1);
  const cw1m = mod2Pi(am - a1);
  const sweepFlag = cw1m <= cw12 + 1e-5 ? 1 : 0;
  const span = sweepFlag === 1 ? cw12 : Math.PI * 2 - cw12;
  const largeArcFlag = span > Math.PI ? 1 : 0;

  return `A ${radius.toFixed(3)} ${radius.toFixed(3)} 0 ${largeArcFlag} ${sweepFlag} ${x2.toFixed(3)} ${y2.toFixed(3)}`;
}

/**
 * Converts a `PcbOutline` (line + 3-point arc segments, or polygon fallback) into an exact closed SVG path.
 */
export function outlineToSvgPath(outline: PcbOutline): string {
  if (outline.segments.length === 0) {
    return polygonToSvgPath(outline.polygon);
  }

  const parts: string[] = [];
  let penX = Number.NaN;
  let penY = Number.NaN;

  for (let i = 0; i < outline.segments.length; i++) {
    const seg = outline.segments[i];
    if (!seg) continue;

    if (
      i === 0 ||
      !Number.isFinite(penX) ||
      Math.hypot(seg.start.x - penX, seg.start.y - penY) > 0.02
    ) {
      parts.push(`M ${seg.start.x.toFixed(3)} ${seg.start.y.toFixed(3)}`);
    }

    if (seg.kind === 'line') {
      parts.push(`L ${seg.end.x.toFixed(3)} ${seg.end.y.toFixed(3)}`);
    } else {
      parts.push(arcSegmentToSvgCommand(seg.start, seg.mid, seg.end));
    }

    penX = seg.end.x;
    penY = seg.end.y;
  }

  parts.push('Z');
  return parts.join(' ');
}

export function formatComponentHudText(comp: PcbComponentMetadata): string {
  const lcscPart = comp.lcsc ? ` · ${comp.lcsc}` : '';
  return `${comp.ref} · ${comp.value} · ${comp.footprintName} · ${comp.side} · (${comp.x.toFixed(1)}, ${comp.y.toFixed(1)}) mm${lcscPart}`;
}

/**
 * Produces a plain deep-cloned `KeyboardProject` safe against `@stencil/store` Proxy wrappers
 * and ready for `structuredClone` / Web Worker transfer.
 */
export function toPlainProjectForPcb(project: KeyboardProject): KeyboardProject {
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
