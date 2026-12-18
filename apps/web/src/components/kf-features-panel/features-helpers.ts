import type {
  BatteryConnector,
  DiodePackage,
  DisplayModel,
  MatrixDirection,
  MatrixMode,
  MatrixTopology,
  PinRole,
  SbcCooling,
  SbcKeyboardLink,
  SbcPlacement,
  StabilizerType,
  SwitchType,
  TrackballBearingType,
  TrackballModel,
  TrackpadModel,
} from '@keyforge/core-model';

export type FeaturesTabId = 'controller' | 'power' | 'peripherals' | 'sbc' | 'matrix';

export const FEATURES_TABS: readonly { id: FeaturesTabId; label: string }[] = [
  { id: 'controller', label: 'Controller & Switches' },
  { id: 'power', label: 'Power & Battery' },
  { id: 'peripherals', label: 'Pointers, Displays & RGB' },
  { id: 'sbc', label: 'SBC / Cyberdeck' },
  { id: 'matrix', label: 'Matrix & GPIO Pinout' },
] as const;

export const SWITCH_TYPE_OPTIONS: readonly { value: SwitchType; label: string }[] = [
  { value: 'mx-hotswap', label: 'Cherry MX Hotswap (Kailh Socket)' },
  { value: 'mx-solder', label: 'Cherry MX Solder' },
  { value: 'choc-v1-hotswap', label: 'Kailh Choc v1 Hotswap' },
  { value: 'choc-v1-solder', label: 'Kailh Choc v1 Solder' },
];

export const STABILIZER_TYPE_OPTIONS: readonly { value: StabilizerType; label: string }[] = [
  { value: 'cherry-pcb', label: 'Cherry PCB-Mount (Screw-in / Clip-in)' },
  { value: 'cherry-plate', label: 'Cherry Plate-Mount' },
  { value: 'costar', label: 'Costar Wire' },
];

export const DIODE_PACKAGE_OPTIONS: readonly { value: DiodePackage; label: string }[] = [
  { value: 'sod-123', label: '1N4148W SOD-123 (SMD)' },
  { value: 'do-35', label: '1N4148 DO-35 (Through-hole)' },
];

export const MATRIX_DIRECTION_OPTIONS: readonly { value: MatrixDirection; label: string }[] = [
  { value: 'col2row', label: 'COL2ROW (Standard QMK / ZMK)' },
  { value: 'row2col', label: 'ROW2COL' },
];

export const MATRIX_MODE_OPTIONS: readonly {
  value: MatrixMode;
  label: string;
  desc: string;
}[] = [
  { value: 'geometric', label: 'Geometric', desc: 'Follows visual Y rows and X order.' },
  { value: 'compact', label: 'Compact', desc: 'Near-square layout minimizing GPIO pins.' },
  { value: 'manual', label: 'Manual', desc: 'Click any key in the preview to edit (R, C).' },
];

export const MATRIX_TOPOLOGY_OPTIONS: readonly {
  value: MatrixTopology;
  label: string;
  desc: string;
}[] = [
  { value: 'standard', label: 'Standard (1×)', desc: 'One diode per switch intersection.' },
  {
    value: 'duplex',
    label: 'Japanese Duplex (2×)',
    desc: 'Anti-parallel diodes double capacity per pin pair.',
  },
];

export const BATTERY_CONNECTOR_OPTIONS: readonly { value: BatteryConnector; label: string }[] = [
  { value: 'jst-ph-2', label: 'JST-PH 2.0mm (2-pin)' },
  { value: 'jst-sh-2', label: 'JST-SH 1.0mm (2-pin)' },
  { value: 'solder-pads', label: 'Direct Solder Pads (B+ / B-)' },
];

export const DISPLAY_MODEL_OPTIONS: readonly {
  value: DisplayModel;
  label: string;
  defaultBus: 'i2c' | 'spi';
}[] = [
  { value: 'ssd1306-091', label: 'SSD1306 OLED 0.91" (128×32, I2C)', defaultBus: 'i2c' },
  { value: 'ssd1306-096', label: 'SSD1306 OLED 0.96" (128×64, I2C)', defaultBus: 'i2c' },
  { value: 'nice-view', label: 'nice!view Sharp Memory LCD (SPI)', defaultBus: 'spi' },
];

export const TRACKPAD_MODEL_OPTIONS: readonly {
  value: TrackpadModel;
  label: string;
  defaultBus: 'i2c' | 'spi';
}[] = [
  { value: 'azoteq-tps43', label: 'Azoteq IQS5xx TPS43 (43×40mm, I2C)', defaultBus: 'i2c' },
  { value: 'azoteq-tps65', label: 'Azoteq IQS5xx TPS65 (65×49mm, I2C)', defaultBus: 'i2c' },
  { value: 'cirque-23', label: 'Cirque GlidePoint 23mm', defaultBus: 'i2c' },
  { value: 'cirque-35', label: 'Cirque GlidePoint 35mm', defaultBus: 'i2c' },
  { value: 'cirque-40', label: 'Cirque GlidePoint 40mm', defaultBus: 'i2c' },
];

export const TRACKBALL_MODEL_OPTIONS: readonly {
  value: TrackballModel;
  label: string;
  defaultBus: 'spi' | 'i2c';
}[] = [
  { value: 'pmw3360-25', label: 'PMW3360 Optical — 25mm Ball (SPI)', defaultBus: 'spi' },
  { value: 'pmw3360-34', label: 'PMW3360 Optical — 34mm Ball (SPI)', defaultBus: 'spi' },
  { value: 'pmw3360-38', label: 'PMW3360 Optical — 38mm Ball (SPI)', defaultBus: 'spi' },
  { value: 'pmw3389-34', label: 'PMW3389 Optical — 34mm Ball (SPI)', defaultBus: 'spi' },
  { value: 'pimoroni-i2c', label: 'Pimoroni Trackball Breakout (I2C)', defaultBus: 'i2c' },
];

export const BEARING_OPTIONS: readonly { value: TrackballBearingType; label: string }[] = [
  { value: 'ceramic-2.5mm', label: 'Ceramic 2.5mm Static Balls (3×)' },
  { value: 'btu', label: 'Ball Transfer Units (BTU)' },
  { value: 'none', label: 'None / Breakout Module' },
];

export const SBC_PLACEMENT_OPTIONS: readonly { value: SbcPlacement; label: string }[] = [
  { value: 'rear-bay', label: 'Rear Bay (top edge)' },
  { value: 'under-pcb', label: 'Under PCB (sandwich)' },
];

export const SBC_LINK_OPTIONS: readonly { value: SbcKeyboardLink; label: string }[] = [
  { value: 'internal-usb-jst', label: 'Internal USB (JST-SH)' },
  { value: 'uart', label: 'UART Serial (2 GPIO)' },
  { value: 'ble', label: 'Wireless BLE' },
];

export const SBC_COOLING_OPTIONS: readonly { value: SbcCooling; label: string }[] = [
  { value: 'passive-heatsink', label: 'Passive Heatsink' },
  { value: 'fan-30mm', label: '30mm Fan (+0.5W)' },
  { value: 'fan-40mm', label: '40mm Fan (+0.7W)' },
];

export interface PinColorStyle {
  fill: string;
  stroke: string;
  text: string;
  category: string;
}

export const PIN_ROLE_COLORS: Record<PinRole, PinColorStyle> = {
  'matrix-row': { fill: '#1e3a8a', stroke: '#60a5fa', text: '#dbeafe', category: 'ROW' },
  'matrix-col': { fill: '#14532d', stroke: '#4ade80', text: '#dcfce7', category: 'COL' },
  'i2c-sda': { fill: '#581c87', stroke: '#c084fc', text: '#f3e8ff', category: 'I2C' },
  'i2c-scl': { fill: '#581c87', stroke: '#c084fc', text: '#f3e8ff', category: 'I2C' },
  'spi-mosi': { fill: '#7c2d12', stroke: '#fb923c', text: '#ffedd5', category: 'SPI' },
  'spi-miso': { fill: '#7c2d12', stroke: '#fb923c', text: '#ffedd5', category: 'SPI' },
  'spi-sck': { fill: '#7c2d12', stroke: '#fb923c', text: '#ffedd5', category: 'SPI' },
  'spi-cs': { fill: '#9a3412', stroke: '#fdba74', text: '#ffedd5', category: 'SPI' },
  'peripheral-int': { fill: '#831843', stroke: '#f472b6', text: '#fce7f3', category: 'INT' },
  'encoder-a': { fill: '#134e4a', stroke: '#2dd4bf', text: '#ccfbf1', category: 'ENC' },
  'encoder-b': { fill: '#134e4a', stroke: '#2dd4bf', text: '#ccfbf1', category: 'ENC' },
  'rgb-data': { fill: '#713f12', stroke: '#facc15', text: '#fef9c3', category: 'RGB' },
  'uart-tx': { fill: '#164e63', stroke: '#22d3ee', text: '#cffafe', category: 'UART' },
  'uart-rx': { fill: '#164e63', stroke: '#22d3ee', text: '#cffafe', category: 'UART' },
  power: { fill: '#7f1d1d', stroke: '#f87171', text: '#fee2e2', category: 'PWR' },
  raw: { fill: '#7f1d1d', stroke: '#ef4444', text: '#fee2e2', category: 'RAW' },
  gnd: { fill: '#1f2937', stroke: '#6b7280', text: '#e5e7eb', category: 'GND' },
  reset: { fill: '#3f3f46', stroke: '#a1a1aa', text: '#f4f4f5', category: 'RST' },
  free: { fill: '#0f172a', stroke: '#334155', text: '#64748b', category: 'FREE' },
};

export const PIN_LEGEND_ITEMS: readonly { label: string; color: string }[] = [
  { label: 'ROW', color: '#60a5fa' },
  { label: 'COL', color: '#4ade80' },
  { label: 'I2C', color: '#c084fc' },
  { label: 'SPI', color: '#fb923c' },
  { label: 'INT / RDY', color: '#f472b6' },
  { label: 'ENC', color: '#2dd4bf' },
  { label: 'RGB', color: '#facc15' },
  { label: 'UART', color: '#22d3ee' },
  { label: 'PWR / GND', color: '#f87171' },
  { label: 'FREE', color: '#475569' },
];

export const ROW_TRACE_PALETTE: readonly string[] = [
  '#60a5fa',
  '#38bdf8',
  '#818cf8',
  '#a78bfa',
  '#f472b6',
  '#fb7185',
  '#fbbf24',
  '#34d399',
  '#2dd4bf',
  '#a3e635',
];

export const COL_TRACE_PALETTE: readonly string[] = [
  '#4ade80',
  '#2dd4bf',
  '#38bdf8',
  '#fb923c',
  '#facc15',
  '#c084fc',
  '#f472b6',
  '#60a5fa',
  '#a3e635',
  '#f87171',
];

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

export function formatRuntimeLabel(hours: number | null, workdays: number | null): string {
  if (hours === null) {
    return 'Wired 5V';
  }
  if (hours >= 100) {
    return `~${Math.round(hours)} h (${workdays ?? 0} d)`;
  }
  return `~${hours.toFixed(1)} h (${workdays?.toFixed(1) ?? '0'} d)`;
}
