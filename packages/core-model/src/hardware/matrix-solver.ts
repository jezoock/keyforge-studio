import type {
  DisplayModel,
  HardwareConfig,
  MatrixMode,
  MatrixTopology,
  TrackballModel,
  TrackpadModel,
} from '../schema/hardware.js';
import type { KeyMatrixCoord, KleLayout, PhysicalKey } from '../schema/kle.js';
import { type BatterySpec, type ChargerSpec, getBatterySpec, getChargerSpec } from './batteries.js';
import {
  type ControllerSpec,
  getControllerSpec,
  type PinCapability,
  type PinKind,
} from './controllers.js';
import { getSbcSpec, type SbcSpec } from './sbc-specs.js';

export type HardwareDiagnosticSeverity = 'error' | 'warning' | 'info';

export type QuickFixCode =
  | 'switch-compact-matrix'
  | 'enable-duplex-matrix'
  | 'switch-nicenano'
  | 'upgrade-controller'
  | 'switch-mcp73831'
  | 'switch-ups-5v'
  | 'enable-fan-30mm'
  | 'disable-rgb';

export interface HardwareDiagnostic {
  severity: HardwareDiagnosticSeverity;
  code: string;
  title: string;
  message: string;
  quickFix?: {
    code: QuickFixCode;
    label: string;
  };
}

export type PinRole =
  | 'matrix-row'
  | 'matrix-col'
  | 'i2c-sda'
  | 'i2c-scl'
  | 'spi-mosi'
  | 'spi-miso'
  | 'spi-sck'
  | 'spi-cs'
  | 'peripheral-int'
  | 'encoder-a'
  | 'encoder-b'
  | 'rgb-data'
  | 'uart-tx'
  | 'uart-rx'
  | 'power'
  | 'gnd'
  | 'reset'
  | 'raw'
  | 'free';

export interface ControllerPinAssignment {
  side: 'left' | 'right';
  position: number;
  label: string;
  mcuPin?: string;
  kind: PinKind;
  role: PinRole;
  signal: string;
  owner?: string;
}

export interface PinAllocationBreakdown {
  category: string;
  count: number;
  pins: string[];
  notes: string;
}

export interface I2cDeviceInfo {
  id: string;
  name: string;
  address: string;
  addressNum: number;
  extraPin?: { signal: string; mcuPin: string | null };
}

export interface SpiDeviceInfo {
  id: string;
  name: string;
  needsMiso: boolean;
  csPin: string | null;
  extraPin?: { signal: string; mcuPin: string | null };
}

export interface SolvedSwitchEntry {
  keyId: string;
  label: string;
  source: 'switch' | 'encoder-push';
  row: number;
  col: number;
  duplexHalf?: 0 | 1;
  centerX: number;
  centerY: number;
}

export interface GeometricVsCompactComparison {
  geometricRows: number;
  geometricCols: number;
  geometricPins: number;
  compactRows: number;
  compactCols: number;
  compactPins: number;
  savedPins: number;
  duplexCompactRows: number;
  duplexCompactCols: number;
  duplexCompactPins: number;
  duplexSavedVsCompact: number;
}

export interface PowerBreakdownEntry {
  label: string;
  avgMa: number;
  peakMa: number;
  notes?: string;
}

export interface PowerBudgetResult {
  keyboardAvgMa: number;
  keyboardPeakMa: number;
  sbcTypicalW: number;
  sbcPeakW: number;
  totalAvgW: number;
  totalPeakW: number;
  batteryCapacityMah: number;
  batteryWh: number;
  estimatedHours: number | null;
  estimatedWorkdays: number | null;
  breakdown: PowerBreakdownEntry[];
}

export interface HardwarePlanResult {
  controller: ControllerSpec;
  battery: BatterySpec | null;
  charger: ChargerSpec | null;
  sbc: SbcSpec | null;
  matrix: {
    mode: MatrixMode;
    topology: MatrixTopology;
    rows: number;
    cols: number;
    rowPins: string[];
    colPins: string[];
    keyMap: Record<string, KeyMatrixCoord>;
    entries: SolvedSwitchEntry[];
    switchCount: number;
    encoderPushCount: number;
    totalNodes: number;
    matrixPinCount: number;
    geometricVsCompact: GeometricVsCompactComparison;
  };
  pins: {
    availableGpio: number;
    usedGpio: number;
    freeGpio: number;
    overflow: number;
    assignments: ControllerPinAssignment[];
    breakdown: PinAllocationBreakdown[];
  };
  buses: {
    i2c: {
      enabled: boolean;
      sda: string | null;
      scl: string | null;
      devices: I2cDeviceInfo[];
      conflicts: { address: string; devices: string[] }[];
    };
    spi: {
      enabled: boolean;
      mosi: string | null;
      sck: string | null;
      miso: string | null;
      devices: SpiDeviceInfo[];
    };
    uart: {
      enabled: boolean;
      tx: string | null;
      rx: string | null;
    };
  };
  power: PowerBudgetResult;
  diagnostics: HardwareDiagnostic[];
  errorCount: number;
  warningCount: number;
  infoCount: number;
}

interface RawMatrixNode {
  keyId: string;
  label: string;
  source: 'switch' | 'encoder-push';
  centerX: number;
  centerY: number;
}

const ROW_TOLERANCE_U = 0.45;
const RGB_AVG_MA_PER_LED = 12;
const RGB_PEAK_MA_PER_LED = 30;
const WORKDAY_HOURS = 8;

const DISPLAY_LABELS: Record<DisplayModel, string> = {
  'ssd1306-091': 'OLED SSD1306 0.91"',
  'ssd1306-096': 'OLED SSD1306 0.96"',
  'nice-view': 'nice!view Sharp LCD',
};

const TRACKPAD_LABELS: Record<TrackpadModel, string> = {
  'azoteq-tps43': 'Azoteq TPS43',
  'azoteq-tps65': 'Azoteq TPS65',
  'cirque-23': 'Cirque 23mm',
  'cirque-35': 'Cirque 35mm',
  'cirque-40': 'Cirque 40mm',
};

const TRACKBALL_LABELS: Record<TrackballModel, string> = {
  'pmw3360-25': 'PMW3360 25mm',
  'pmw3360-34': 'PMW3360 34mm',
  'pmw3360-38': 'PMW3360 38mm',
  'pmw3389-34': 'PMW3389 34mm',
  'pimoroni-i2c': 'Pimoroni Trackball',
};

function getKeyPrimaryLabel(key: PhysicalKey): string {
  const first = key.labels.find((l) => l.trim().length > 0);
  if (!first) {
    return key.id;
  }
  return first.replace(/\n/g, ' ');
}

function getKeyCenterU(key: PhysicalKey): { x: number; y: number } {
  const localX = key.x + key.w / 2;
  const localY = key.y + key.h / 2;
  if (key.rotationAngle === 0) {
    return { x: localX, y: localY };
  }
  const rad = (key.rotationAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = localX - key.rotationX;
  const dy = localY - key.rotationY;
  return {
    x: key.rotationX + dx * cos - dy * sin,
    y: key.rotationY + dx * sin + dy * cos,
  };
}

function collectMatrixNodes(
  layout: KleLayout,
  hardware: HardwareConfig,
): {
  nodes: RawMatrixNode[];
  switchCount: number;
  encoderPushCount: number;
} {
  const nodes: RawMatrixNode[] = [];
  let maxX = 0;

  for (const key of layout.keys) {
    const center = getKeyCenterU(key);
    if (center.x > maxX) {
      maxX = center.x;
    }
    if (key.role === 'switch' && !key.decal) {
      nodes.push({
        keyId: key.id,
        label: getKeyPrimaryLabel(key),
        source: 'switch',
        centerX: center.x,
        centerY: center.y,
      });
    }
  }

  const switchCount = nodes.length;
  let encoderPushCount = 0;
  const keyById = new Map<string, PhysicalKey>(layout.keys.map((key) => [key.id, key]));

  hardware.peripherals.encoders.forEach((encoder, idx) => {
    if (!encoder.pushSwitch) {
      return;
    }
    encoderPushCount += 1;
    const boundKey = encoder.keyId ? keyById.get(encoder.keyId) : undefined;
    const center = boundKey ? getKeyCenterU(boundKey) : { x: maxX + 1 + idx, y: 0 };
    nodes.push({
      keyId: `enc-push:${encoder.id}`,
      label: `ENC${idx + 1} Push`,
      source: 'encoder-push',
      centerX: center.x,
      centerY: center.y,
    });
  });

  return { nodes, switchCount, encoderPushCount };
}

function groupByGeometricRows(nodes: readonly RawMatrixNode[]): RawMatrixNode[][] {
  if (nodes.length === 0) {
    return [];
  }
  const sortedByY = [...nodes].sort((a, b) => {
    if (a.centerY !== b.centerY) {
      return a.centerY - b.centerY;
    }
    return a.centerX - b.centerX;
  });

  const rows: RawMatrixNode[][] = [];
  let currentRow: RawMatrixNode[] = [];
  let refY = 0;

  for (const node of sortedByY) {
    if (currentRow.length === 0) {
      currentRow = [node];
      refY = node.centerY;
      continue;
    }
    if (Math.abs(node.centerY - refY) <= ROW_TOLERANCE_U) {
      currentRow.push(node);
    } else {
      currentRow.sort((a, b) => a.centerX - b.centerX);
      rows.push(currentRow);
      currentRow = [node];
      refY = node.centerY;
    }
  }

  if (currentRow.length > 0) {
    currentRow.sort((a, b) => a.centerX - b.centerX);
    rows.push(currentRow);
  }

  return rows;
}

function computeCompactDims(
  count: number,
  topology: MatrixTopology,
): { rows: number; cols: number } {
  if (count <= 0) {
    return { rows: 0, cols: 0 };
  }
  if (topology === 'duplex') {
    const half = Math.ceil(count / 2);
    const rows = Math.ceil(Math.sqrt(half));
    const cols = Math.ceil(half / rows);
    return { rows, cols };
  }
  const rows = Math.ceil(Math.sqrt(count));
  const cols = Math.ceil(count / rows);
  return { rows, cols };
}

function solveMatrixLayout(
  nodes: readonly RawMatrixNode[],
  mode: MatrixMode,
  topology: MatrixTopology,
  existingKeyMap: Readonly<Record<string, KeyMatrixCoord>>,
): {
  rows: number;
  cols: number;
  entries: SolvedSwitchEntry[];
  keyMap: Record<string, KeyMatrixCoord>;
  geometricVsCompact: GeometricVsCompactComparison;
} {
  const geoRows = groupByGeometricRows(nodes);
  const geometricRows = geoRows.length;
  const geometricCols = geoRows.reduce((max, row) => Math.max(max, row.length), 0);
  const geometricPins = geometricRows + geometricCols;

  const compactDims = computeCompactDims(nodes.length, 'standard');
  const compactPins = compactDims.rows + compactDims.cols;

  const duplexCompactDims = computeCompactDims(nodes.length, 'duplex');
  const duplexCompactPins = duplexCompactDims.rows + duplexCompactDims.cols;

  const geometricVsCompact: GeometricVsCompactComparison = {
    geometricRows,
    geometricCols,
    geometricPins,
    compactRows: compactDims.rows,
    compactCols: compactDims.cols,
    compactPins,
    savedPins: Math.max(0, geometricPins - compactPins),
    duplexCompactRows: duplexCompactDims.rows,
    duplexCompactCols: duplexCompactDims.cols,
    duplexCompactPins,
    duplexSavedVsCompact: Math.max(0, compactPins - duplexCompactPins),
  };

  if (nodes.length === 0) {
    return {
      rows: 0,
      cols: 0,
      entries: [],
      keyMap: {},
      geometricVsCompact,
    };
  }

  const entries: SolvedSwitchEntry[] = [];
  const keyMap: Record<string, KeyMatrixCoord> = {};

  if (mode === 'geometric') {
    let maxCol = 0;
    geoRows.forEach((rowNodes, rowIdx) => {
      rowNodes.forEach((node, colIdx) => {
        if (topology === 'duplex') {
          const col = Math.floor(colIdx / 2);
          const duplexHalf = (colIdx % 2) as 0 | 1;
          if (col > maxCol) {
            maxCol = col;
          }
          const coord: KeyMatrixCoord = { row: rowIdx, col, duplexHalf };
          keyMap[node.keyId] = coord;
          entries.push({ ...node, row: rowIdx, col, duplexHalf });
        } else {
          if (colIdx > maxCol) {
            maxCol = colIdx;
          }
          const coord: KeyMatrixCoord = { row: rowIdx, col: colIdx };
          keyMap[node.keyId] = coord;
          entries.push({ ...node, row: rowIdx, col: colIdx });
        }
      });
    });

    return {
      rows: geoRows.length,
      cols: maxCol + 1,
      entries,
      keyMap,
      geometricVsCompact,
    };
  }

  if (mode === 'compact') {
    const readingOrder = geoRows.flat();
    const { rows, cols } = computeCompactDims(readingOrder.length, topology);
    readingOrder.forEach((node, idx) => {
      if (topology === 'duplex') {
        const cell = Math.floor(idx / 2);
        const row = Math.floor(cell / cols);
        const col = cell % cols;
        const duplexHalf = (idx % 2) as 0 | 1;
        keyMap[node.keyId] = { row, col, duplexHalf };
        entries.push({ ...node, row, col, duplexHalf });
      } else {
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        keyMap[node.keyId] = { row, col };
        entries.push({ ...node, row, col });
      }
    });

    return {
      rows,
      cols,
      entries,
      keyMap,
      geometricVsCompact,
    };
  }

  // Manual mode: preserve valid non-colliding entries, then auto-fill remaining
  const occupied = new Set<string>();
  const unassigned: RawMatrixNode[] = [];
  let maxRow = 0;
  let maxCol = 0;

  const slotKey = (row: number, col: number, half?: 0 | 1): string =>
    topology === 'duplex' ? `${row}:${col}:${half ?? 0}` : `${row}:${col}`;

  for (const node of nodes) {
    const candidate = existingKeyMap[node.keyId];
    if (
      candidate &&
      Number.isInteger(candidate.row) &&
      Number.isInteger(candidate.col) &&
      candidate.row >= 0 &&
      candidate.col >= 0
    ) {
      const half: 0 | 1 | undefined =
        topology === 'duplex' ? (candidate.duplexHalf === 1 ? 1 : 0) : undefined;
      const key = slotKey(candidate.row, candidate.col, half);
      if (!occupied.has(key)) {
        occupied.add(key);
        if (candidate.row > maxRow) maxRow = candidate.row;
        if (candidate.col > maxCol) maxCol = candidate.col;
        const coord: KeyMatrixCoord =
          half !== undefined
            ? { row: candidate.row, col: candidate.col, duplexHalf: half }
            : { row: candidate.row, col: candidate.col };
        keyMap[node.keyId] = coord;
        entries.push({
          ...node,
          row: candidate.row,
          col: candidate.col,
          ...(half !== undefined ? { duplexHalf: half } : {}),
        });
        continue;
      }
    }
    unassigned.push(node);
  }

  if (unassigned.length > 0) {
    const targetDims = computeCompactDims(nodes.length, topology);
    const scanCols = Math.max(maxCol + 1, targetDims.cols);
    const halves: readonly (0 | 1 | undefined)[] = topology === 'duplex' ? [0, 1] : [undefined];

    let searchRow = 0;
    let searchCol = 0;
    let halfIdx = 0;

    for (const node of unassigned) {
      while (true) {
        const half = halves[halfIdx];
        const key = slotKey(searchRow, searchCol, half);
        if (!occupied.has(key)) {
          occupied.add(key);
          if (searchRow > maxRow) maxRow = searchRow;
          if (searchCol > maxCol) maxCol = searchCol;
          const coord: KeyMatrixCoord =
            half !== undefined
              ? { row: searchRow, col: searchCol, duplexHalf: half }
              : { row: searchRow, col: searchCol };
          keyMap[node.keyId] = coord;
          entries.push({
            ...node,
            row: searchRow,
            col: searchCol,
            ...(half !== undefined ? { duplexHalf: half } : {}),
          });
          break;
        }
        halfIdx += 1;
        if (halfIdx >= halves.length) {
          halfIdx = 0;
          searchCol += 1;
          if (searchCol >= scanCols) {
            searchCol = 0;
            searchRow += 1;
          }
        }
      }
    }
  }

  entries.sort((a, b) => {
    if (a.row !== b.row) return a.row - b.row;
    if (a.col !== b.col) return a.col - b.col;
    return (a.duplexHalf ?? 0) - (b.duplexHalf ?? 0);
  });

  return {
    rows: maxRow + 1,
    cols: maxCol + 1,
    entries,
    keyMap,
    geometricVsCompact,
  };
}

interface PinAllocator {
  controller: ControllerSpec;
  usedByPin: Map<string, { role: PinRole; signal: string; owner: string }>;
  requiredCount: number;
  reserveExact: (mcuPin: string, role: PinRole, signal: string, owner: string) => string | null;
  allocate: (
    role: PinRole,
    signal: string,
    owner: string,
    preferredCapability?: PinCapability,
  ) => string | null;
  buildAssignments: () => ControllerPinAssignment[];
}

function createPinAllocator(controller: ControllerSpec): PinAllocator {
  const usedByPin = new Map<string, { role: PinRole; signal: string; owner: string }>();
  const gpioPins = controller.pins.filter(
    (pin): pin is typeof pin & { mcuPin: string } =>
      pin.kind === 'gpio' && typeof pin.mcuPin === 'string',
  );
  const gpioSet = new Set(gpioPins.map((p) => p.mcuPin));

  const allocateFree = (
    role: PinRole,
    signal: string,
    owner: string,
    preferredCapability?: PinCapability,
  ): string | null => {
    if (preferredCapability) {
      const capMatch = gpioPins.find(
        (pin) => !usedByPin.has(pin.mcuPin) && pin.capabilities.includes(preferredCapability),
      );
      if (capMatch) {
        usedByPin.set(capMatch.mcuPin, { role, signal, owner });
        return capMatch.mcuPin;
      }
    }
    const free = gpioPins.find((pin) => !usedByPin.has(pin.mcuPin));
    if (!free) {
      return null;
    }
    usedByPin.set(free.mcuPin, { role, signal, owner });
    return free.mcuPin;
  };

  const allocator: PinAllocator = {
    controller,
    usedByPin,
    requiredCount: 0,
    reserveExact(mcuPin, role, signal, owner) {
      allocator.requiredCount += 1;
      if (!gpioSet.has(mcuPin) || usedByPin.has(mcuPin)) {
        return allocateFree(role, signal, owner);
      }
      usedByPin.set(mcuPin, { role, signal, owner });
      return mcuPin;
    },
    allocate(role, signal, owner, preferredCapability) {
      allocator.requiredCount += 1;
      return allocateFree(role, signal, owner, preferredCapability);
    },
    buildAssignments() {
      return controller.pins.map((pin) => {
        if (pin.kind !== 'gpio' || !pin.mcuPin) {
          const role: PinRole =
            pin.kind === 'power'
              ? 'power'
              : pin.kind === 'gnd'
                ? 'gnd'
                : pin.kind === 'reset'
                  ? 'reset'
                  : 'raw';
          return {
            side: pin.side,
            position: pin.position,
            label: pin.label,
            kind: pin.kind,
            role,
            signal: pin.label,
          };
        }
        const assigned = usedByPin.get(pin.mcuPin);
        if (!assigned) {
          return {
            side: pin.side,
            position: pin.position,
            label: pin.label,
            mcuPin: pin.mcuPin,
            kind: pin.kind,
            role: 'free',
            signal: 'FREE',
          };
        }
        return {
          side: pin.side,
          position: pin.position,
          label: pin.label,
          mcuPin: pin.mcuPin,
          kind: pin.kind,
          role: assigned.role,
          signal: assigned.signal,
          owner: assigned.owner,
        };
      });
    },
  };

  return allocator;
}

function collectBusDevices(hardware: HardwareConfig): {
  i2cDevices: { id: string; name: string; addressNum: number; extraSignal?: string }[];
  spiDevices: { id: string; name: string; needsMiso: boolean; extraSignal?: string }[];
} {
  const i2cDevices: { id: string; name: string; addressNum: number; extraSignal?: string }[] = [];
  const spiDevices: { id: string; name: string; needsMiso: boolean; extraSignal?: string }[] = [];
  const { display, trackpad, trackball } = hardware.peripherals;

  if (display) {
    const label = DISPLAY_LABELS[display.model];
    if (display.bus === 'i2c') {
      i2cDevices.push({ id: 'display', name: label, addressNum: 0x3c });
    } else {
      spiDevices.push({ id: 'display', name: label, needsMiso: false });
    }
  }

  if (trackpad) {
    const label = TRACKPAD_LABELS[trackpad.model];
    const isAzoteq = trackpad.model === 'azoteq-tps43' || trackpad.model === 'azoteq-tps65';
    if (trackpad.bus === 'i2c') {
      i2cDevices.push({
        id: 'trackpad',
        name: label,
        addressNum: isAzoteq ? 0x74 : 0x2a,
        extraSignal: isAzoteq ? 'TPS_RDY' : 'CIRQUE_DR',
      });
    } else {
      spiDevices.push({
        id: 'trackpad',
        name: label,
        needsMiso: true,
        extraSignal: isAzoteq ? 'TPS_RDY' : 'CIRQUE_DR',
      });
    }
  }

  if (trackball) {
    const label = TRACKBALL_LABELS[trackball.model];
    if (trackball.bus === 'i2c') {
      i2cDevices.push({
        id: 'trackball',
        name: label,
        addressNum: 0x0a,
        extraSignal: 'TB_INT',
      });
    } else {
      spiDevices.push({
        id: 'trackball',
        name: label,
        needsMiso: true,
        extraSignal: 'PMW_MOTION',
      });
    }
  }

  if (hardware.power.enabled && hardware.power.fuelGauge) {
    i2cDevices.push({
      id: 'fuel-gauge',
      name: 'MAX17048 Fuel Gauge',
      addressNum: 0x36,
    });
  }

  return { i2cDevices, spiDevices };
}

function formatI2cAddr(addr: number): string {
  return `0x${addr.toString(16).toUpperCase().padStart(2, '0')}`;
}

function computePowerBudget(
  hardware: HardwareConfig,
  controller: ControllerSpec,
  battery: BatterySpec | null,
  sbc: SbcSpec | null,
  switchCount: number,
): PowerBudgetResult {
  const isBle = hardware.connectivity === 'wireless-ble';
  const breakdown: PowerBreakdownEntry[] = [];

  const mcuAvg =
    isBle && controller.bleAvgCurrentMa !== undefined
      ? controller.bleAvgCurrentMa
      : controller.wiredAvgCurrentMa;
  const mcuPeak =
    isBle && controller.blePeakCurrentMa !== undefined
      ? controller.blePeakCurrentMa
      : controller.wiredPeakCurrentMa;
  breakdown.push({
    label: `${controller.shortName} (${isBle ? 'BLE' : 'USB'})`,
    avgMa: mcuAvg,
    peakMa: mcuPeak,
  });

  const { display, trackpad, trackball, encoders, rgbPerKey, rgbUnderglow } = hardware.peripherals;

  if (display) {
    const isNiceView = display.model === 'nice-view';
    breakdown.push({
      label: DISPLAY_LABELS[display.model],
      avgMa: isNiceView ? 0.05 : 12,
      peakMa: isNiceView ? 0.2 : 20,
    });
  }

  if (trackpad) {
    const isAzoteq = trackpad.model === 'azoteq-tps43' || trackpad.model === 'azoteq-tps65';
    breakdown.push({
      label: TRACKPAD_LABELS[trackpad.model],
      avgMa: isAzoteq ? 1.5 : 2.5,
      peakMa: isAzoteq ? 4 : 6,
    });
  }

  if (trackball) {
    const isPimoroni = trackball.model === 'pimoroni-i2c';
    breakdown.push({
      label: TRACKBALL_LABELS[trackball.model],
      avgMa: isPimoroni ? 5 : 12,
      peakMa: isPimoroni ? 10 : 25,
    });
  }

  if (encoders.length > 0) {
    breakdown.push({
      label: `EC11 Encoders (×${encoders.length})`,
      avgMa: Math.round(encoders.length * 0.1 * 100) / 100,
      peakMa: Math.round(encoders.length * 0.5 * 100) / 100,
    });
  }

  if (hardware.power.enabled && hardware.power.fuelGauge) {
    breakdown.push({
      label: 'MAX17048 Fuel Gauge',
      avgMa: 0.02,
      peakMa: 0.05,
    });
  }

  const perKeyLeds = rgbPerKey ? switchCount : 0;
  const totalLeds = perKeyLeds + rgbUnderglow;
  if (totalLeds > 0) {
    breakdown.push({
      label: `RGB LEDs (${totalLeds}×)`,
      avgMa: totalLeds * RGB_AVG_MA_PER_LED,
      peakMa: totalLeds * RGB_PEAK_MA_PER_LED,
      notes: 'Typical ~35% brightness avg; firmware-capped peak',
    });
  }

  const keyboardAvgMa =
    Math.round(breakdown.reduce((sum, item) => sum + item.avgMa, 0) * 100) / 100;
  const keyboardPeakMa =
    Math.round(breakdown.reduce((sum, item) => sum + item.peakMa, 0) * 100) / 100;

  let fanAvgW = 0;
  let fanPeakW = 0;
  if (sbc && hardware.sbc.enabled) {
    if (hardware.sbc.cooling === 'fan-30mm') {
      fanAvgW = 0.5;
      fanPeakW = 0.8;
    } else if (hardware.sbc.cooling === 'fan-40mm') {
      fanAvgW = 0.7;
      fanPeakW = 1.2;
    }
  }

  const sbcTypicalW = sbc ? Math.round((sbc.typicalWatts + fanAvgW) * 100) / 100 : 0;
  const sbcPeakW = sbc ? Math.round((sbc.peakWatts + fanPeakW) * 100) / 100 : 0;

  const supplyVoltage = sbc || !isBle ? 5.0 : 3.7;
  const keyboardAvgW = (keyboardAvgMa * supplyVoltage) / 1000;
  const keyboardPeakW = (keyboardPeakMa * supplyVoltage) / 1000;

  const totalAvgW = Math.round((keyboardAvgW + sbcTypicalW) * 1000) / 1000;
  const totalPeakW = Math.round((keyboardPeakW + sbcPeakW) * 1000) / 1000;

  const batteryCapacityMah = battery ? battery.capacityMah : 0;
  const batteryWh = battery
    ? Math.round((battery.capacityMah * battery.nominalVoltageV) / 10) / 100
    : 0;

  let estimatedHours: number | null = null;
  let estimatedWorkdays: number | null = null;

  if (battery && totalAvgW > 0) {
    const efficiency = sbc ? 0.85 : 0.9;
    const rawHours = (batteryWh * efficiency) / totalAvgW;
    estimatedHours = Math.round(rawHours * 10) / 10;
    estimatedWorkdays = Math.round((estimatedHours / WORKDAY_HOURS) * 10) / 10;
  }

  return {
    keyboardAvgMa,
    keyboardPeakMa,
    sbcTypicalW,
    sbcPeakW,
    totalAvgW,
    totalPeakW,
    batteryCapacityMah,
    batteryWh,
    estimatedHours,
    estimatedWorkdays,
    breakdown,
  };
}

export function solveHardwarePlan(layout: KleLayout, hardware: HardwareConfig): HardwarePlanResult {
  const controller = getControllerSpec(hardware.controller);
  const battery = hardware.power.enabled
    ? getBatterySpec(hardware.power.batteryModel, hardware.power.batteryDimensionsMm)
    : null;
  const charger = hardware.power.enabled ? getChargerSpec(hardware.power.chargerCircuit) : null;
  const sbc = hardware.sbc.enabled
    ? getSbcSpec(hardware.sbc.model, hardware.sbc.customDimensions)
    : null;

  const { nodes, switchCount, encoderPushCount } = collectMatrixNodes(layout, hardware);
  const matrixSolved = solveMatrixLayout(
    nodes,
    hardware.matrix.mode,
    hardware.matrix.topology,
    hardware.matrix.keyMap,
  );
  const matrixPinCount = matrixSolved.rows + matrixSolved.cols;

  const allocator = createPinAllocator(controller);
  const breakdown: PinAllocationBreakdown[] = [];

  // 1. I2C bus (shared SDA/SCL)
  const { i2cDevices: rawI2cDevices, spiDevices: rawSpiDevices } = collectBusDevices(hardware);
  const i2cEnabled = rawI2cDevices.length > 0;
  let i2cSda: string | null = null;
  let i2cScl: string | null = null;
  const i2cDevices: I2cDeviceInfo[] = [];
  const i2cConflicts: { address: string; devices: string[] }[] = [];

  if (i2cEnabled) {
    const owner = rawI2cDevices.map((d) => d.name).join(' + ');
    i2cSda = allocator.reserveExact(controller.defaultI2c.sda, 'i2c-sda', 'I2C_SDA', owner);
    i2cScl = allocator.reserveExact(controller.defaultI2c.scl, 'i2c-scl', 'I2C_SCL', owner);
    breakdown.push({
      category: 'I2C Bus (shared)',
      count: 2,
      pins: [i2cSda ?? 'UNASSIGNED', i2cScl ?? 'UNASSIGNED'],
      notes: owner,
    });

    const byAddr = new Map<number, string[]>();
    for (const dev of rawI2cDevices) {
      const list = byAddr.get(dev.addressNum) ?? [];
      list.push(dev.name);
      byAddr.set(dev.addressNum, list);
    }
    for (const [addrNum, names] of byAddr) {
      if (names.length > 1) {
        i2cConflicts.push({ address: formatI2cAddr(addrNum), devices: names });
      }
    }
  }

  // 2. SPI bus (shared MOSI/SCK, optional MISO, dedicated CS per device)
  const spiEnabled = rawSpiDevices.length > 0;
  let spiMosi: string | null = null;
  let spiSck: string | null = null;
  let spiMiso: string | null = null;
  const spiNeedsMiso = rawSpiDevices.some((d) => d.needsMiso);
  const spiDevices: SpiDeviceInfo[] = [];

  if (spiEnabled) {
    const owner = rawSpiDevices.map((d) => d.name).join(' + ');
    spiMosi = allocator.reserveExact(controller.defaultSpi.mosi, 'spi-mosi', 'SPI_MOSI', owner);
    spiSck = allocator.reserveExact(controller.defaultSpi.sck, 'spi-sck', 'SPI_SCK', owner);
    const sharedPins = [spiMosi ?? 'UNASSIGNED', spiSck ?? 'UNASSIGNED'];
    if (spiNeedsMiso) {
      spiMiso = allocator.reserveExact(controller.defaultSpi.miso, 'spi-miso', 'SPI_MISO', owner);
      sharedPins.push(spiMiso ?? 'UNASSIGNED');
    }
    breakdown.push({
      category: 'SPI Bus (shared)',
      count: spiNeedsMiso ? 3 : 2,
      pins: sharedPins,
      notes: spiNeedsMiso ? `${owner} (full duplex)` : `${owner} (write-only)`,
    });
  }

  // 3. SBC UART link (when enabled)
  const uartEnabled = hardware.sbc.enabled && hardware.sbc.keyboardLink === 'uart';
  let uartTx: string | null = null;
  let uartRx: string | null = null;
  if (uartEnabled) {
    uartTx = allocator.reserveExact(controller.defaultUart.tx, 'uart-tx', 'UART_TX', 'SBC Link');
    uartRx = allocator.reserveExact(controller.defaultUart.rx, 'uart-rx', 'UART_RX', 'SBC Link');
    breakdown.push({
      category: 'SBC UART Link',
      count: 2,
      pins: [uartTx ?? 'UNASSIGNED', uartRx ?? 'UNASSIGNED'],
      notes: 'Serial link to SBC',
    });
  }

  // 4. Dedicated SPI CS & peripheral interrupt/ready pins
  const peripheralControlPins: string[] = [];
  for (const dev of rawSpiDevices) {
    const csSignal = `${dev.id.toUpperCase()}_CS`;
    const csPin = allocator.allocate('spi-cs', csSignal, dev.name, 'spi-cs');
    peripheralControlPins.push(csPin ?? 'UNASSIGNED');
    let extraPin: { signal: string; mcuPin: string | null } | undefined;
    if (dev.extraSignal) {
      const mcuPin = allocator.allocate('peripheral-int', dev.extraSignal, dev.name, 'interrupt');
      peripheralControlPins.push(mcuPin ?? 'UNASSIGNED');
      extraPin = { signal: dev.extraSignal, mcuPin };
    }
    spiDevices.push({
      id: dev.id,
      name: dev.name,
      needsMiso: dev.needsMiso,
      csPin,
      ...(extraPin ? { extraPin } : {}),
    });
  }

  for (const dev of rawI2cDevices) {
    let extraPin: { signal: string; mcuPin: string | null } | undefined;
    if (dev.extraSignal) {
      const mcuPin = allocator.allocate('peripheral-int', dev.extraSignal, dev.name, 'interrupt');
      peripheralControlPins.push(mcuPin ?? 'UNASSIGNED');
      extraPin = { signal: dev.extraSignal, mcuPin };
    }
    i2cDevices.push({
      id: dev.id,
      name: dev.name,
      address: formatI2cAddr(dev.addressNum),
      addressNum: dev.addressNum,
      ...(extraPin ? { extraPin } : {}),
    });
  }

  if (peripheralControlPins.length > 0) {
    breakdown.push({
      category: 'Peripheral CS / INT',
      count: peripheralControlPins.length,
      pins: peripheralControlPins,
      notes: 'Chip-select, RDY, DR, MOTION, and INT lines',
    });
  }

  // 5. EC11 rotary encoders (2 GPIO each for A/B quadrature)
  if (hardware.peripherals.encoders.length > 0) {
    const encPins: string[] = [];
    hardware.peripherals.encoders.forEach((encoder, idx) => {
      const n = idx + 1;
      const pinA = allocator.allocate('encoder-a', `ENC${n}_A`, `EC11 #${n} (${encoder.id})`);
      const pinB = allocator.allocate('encoder-b', `ENC${n}_B`, `EC11 #${n} (${encoder.id})`);
      encPins.push(pinA ?? 'UNASSIGNED', pinB ?? 'UNASSIGNED');
    });
    breakdown.push({
      category: `Encoders (×${hardware.peripherals.encoders.length})`,
      count: encPins.length,
      pins: encPins,
      notes: 'Quadrature A/B phases (push switches enter the matrix)',
    });
  }

  // 6. RGB data pin (SK6812 MINI-E / WS2812B)
  if (hardware.peripherals.rgbPerKey || hardware.peripherals.rgbUnderglow > 0) {
    const rgbPin = allocator.allocate('rgb-data', 'RGB_DATA', 'RGB LED Chain');
    breakdown.push({
      category: 'RGB Data',
      count: 1,
      pins: [rgbPin ?? 'UNASSIGNED'],
      notes: [
        hardware.peripherals.rgbPerKey ? `${switchCount} per-key` : null,
        hardware.peripherals.rgbUnderglow > 0
          ? `${hardware.peripherals.rgbUnderglow} underglow`
          : null,
      ]
        .filter((item): item is string => item !== null)
        .join(' + '),
    });
  }

  // 7. Matrix ROW & COL pins
  const rowPins: string[] = [];
  const colPins: string[] = [];
  for (let r = 0; r < matrixSolved.rows; r++) {
    const pin = allocator.allocate('matrix-row', `ROW_${r}`, 'Matrix');
    if (pin) {
      rowPins.push(pin);
    }
  }
  for (let c = 0; c < matrixSolved.cols; c++) {
    const pin = allocator.allocate('matrix-col', `COL_${c}`, 'Matrix');
    if (pin) {
      colPins.push(pin);
    }
  }

  if (matrixPinCount > 0) {
    breakdown.push({
      category: `Matrix (${matrixSolved.rows}×${matrixSolved.cols}${hardware.matrix.topology === 'duplex' ? ' Duplex' : ''})`,
      count: matrixPinCount,
      pins: [
        ...Array.from({ length: matrixSolved.rows }, (_, r) => rowPins[r] ?? 'UNASSIGNED'),
        ...Array.from({ length: matrixSolved.cols }, (_, c) => colPins[c] ?? 'UNASSIGNED'),
      ],
      notes:
        hardware.matrix.topology === 'duplex'
          ? 'Japanese anti-parallel diode duplex (2× switches per intersection)'
          : `Standard ${hardware.matrixDirection} diode matrix`,
    });
  }

  const availableGpio = controller.usableGpioCount;
  const usedGpio = allocator.requiredCount;
  const overflow = Math.max(0, usedGpio - availableGpio);
  const freeGpio = Math.max(0, availableGpio - usedGpio);
  const assignments = allocator.buildAssignments();

  const power = computePowerBudget(hardware, controller, battery, sbc, switchCount);

  // 8. Diagnostics Engine
  const diagnostics: HardwareDiagnostic[] = [];
  const peripheralOnlyPins = usedGpio - matrixPinCount;

  if (overflow > 0) {
    let quickFix: HardwareDiagnostic['quickFix'];
    if (
      hardware.matrix.mode !== 'compact' &&
      matrixSolved.geometricVsCompact.compactPins + peripheralOnlyPins <= availableGpio
    ) {
      quickFix = {
        code: 'switch-compact-matrix',
        label: 'Switch to Compact Matrix',
      };
    } else if (controller.id === 'xiao-rp2040' || controller.id === 'xiao-nrf52840') {
      quickFix = {
        code: 'upgrade-controller',
        label: controller.supportsBle
          ? 'Upgrade to Nice!Nano v2 (18 GPIO)'
          : 'Upgrade to Pro Micro RP2040 (18 GPIO)',
      };
    } else if (
      hardware.matrix.topology !== 'duplex' &&
      matrixSolved.geometricVsCompact.duplexCompactPins + peripheralOnlyPins <= availableGpio
    ) {
      quickFix = {
        code: 'enable-duplex-matrix',
        label: 'Enable Japanese Duplex Matrix',
      };
    }

    diagnostics.push({
      severity: 'error',
      code: 'GPIO_OVERFLOW',
      title: `GPIO Overflow (+${overflow} pin${overflow === 1 ? '' : 's'})`,
      message: `${controller.shortName} exposes ${availableGpio} usable GPIO, but this configuration requires ${usedGpio} GPIO (${matrixPinCount} matrix + ${peripheralOnlyPins} peripherals).`,
      ...(quickFix ? { quickFix } : {}),
    });
  }

  if (hardware.connectivity === 'wireless-ble' && !controller.supportsBle) {
    diagnostics.push({
      severity: 'error',
      code: 'BLE_CONTROLLER_MISMATCH',
      title: 'Controller Does Not Support BLE',
      message: `${controller.shortName} is wired USB-C only and cannot run wireless ZMK BLE firmware.`,
      quickFix: {
        code: 'switch-nicenano',
        label: 'Switch to Nice!Nano v2',
      },
    });
  }

  if (
    hardware.power.enabled &&
    hardware.power.chargerCircuit === 'controller-integrated' &&
    !controller.hasIntegratedCharger
  ) {
    diagnostics.push({
      severity: 'error',
      code: 'CHARGER_REQUIRES_SUPPORTED_MCU',
      title: 'No Integrated LiPo Charger on MCU',
      message: `${controller.shortName} lacks an onboard battery charger IC. Select an external charger circuit or switch to Nice!Nano v2 / XIAO nRF52840.`,
      quickFix: {
        code: 'switch-mcp73831',
        label: 'Use MCP73831 Onboard Charger',
      },
    });
  }

  if (
    hardware.sbc.enabled &&
    hardware.power.enabled &&
    hardware.power.chargerCircuit !== 'ups-5v-3a-sbc'
  ) {
    diagnostics.push({
      severity: 'error',
      code: 'SBC_REQUIRES_UPS_POWER',
      title: 'SBC Requires 5V 3A UPS Power Supply',
      message: `Single-board computers cannot run directly from a 3.7V LiPo cell or 500 mA linear charger. Select the 5V 3A SBC UPS module.`,
      quickFix: {
        code: 'switch-ups-5v',
        label: 'Switch to 5V 3A UPS',
      },
    });
  }

  if (hardware.sbc.enabled && hardware.sbc.keyboardLink === 'ble' && !controller.supportsBle) {
    diagnostics.push({
      severity: 'error',
      code: 'SBC_BLE_LINK_MISMATCH',
      title: 'BLE Keyboard-to-SBC Link Unavailable',
      message: `${controller.shortName} does not support Bluetooth LE for linking to the integrated SBC.`,
      quickFix: {
        code: 'switch-nicenano',
        label: 'Switch to Nice!Nano v2',
      },
    });
  }

  for (const conflict of i2cConflicts) {
    diagnostics.push({
      severity: 'error',
      code: 'I2C_ADDRESS_CONFLICT',
      title: `I2C Address Conflict (${conflict.address})`,
      message: `Multiple devices share I2C address ${conflict.address}: ${conflict.devices.join(', ')}. Switch one device to SPI or disable it.`,
    });
  }

  if (
    hardware.sbc.enabled &&
    sbc?.activeCoolingRecommended &&
    hardware.sbc.cooling === 'passive-heatsink'
  ) {
    diagnostics.push({
      severity: 'warning',
      code: 'RPI5_COOLING_RECOMMENDED',
      title: `Active Cooling Recommended for ${sbc.shortName}`,
      message: `${sbc.shortName} peaks at ${sbc.peakWatts} W and can throttle inside an enclosed cyberdeck with passive cooling alone.`,
      quickFix: {
        code: 'enable-fan-30mm',
        label: 'Enable 30mm Active Fan',
      },
    });
  }

  if (
    hardware.connectivity === 'wireless-ble' &&
    (hardware.peripherals.rgbPerKey || hardware.peripherals.rgbUnderglow > 0)
  ) {
    diagnostics.push({
      severity: 'warning',
      code: 'BLE_RGB_BATTERY_DRAIN',
      title: 'Severe BLE Battery Drain from RGB LEDs',
      message: `Addressable RGB LEDs draw ~${RGB_AVG_MA_PER_LED} mA/LED on average, reducing estimated battery life to ${power.estimatedHours ?? 0} h. Disable RGB or use a larger battery for wireless use.`,
      quickFix: {
        code: 'disable-rgb',
        label: 'Disable RGB LEDs',
      },
    });
  }

  if (hardware.connectivity === 'wired' && power.keyboardPeakMa > 500) {
    diagnostics.push({
      severity: 'warning',
      code: 'USB_CURRENT_HIGH',
      title: `High Peak USB Current (${Math.round(power.keyboardPeakMa)} mA)`,
      message: `Peak draw exceeds the standard USB 2.0 500 mA budget due to RGB LED count. Cap brightness in firmware (RGB_MATRIX_MAXIMUM_BRIGHTNESS).`,
    });
  }

  // Check unplaced enabled peripherals vs layout zone keys
  const layoutKeyIds = new Set(layout.keys.map((k) => k.id));
  hardware.peripherals.encoders.forEach((encoder, idx) => {
    if (!encoder.keyId || !layoutKeyIds.has(encoder.keyId)) {
      diagnostics.push({
        severity: 'info',
        code: 'PERIPHERAL_UNPLACED_IN_LAYOUT',
        title: `Encoder #${idx + 1} Not Linked to Layout`,
        message: `Encoder "${encoder.id}" is enabled in Hardware but has no matching zone key linked on the layout canvas.`,
      });
    }
  });
  if (
    hardware.peripherals.display &&
    (!hardware.peripherals.display.keyId || !layoutKeyIds.has(hardware.peripherals.display.keyId))
  ) {
    diagnostics.push({
      severity: 'info',
      code: 'PERIPHERAL_UNPLACED_IN_LAYOUT',
      title: `${DISPLAY_LABELS[hardware.peripherals.display.model]} Not Linked to Layout`,
      message:
        'Display module is enabled in Hardware but not linked to an OLED zone key on the layout canvas.',
    });
  }
  if (
    hardware.peripherals.trackpad &&
    (!hardware.peripherals.trackpad.keyId || !layoutKeyIds.has(hardware.peripherals.trackpad.keyId))
  ) {
    diagnostics.push({
      severity: 'info',
      code: 'PERIPHERAL_UNPLACED_IN_LAYOUT',
      title: `${TRACKPAD_LABELS[hardware.peripherals.trackpad.model]} Not Linked to Layout`,
      message:
        'Trackpad module is enabled in Hardware but not linked to a trackpad zone key on the layout canvas.',
    });
  }
  if (
    hardware.peripherals.trackball &&
    (!hardware.peripherals.trackball.keyId ||
      !layoutKeyIds.has(hardware.peripherals.trackball.keyId))
  ) {
    diagnostics.push({
      severity: 'info',
      code: 'PERIPHERAL_UNPLACED_IN_LAYOUT',
      title: `${TRACKBALL_LABELS[hardware.peripherals.trackball.model]} Not Linked to Layout`,
      message:
        'Trackball module is enabled in Hardware but not linked to a trackball zone key on the layout canvas.',
    });
  }

  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (const diag of diagnostics) {
    if (diag.severity === 'error') errorCount += 1;
    else if (diag.severity === 'warning') warningCount += 1;
    else infoCount += 1;
  }

  return {
    controller,
    battery,
    charger,
    sbc,
    matrix: {
      mode: hardware.matrix.mode,
      topology: hardware.matrix.topology,
      rows: matrixSolved.rows,
      cols: matrixSolved.cols,
      rowPins,
      colPins,
      keyMap: matrixSolved.keyMap,
      entries: matrixSolved.entries,
      switchCount,
      encoderPushCount,
      totalNodes: nodes.length,
      matrixPinCount,
      geometricVsCompact: matrixSolved.geometricVsCompact,
    },
    pins: {
      availableGpio,
      usedGpio,
      freeGpio,
      overflow,
      assignments,
      breakdown,
    },
    buses: {
      i2c: {
        enabled: i2cEnabled,
        sda: i2cSda,
        scl: i2cScl,
        devices: i2cDevices,
        conflicts: i2cConflicts,
      },
      spi: {
        enabled: spiEnabled,
        mosi: spiMosi,
        sck: spiSck,
        miso: spiMiso,
        devices: spiDevices,
      },
      uart: {
        enabled: uartEnabled,
        tx: uartTx,
        rx: uartRx,
      },
    },
    power,
    diagnostics,
    errorCount,
    warningCount,
    infoCount,
  };
}
