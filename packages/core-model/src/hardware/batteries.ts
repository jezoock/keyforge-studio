import type { BatteryDimensions, BatteryModel, ChargerCircuit } from '../schema/hardware.js';

export interface BatterySpec {
  model: BatteryModel;
  name: string;
  shortName: string;
  chemistry: 'LiPo' | 'Li-Ion';
  formFactor: 'pouch' | 'cylindrical' | 'custom';
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  capacityMah: number;
  nominalVoltageV: number;
  maxContinuousCurrentMa: number;
  notes: string;
}

export interface ChargerSpec {
  circuit: ChargerCircuit;
  name: string;
  shortName: string;
  chargeCurrentMa: number;
  provides5vBoost: boolean;
  maxOutputMa: number;
  requiresControllerSupport: boolean;
  description: string;
}

const DEFAULT_CUSTOM_BATTERY: BatteryDimensions = {
  length: 40,
  width: 25,
  height: 5,
  capacityMah: 500,
};

export const BATTERY_SPECS: readonly BatterySpec[] = [
  {
    model: 'lipo-301230-110',
    name: 'LiPo 301230 — 110 mAh',
    shortName: '301230 (110 mAh)',
    chemistry: 'LiPo',
    formFactor: 'pouch',
    lengthMm: 30,
    widthMm: 12,
    heightMm: 3.0,
    capacityMah: 110,
    nominalVoltageV: 3.7,
    maxContinuousCurrentMa: 110,
    notes: 'Fits directly underneath a socketed Pro Micro / Nice!Nano v2.',
  },
  {
    model: 'lipo-402030-250',
    name: 'LiPo 402030 — 250 mAh',
    shortName: '402030 (250 mAh)',
    chemistry: 'LiPo',
    formFactor: 'pouch',
    lengthMm: 30,
    widthMm: 20,
    heightMm: 4.0,
    capacityMah: 250,
    nominalVoltageV: 3.7,
    maxContinuousCurrentMa: 250,
    notes: 'Standard thin pouch cell for wireless 60%/65% keyboards without RGB.',
  },
  {
    model: 'lipo-603048-1000',
    name: 'LiPo 603048 — 1000 mAh',
    shortName: '603048 (1000 mAh)',
    chemistry: 'LiPo',
    formFactor: 'pouch',
    lengthMm: 48,
    widthMm: 30,
    heightMm: 6.0,
    capacityMah: 1000,
    nominalVoltageV: 3.7,
    maxContinuousCurrentMa: 1000,
    notes: 'High-capacity flat pack for multi-week BLE runtime with displays or encoders.',
  },
  {
    model: 'lipo-103450-2000',
    name: 'LiPo 103450 — 2000 mAh',
    shortName: '103450 (2000 mAh)',
    chemistry: 'LiPo',
    formFactor: 'pouch',
    lengthMm: 50,
    widthMm: 34,
    heightMm: 10.0,
    capacityMah: 2000,
    nominalVoltageV: 3.7,
    maxContinuousCurrentMa: 2000,
    notes: 'Thick high-density cell requiring >= 11 mm case bay clearance.',
  },
  {
    model: 'liion-18650-3500',
    name: 'Li-Ion 18650 — 3500 mAh',
    shortName: '18650 (3500 mAh)',
    chemistry: 'Li-Ion',
    formFactor: 'cylindrical',
    lengthMm: 65,
    widthMm: 18.5,
    heightMm: 18.5,
    capacityMah: 3500,
    nominalVoltageV: 3.7,
    maxContinuousCurrentMa: 3500,
    notes: 'Replaceable cylindrical cell suited to cyberdecks and 5V 3A SBC UPS bays.',
  },
  {
    model: 'custom',
    name: 'Custom LiPo / Li-Ion Cell',
    shortName: 'Custom Cell',
    chemistry: 'LiPo',
    formFactor: 'custom',
    lengthMm: DEFAULT_CUSTOM_BATTERY.length,
    widthMm: DEFAULT_CUSTOM_BATTERY.width,
    heightMm: DEFAULT_CUSTOM_BATTERY.height,
    capacityMah: DEFAULT_CUSTOM_BATTERY.capacityMah,
    nominalVoltageV: 3.7,
    maxContinuousCurrentMa: DEFAULT_CUSTOM_BATTERY.capacityMah,
    notes: 'User-defined cell envelope dimensions and capacity for CAD bay clearance.',
  },
] as const;

const BATTERY_MAP = new Map<BatteryModel, BatterySpec>(
  BATTERY_SPECS.map((spec) => [spec.model, spec]),
);

export function getBatterySpec(model: BatteryModel, custom?: BatteryDimensions): BatterySpec {
  const base = BATTERY_MAP.get(model);
  if (!base) {
    throw new Error(`Unknown battery model: ${model}`);
  }
  if (model !== 'custom' || !custom) {
    return base;
  }
  const capacityMah = custom.capacityMah;
  return {
    ...base,
    lengthMm: custom.length,
    widthMm: custom.width,
    heightMm: custom.height,
    capacityMah,
    maxContinuousCurrentMa: Math.max(100, Math.round(capacityMah)),
    name: `Custom Cell — ${capacityMah} mAh`,
    shortName: `Custom (${capacityMah} mAh)`,
  };
}

export const CHARGER_SPECS: readonly ChargerSpec[] = [
  {
    circuit: 'controller-integrated',
    name: 'Controller-Integrated Charger',
    shortName: 'MCU Integrated',
    chargeCurrentMa: 100,
    provides5vBoost: false,
    maxOutputMa: 500,
    requiresControllerSupport: true,
    description:
      'Uses the onboard LiPo charger IC built into Nice!Nano v2 or Seeed XIAO nRF52840 (no extra PCB components).',
  },
  {
    circuit: 'mcp73831-onboard',
    name: 'MCP73831 Onboard Linear (SOT-23-5)',
    shortName: 'MCP73831 Onboard',
    chargeCurrentMa: 500,
    provides5vBoost: false,
    maxOutputMa: 500,
    requiresControllerSupport: false,
    description:
      'Single-cell CC/CV LiPo charger soldered directly on the keyboard PCB with programmable charge resistor.',
  },
  {
    circuit: 'tp4056-module',
    name: 'TP4056 USB-C Charger Breakout',
    shortName: 'TP4056 Module',
    chargeCurrentMa: 1000,
    provides5vBoost: false,
    maxOutputMa: 1000,
    requiresControllerSupport: false,
    description:
      'Economical 1A off-the-shelf module with optional DW01A/FS8205A discharge protection board.',
  },
  {
    circuit: 'bq24074-onboard',
    name: 'TI BQ24074 Power-Path Charger',
    shortName: 'BQ24074 Power-Path',
    chargeCurrentMa: 1500,
    provides5vBoost: false,
    maxOutputMa: 1500,
    requiresControllerSupport: false,
    description:
      'Load-sharing power-path IC that runs the keyboard cleanly while charging high-capacity cells up to 1.5A.',
  },
  {
    circuit: 'ups-5v-3a-sbc',
    name: '5V 3A SBC UPS Module (Boost + Charger)',
    shortName: '5V 3A SBC UPS',
    chargeCurrentMa: 2000,
    provides5vBoost: true,
    maxOutputMa: 3000,
    requiresControllerSupport: false,
    description:
      'Dedicated buck/boost uninterruptible power supply providing regulated 5V / 3A output for Raspberry Pi and SBC cyberdecks.',
  },
] as const;

const CHARGER_MAP = new Map<ChargerCircuit, ChargerSpec>(
  CHARGER_SPECS.map((spec) => [spec.circuit, spec]),
);

export function getChargerSpec(circuit: ChargerCircuit): ChargerSpec {
  const spec = CHARGER_MAP.get(circuit);
  if (!spec) {
    throw new Error(`Unknown charger circuit: ${circuit}`);
  }
  return spec;
}
