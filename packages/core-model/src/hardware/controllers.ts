import type { ControllerId } from '../schema/hardware.js';

export type PinCapability =
  | 'gpio'
  | 'i2c-sda'
  | 'i2c-scl'
  | 'spi-mosi'
  | 'spi-miso'
  | 'spi-sck'
  | 'spi-cs'
  | 'uart-tx'
  | 'uart-rx'
  | 'adc'
  | 'pwm'
  | 'interrupt';

export type PinKind = 'gpio' | 'power' | 'gnd' | 'reset' | 'raw';

export interface PhysicalPinSpec {
  side: 'left' | 'right';
  position: number;
  label: string;
  mcuPin?: string;
  kind: PinKind;
  capabilities: readonly PinCapability[];
  notes?: string;
}

export interface ControllerSpec {
  id: ControllerId;
  name: string;
  shortName: string;
  mcu: string;
  footprintName: string;
  pinCount: number;
  widthMm: number;
  lengthMm: number;
  thicknessMm: number;
  usableGpioCount: number;
  usableGpioPins: readonly string[];
  supportsBle: boolean;
  hasIntegratedCharger: boolean;
  chargerCurrentLabel?: string;
  firmwareStack: readonly string[];
  defaultFirmware: string;
  usbConnector: 'usb-c';
  operatingVoltageV: number;
  wiredAvgCurrentMa: number;
  wiredPeakCurrentMa: number;
  bleAvgCurrentMa?: number;
  blePeakCurrentMa?: number;
  defaultI2c: { sda: string; scl: string };
  defaultSpi: { mosi: string; miso: string; sck: string };
  defaultUart: { tx: string; rx: string };
  pins: readonly PhysicalPinSpec[];
  summary: string;
}

const PROMICRO_RP2040_PINS: readonly PhysicalPinSpec[] = [
  // Left edge (top to bottom, USB-C facing up)
  {
    side: 'left',
    position: 1,
    label: 'TX / GP0',
    mcuPin: 'GP0',
    kind: 'gpio',
    capabilities: ['gpio', 'uart-tx', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 2,
    label: 'RX / GP1',
    mcuPin: 'GP1',
    kind: 'gpio',
    capabilities: ['gpio', 'uart-rx', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 3,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'left',
    position: 4,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'left',
    position: 5,
    label: 'SDA / GP2',
    mcuPin: 'GP2',
    kind: 'gpio',
    capabilities: ['gpio', 'i2c-sda', 'pwm', 'interrupt'],
    notes: 'Default I2C1 SDA',
  },
  {
    side: 'left',
    position: 6,
    label: 'SCL / GP3',
    mcuPin: 'GP3',
    kind: 'gpio',
    capabilities: ['gpio', 'i2c-scl', 'pwm', 'interrupt'],
    notes: 'Default I2C1 SCL',
  },
  {
    side: 'left',
    position: 7,
    label: 'GP4',
    mcuPin: 'GP4',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 8,
    label: 'GP5',
    mcuPin: 'GP5',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 9,
    label: 'GP6',
    mcuPin: 'GP6',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 10,
    label: 'GP7',
    mcuPin: 'GP7',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 11,
    label: 'GP8',
    mcuPin: 'GP8',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 12,
    label: 'GP9',
    mcuPin: 'GP9',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  // Right edge (top to bottom, USB-C facing up)
  {
    side: 'right',
    position: 1,
    label: 'RAW',
    kind: 'raw',
    capabilities: [],
    notes: '5V VBUS raw supply',
  },
  {
    side: 'right',
    position: 2,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'right',
    position: 3,
    label: 'RST',
    kind: 'reset',
    capabilities: [],
    notes: 'Active-low RUN/Reset',
  },
  {
    side: 'right',
    position: 4,
    label: 'VCC',
    kind: 'power',
    capabilities: [],
    notes: '3.3V regulated output',
  },
  {
    side: 'right',
    position: 5,
    label: 'A3 / GP29',
    mcuPin: 'GP29',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 6,
    label: 'A2 / GP28',
    mcuPin: 'GP28',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 7,
    label: 'A1 / GP27',
    mcuPin: 'GP27',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 8,
    label: 'A0 / GP26',
    mcuPin: 'GP26',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 9,
    label: 'SCK / GP22',
    mcuPin: 'GP22',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-sck', 'pwm', 'interrupt'],
    notes: 'Default SPI SCK',
  },
  {
    side: 'right',
    position: 10,
    label: 'MISO / GP20',
    mcuPin: 'GP20',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-miso', 'pwm', 'interrupt'],
    notes: 'Default SPI MISO',
  },
  {
    side: 'right',
    position: 11,
    label: 'MOSI / GP23',
    mcuPin: 'GP23',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-mosi', 'pwm', 'interrupt'],
    notes: 'Default SPI MOSI',
  },
  {
    side: 'right',
    position: 12,
    label: 'CS / GP21',
    mcuPin: 'GP21',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-cs', 'pwm', 'interrupt'],
  },
];

const NICENANO_V2_PINS: readonly PhysicalPinSpec[] = [
  // Left edge (top to bottom, USB-C facing up)
  {
    side: 'left',
    position: 1,
    label: 'TX / P0.06',
    mcuPin: 'P0.06',
    kind: 'gpio',
    capabilities: ['gpio', 'uart-tx', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 2,
    label: 'RX / P0.08',
    mcuPin: 'P0.08',
    kind: 'gpio',
    capabilities: ['gpio', 'uart-rx', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 3,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'left',
    position: 4,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'left',
    position: 5,
    label: 'SDA / P0.17',
    mcuPin: 'P0.17',
    kind: 'gpio',
    capabilities: ['gpio', 'i2c-sda', 'pwm', 'interrupt'],
    notes: 'Default I2C SDA',
  },
  {
    side: 'left',
    position: 6,
    label: 'SCL / P0.20',
    mcuPin: 'P0.20',
    kind: 'gpio',
    capabilities: ['gpio', 'i2c-scl', 'pwm', 'interrupt'],
    notes: 'Default I2C SCL',
  },
  {
    side: 'left',
    position: 7,
    label: 'P0.22',
    mcuPin: 'P0.22',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 8,
    label: 'P0.24',
    mcuPin: 'P0.24',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 9,
    label: 'P1.00',
    mcuPin: 'P1.00',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 10,
    label: 'P0.11',
    mcuPin: 'P0.11',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 11,
    label: 'P1.04',
    mcuPin: 'P1.04',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 12,
    label: 'P1.06',
    mcuPin: 'P1.06',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  // Right edge (top to bottom, USB-C facing up)
  {
    side: 'right',
    position: 1,
    label: 'RAW / B+',
    kind: 'raw',
    capabilities: [],
    notes: 'LiPo B+ / charger rail',
  },
  {
    side: 'right',
    position: 2,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'right',
    position: 3,
    label: 'RST',
    kind: 'reset',
    capabilities: [],
    notes: 'Double-tap for UF2 bootloader',
  },
  {
    side: 'right',
    position: 4,
    label: 'VCC',
    kind: 'power',
    capabilities: [],
    notes: 'Switched 3.3V peripheral rail',
  },
  {
    side: 'right',
    position: 5,
    label: 'A7 / P0.31',
    mcuPin: 'P0.31',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 6,
    label: 'A5 / P0.29',
    mcuPin: 'P0.29',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 7,
    label: 'A0 / P0.02',
    mcuPin: 'P0.02',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 8,
    label: 'P1.15',
    mcuPin: 'P1.15',
    kind: 'gpio',
    capabilities: ['gpio', 'pwm', 'interrupt'],
  },
  {
    side: 'right',
    position: 9,
    label: 'SCK / P1.13',
    mcuPin: 'P1.13',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-sck', 'pwm', 'interrupt'],
    notes: 'Default SPI SCK',
  },
  {
    side: 'right',
    position: 10,
    label: 'MISO / P1.11',
    mcuPin: 'P1.11',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-miso', 'pwm', 'interrupt'],
    notes: 'Default SPI MISO',
  },
  {
    side: 'right',
    position: 11,
    label: 'MOSI / P0.10',
    mcuPin: 'P0.10',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-mosi', 'pwm', 'interrupt'],
    notes: 'Default SPI MOSI',
  },
  {
    side: 'right',
    position: 12,
    label: 'CS / P0.09',
    mcuPin: 'P0.09',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-cs', 'pwm', 'interrupt'],
  },
];

const XIAO_14_PINS: readonly PhysicalPinSpec[] = [
  // Left edge (top to bottom, USB-C facing up)
  {
    side: 'left',
    position: 1,
    label: 'D0 / A0',
    mcuPin: 'D0',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 2,
    label: 'D1 / A1',
    mcuPin: 'D1',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 3,
    label: 'D2 / A2',
    mcuPin: 'D2',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 4,
    label: 'D3 / A3',
    mcuPin: 'D3',
    kind: 'gpio',
    capabilities: ['gpio', 'adc', 'spi-cs', 'pwm', 'interrupt'],
  },
  {
    side: 'left',
    position: 5,
    label: 'D4 / SDA',
    mcuPin: 'D4',
    kind: 'gpio',
    capabilities: ['gpio', 'i2c-sda', 'pwm', 'interrupt'],
    notes: 'Default I2C SDA',
  },
  {
    side: 'left',
    position: 6,
    label: 'D5 / SCL',
    mcuPin: 'D5',
    kind: 'gpio',
    capabilities: ['gpio', 'i2c-scl', 'pwm', 'interrupt'],
    notes: 'Default I2C SCL',
  },
  {
    side: 'left',
    position: 7,
    label: 'D6 / TX',
    mcuPin: 'D6',
    kind: 'gpio',
    capabilities: ['gpio', 'uart-tx', 'pwm', 'interrupt'],
  },
  // Right edge (top to bottom, USB-C facing up)
  {
    side: 'right',
    position: 1,
    label: '5V',
    kind: 'raw',
    capabilities: [],
    notes: 'USB-C 5V rail',
  },
  {
    side: 'right',
    position: 2,
    label: 'GND',
    kind: 'gnd',
    capabilities: [],
  },
  {
    side: 'right',
    position: 3,
    label: '3V3',
    kind: 'power',
    capabilities: [],
    notes: '3.3V regulated output',
  },
  {
    side: 'right',
    position: 4,
    label: 'D10 / MOSI',
    mcuPin: 'D10',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-mosi', 'pwm', 'interrupt'],
    notes: 'Default SPI MOSI',
  },
  {
    side: 'right',
    position: 5,
    label: 'D9 / MISO',
    mcuPin: 'D9',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-miso', 'pwm', 'interrupt'],
    notes: 'Default SPI MISO',
  },
  {
    side: 'right',
    position: 6,
    label: 'D8 / SCK',
    mcuPin: 'D8',
    kind: 'gpio',
    capabilities: ['gpio', 'spi-sck', 'pwm', 'interrupt'],
    notes: 'Default SPI SCK',
  },
  {
    side: 'right',
    position: 7,
    label: 'D7 / RX',
    mcuPin: 'D7',
    kind: 'gpio',
    capabilities: ['gpio', 'uart-rx', 'pwm', 'interrupt'],
  },
];

function extractGpioPins(pins: readonly PhysicalPinSpec[]): readonly string[] {
  return pins
    .filter((pin): pin is PhysicalPinSpec & { mcuPin: string } => {
      return pin.kind === 'gpio' && typeof pin.mcuPin === 'string';
    })
    .map((pin) => pin.mcuPin);
}

export const CONTROLLERS: readonly ControllerSpec[] = [
  {
    id: 'promicro-rp2040',
    name: 'Pro Micro RP2040 / Sea-Picro',
    shortName: 'Pro Micro RP2040',
    mcu: 'RP2040 (Dual ARM Cortex-M0+)',
    footprintName: 'Pro Micro 24-pin',
    pinCount: 24,
    widthMm: 18,
    lengthMm: 33,
    thicknessMm: 3.2,
    usableGpioCount: 18,
    usableGpioPins: extractGpioPins(PROMICRO_RP2040_PINS),
    supportsBle: false,
    hasIntegratedCharger: false,
    firmwareStack: ['QMK', 'VIA', 'VIAL'],
    defaultFirmware: 'QMK / VIA',
    usbConnector: 'usb-c',
    operatingVoltageV: 3.3,
    wiredAvgCurrentMa: 22,
    wiredPeakCurrentMa: 35,
    defaultI2c: { sda: 'GP2', scl: 'GP3' },
    defaultSpi: { mosi: 'GP23', miso: 'GP20', sck: 'GP22' },
    defaultUart: { tx: 'GP0', rx: 'GP1' },
    pins: PROMICRO_RP2040_PINS,
    summary:
      'Wired USB-C RP2040 drop-in for the 24-pin Pro Micro footprint. Ideal for QMK/VIA/VIAL builds with high scan rate.',
  },
  {
    id: 'nicenano-v2',
    name: 'Nice!Nano v2 (nRF52840)',
    shortName: 'Nice!Nano v2',
    mcu: 'nRF52840 (ARM Cortex-M4F BLE 5.0)',
    footprintName: 'Pro Micro 24-pin',
    pinCount: 24,
    widthMm: 18,
    lengthMm: 33,
    thicknessMm: 3.2,
    usableGpioCount: 18,
    usableGpioPins: extractGpioPins(NICENANO_V2_PINS),
    supportsBle: true,
    hasIntegratedCharger: true,
    chargerCurrentLabel: '100 / 500 mA LiPo',
    firmwareStack: ['ZMK'],
    defaultFirmware: 'ZMK BLE',
    usbConnector: 'usb-c',
    operatingVoltageV: 3.3,
    wiredAvgCurrentMa: 4,
    wiredPeakCurrentMa: 12,
    bleAvgCurrentMa: 1.2,
    blePeakCurrentMa: 8,
    defaultI2c: { sda: 'P0.17', scl: 'P0.20' },
    defaultSpi: { mosi: 'P0.10', miso: 'P1.11', sck: 'P1.13' },
    defaultUart: { tx: 'P0.06', rx: 'P0.08' },
    pins: NICENANO_V2_PINS,
    summary:
      'Wireless BLE 5.0 Pro Micro drop-in with integrated LiPo charger and ultra-low ZMK sleep draw.',
  },
  {
    id: 'xiao-nrf52840',
    name: 'Seeed XIAO nRF52840',
    shortName: 'XIAO nRF52840',
    mcu: 'nRF52840 (ARM Cortex-M4F BLE 5.0)',
    footprintName: 'Seeed XIAO 14-pin',
    pinCount: 14,
    widthMm: 21,
    lengthMm: 17.5,
    thicknessMm: 3.5,
    usableGpioCount: 11,
    usableGpioPins: extractGpioPins(XIAO_14_PINS),
    supportsBle: true,
    hasIntegratedCharger: true,
    chargerCurrentLabel: '50 / 100 mA LiPo',
    firmwareStack: ['ZMK'],
    defaultFirmware: 'ZMK BLE',
    usbConnector: 'usb-c',
    operatingVoltageV: 3.3,
    wiredAvgCurrentMa: 4,
    wiredPeakCurrentMa: 12,
    bleAvgCurrentMa: 1.1,
    blePeakCurrentMa: 7.5,
    defaultI2c: { sda: 'D4', scl: 'D5' },
    defaultSpi: { sck: 'D8', miso: 'D9', mosi: 'D10' },
    defaultUart: { tx: 'D6', rx: 'D7' },
    pins: XIAO_14_PINS,
    summary:
      'Thumb-sized BLE 5.0 controller with onboard LiPo charger for compact macropads and minimal split halves.',
  },
  {
    id: 'xiao-rp2040',
    name: 'Seeed XIAO RP2040',
    shortName: 'XIAO RP2040',
    mcu: 'RP2040 (Dual ARM Cortex-M0+)',
    footprintName: 'Seeed XIAO 14-pin',
    pinCount: 14,
    widthMm: 21,
    lengthMm: 17.5,
    thicknessMm: 3.5,
    usableGpioCount: 11,
    usableGpioPins: extractGpioPins(XIAO_14_PINS),
    supportsBle: false,
    hasIntegratedCharger: false,
    firmwareStack: ['QMK', 'VIAL'],
    defaultFirmware: 'QMK / VIAL',
    usbConnector: 'usb-c',
    operatingVoltageV: 3.3,
    wiredAvgCurrentMa: 20,
    wiredPeakCurrentMa: 32,
    defaultI2c: { sda: 'D4', scl: 'D5' },
    defaultSpi: { sck: 'D8', miso: 'D9', mosi: 'D10' },
    defaultUart: { tx: 'D6', rx: 'D7' },
    pins: XIAO_14_PINS,
    summary:
      'Ultra-compact wired USB-C RP2040 module ideal for macropads, encoders, and small boards with up to 11 GPIO.',
  },
] as const;

const CONTROLLER_MAP = new Map<ControllerId, ControllerSpec>(
  CONTROLLERS.map((controller) => [controller.id, controller]),
);

export function getControllerSpec(id: ControllerId): ControllerSpec {
  const spec = CONTROLLER_MAP.get(id);
  if (!spec) {
    throw new Error(`Unknown controller id: ${id}`);
  }
  return spec;
}
