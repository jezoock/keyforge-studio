import { type ControllerId, getControllerSpec } from '@keyforge/core-model';
import { fmtNum, quoteStr } from '../sexpr.js';
import { getControllerPinNumber, roundCoord } from './pin-utils.js';

export type SchematicPinType =
  | 'passive'
  | 'input'
  | 'output'
  | 'bidirectional'
  | 'power_in'
  | 'power_out'
  | 'open_collector'
  | 'no_connect';

export interface SymbolPinDef {
  number: string;
  name: string;
  type: SchematicPinType;
  /** Local KiCad symbol coordinates (Y-up, multiples of 2.54 mm). */
  x: number;
  y: number;
  /** Angle pointing INTO the symbol body (0=right, 90=up, 180=left, 270=down). */
  angle: 0 | 90 | 180 | 270;
  length: number;
  hideNumber?: boolean;
  hideName?: boolean;
}

export type SymbolGraphic =
  | {
      kind: 'rect';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      fill?: 'none' | 'background' | 'outline';
      strokeWidth?: number;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      radius: number;
      fill?: 'none' | 'background' | 'outline';
      strokeWidth?: number;
    }
  | {
      kind: 'polyline';
      points: Array<[number, number]>;
      fill?: 'none' | 'background' | 'outline';
      strokeWidth?: number;
    };

export interface SymbolDef {
  libId: string;
  referencePrefix: string;
  defaultValue: string;
  defaultFootprint: string;
  lcsc?: string;
  mpn?: string;
  datasheet?: string;
  description: string;
  isPower?: boolean;
  inBom: boolean;
  onBoard: boolean;
  hidePinNames?: boolean;
  hidePinNumbers?: boolean;
  pinNameOffset?: number;
  graphics: SymbolGraphic[];
  pins: SymbolPinDef[];
  /** Visual bounding box in local Y-up coordinates (for schematic layout spacing). */
  bodyBounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function makeControllerSymbol(
  controllerId: ControllerId,
  libId: string,
  defaultFootprint: string,
  defaultValue: string,
  mpn: string,
): SymbolDef {
  const spec = getControllerSpec(controllerId);
  const half = spec.pinCount / 2;
  const topPinRow = Math.floor((half - 1) / 2);
  const bodyHalfW = half >= 12 ? 12.7 : 10.16;
  const pinX = bodyHalfW + 2.54;
  const topY = roundCoord((topPinRow + 1) * 2.54);
  const bottomY = roundCoord((topPinRow - (half - 1) - 1) * 2.54);

  const pins: SymbolPinDef[] = spec.pins.map((pin) => {
    const num = getControllerPinNumber(spec, pin.side, pin.position);
    const y = roundCoord((topPinRow - (pin.position - 1)) * 2.54);
    const isLeft = pin.side === 'left';
    const pinName = pin.mcuPin ? `${pin.label}` : pin.label;
    return {
      number: num,
      name: pinName,
      type: 'passive',
      x: isLeft ? -pinX : pinX,
      y,
      angle: isLeft ? 0 : 180,
      length: 2.54,
    };
  });

  return {
    libId,
    referencePrefix: 'U',
    defaultValue,
    defaultFootprint,
    mpn,
    description: spec.summary,
    inBom: true,
    onBoard: true,
    pinNameOffset: 1.016,
    graphics: [
      {
        kind: 'rect',
        x1: -bodyHalfW,
        y1: topY,
        x2: bodyHalfW,
        y2: bottomY,
        fill: 'background',
        strokeWidth: 0.254,
      },
    ],
    pins,
    bodyBounds: { minX: -pinX, minY: bottomY, maxX: pinX, maxY: topY },
  };
}

function makePowerSymbol(libId: string, value: string, isFlag = false): SymbolDef {
  const isGnd = value === 'GND';
  const graphics: SymbolGraphic[] = isGnd
    ? [
        {
          kind: 'polyline',
          points: [
            [0, 0],
            [0, -1.27],
            [1.27, -1.27],
            [0, -2.54],
            [-1.27, -1.27],
            [0, -1.27],
          ],
          strokeWidth: 0.254,
        },
      ]
    : isFlag
      ? [
          {
            kind: 'polyline',
            points: [
              [0, 0],
              [0, 1.27],
              [-1.016, 1.905],
              [0, 2.54],
              [1.016, 1.905],
              [0, 1.27],
            ],
            strokeWidth: 0.254,
          },
        ]
      : [
          {
            kind: 'polyline',
            points: [
              [-0.762, 1.27],
              [0, 2.54],
              [0.762, 1.27],
            ],
            strokeWidth: 0.254,
          },
          {
            kind: 'polyline',
            points: [
              [0, 0],
              [0, 2.54],
            ],
            strokeWidth: 0.254,
          },
        ];

  return {
    libId,
    referencePrefix: isFlag ? '#FLG' : '#PWR',
    defaultValue: value,
    defaultFootprint: '',
    description: isFlag ? 'Power rail driver flag for ERC' : `Power symbol (${value})`,
    isPower: true,
    inBom: false,
    onBoard: false,
    hidePinNames: true,
    hidePinNumbers: true,
    pinNameOffset: 0,
    graphics,
    pins: [
      {
        number: '1',
        name: isFlag ? 'pwr' : value,
        type: isFlag ? 'power_out' : 'power_in',
        x: 0,
        y: 0,
        angle: isGnd ? 270 : 90,
        length: 0,
        hideName: true,
        hideNumber: true,
      },
    ],
    bodyBounds: isGnd
      ? { minX: -1.27, minY: -2.54, maxX: 1.27, maxY: 0 }
      : { minX: -1.016, minY: 0, maxX: 1.016, maxY: 2.54 },
  };
}

function makeIcBoxSymbol(params: {
  libId: string;
  referencePrefix: string;
  defaultValue: string;
  defaultFootprint: string;
  lcsc?: string;
  mpn?: string;
  description: string;
  leftPins: Array<{ number: string; name: string; type?: SchematicPinType }>;
  rightPins: Array<{ number: string; name: string; type?: SchematicPinType }>;
  bodyHalfWidth?: number;
}): SymbolDef {
  const halfW = params.bodyHalfWidth ?? 7.62;
  const pinX = roundCoord(halfW + 2.54);
  const rows = Math.max(params.leftPins.length, params.rightPins.length, 1);
  const topPinIdx = Math.floor((rows - 1) / 2);
  const topY = roundCoord((topPinIdx + 1) * 2.54);
  const bottomY = roundCoord((topPinIdx - (rows - 1) - 1) * 2.54);

  const pins: SymbolPinDef[] = [];
  params.leftPins.forEach((p, idx) => {
    pins.push({
      number: p.number,
      name: p.name,
      type: p.type ?? 'passive',
      x: -pinX,
      y: roundCoord((topPinIdx - idx) * 2.54),
      angle: 0,
      length: 2.54,
    });
  });
  params.rightPins.forEach((p, idx) => {
    pins.push({
      number: p.number,
      name: p.name,
      type: p.type ?? 'passive',
      x: pinX,
      y: roundCoord((topPinIdx - idx) * 2.54),
      angle: 180,
      length: 2.54,
    });
  });

  return {
    libId: params.libId,
    referencePrefix: params.referencePrefix,
    defaultValue: params.defaultValue,
    defaultFootprint: params.defaultFootprint,
    ...(params.lcsc ? { lcsc: params.lcsc } : {}),
    ...(params.mpn ? { mpn: params.mpn } : {}),
    description: params.description,
    inBom: true,
    onBoard: true,
    pinNameOffset: 1.016,
    graphics: [
      {
        kind: 'rect',
        x1: -halfW,
        y1: topY,
        x2: halfW,
        y2: bottomY,
        fill: 'background',
        strokeWidth: 0.254,
      },
    ],
    pins,
    bodyBounds: { minX: -pinX, minY: bottomY, maxX: pinX, maxY: topY },
  };
}

export const SYMBOL_LIBRARY: readonly SymbolDef[] = [
  // Power symbols
  makePowerSymbol('power:GND', 'GND'),
  makePowerSymbol('power:+5V', '+5V'),
  makePowerSymbol('power:+3V3', '+3V3'),
  makePowerSymbol('power:VBAT', 'VBAT'),
  makePowerSymbol('power:VCHG', 'VCHG'),
  makePowerSymbol('power:PWR_FLAG', 'PWR_FLAG', true),

  // Matrix & Discrete
  {
    libId: 'KeyForge:SW_Push',
    referencePrefix: 'SW',
    defaultValue: 'SW_Push',
    defaultFootprint: 'KeyForge:SW_MX_Hotswap',
    lcsc: 'C2803347',
    mpn: 'CPG151101S11',
    description: 'Mechanical keyboard key switch (NO momentary)',
    inBom: true,
    onBoard: true,
    hidePinNames: true,
    pinNameOffset: 0.508,
    graphics: [
      { kind: 'circle', cx: -1.778, cy: 0, radius: 0.508, fill: 'none', strokeWidth: 0.254 },
      { kind: 'circle', cx: 1.778, cy: 0, radius: 0.508, fill: 'none', strokeWidth: 0.254 },
      {
        kind: 'polyline',
        points: [
          [-2.032, 1.27],
          [2.032, 1.27],
        ],
        strokeWidth: 0.254,
      },
      {
        kind: 'polyline',
        points: [
          [0, 1.27],
          [0, 2.54],
        ],
        strokeWidth: 0.254,
      },
    ],
    pins: [
      { number: '1', name: '1', type: 'passive', x: -5.08, y: 0, angle: 0, length: 2.54 },
      { number: '2', name: '2', type: 'passive', x: 5.08, y: 0, angle: 180, length: 2.54 },
    ],
    bodyBounds: { minX: -5.08, minY: -1.27, maxX: 5.08, maxY: 2.54 },
  },
  {
    libId: 'KeyForge:D_Small',
    referencePrefix: 'D',
    defaultValue: '1N4148W',
    defaultFootprint: 'KeyForge:D_SOD-123',
    lcsc: 'C81598',
    mpn: '1N4148W',
    description: 'Matrix anti-ghosting switching diode (1=K cathode, 2=A anode)',
    inBom: true,
    onBoard: true,
    hidePinNames: true,
    pinNameOffset: 0.508,
    graphics: [
      {
        kind: 'polyline',
        points: [
          [-1.27, 1.016],
          [-1.27, -1.016],
        ],
        strokeWidth: 0.254,
      },
      {
        kind: 'polyline',
        points: [
          [1.27, 1.016],
          [-1.27, 0],
          [1.27, -1.016],
          [1.27, 1.016],
        ],
        fill: 'none',
        strokeWidth: 0.254,
      },
      {
        kind: 'polyline',
        points: [
          [-2.54, 0],
          [2.54, 0],
        ],
        strokeWidth: 0.1524,
      },
    ],
    pins: [
      { number: '1', name: 'K', type: 'passive', x: -5.08, y: 0, angle: 0, length: 2.54 },
      { number: '2', name: 'A', type: 'passive', x: 5.08, y: 0, angle: 180, length: 2.54 },
    ],
    bodyBounds: { minX: -5.08, minY: -1.27, maxX: 5.08, maxY: 1.27 },
  },
  {
    libId: 'KeyForge:R_Small',
    referencePrefix: 'R',
    defaultValue: '4.7k',
    defaultFootprint: 'KeyForge:R_0603',
    lcsc: 'C25900',
    mpn: '0603WAF4701T5E',
    description: 'SMD resistor 0603',
    inBom: true,
    onBoard: true,
    hidePinNames: true,
    pinNameOffset: 0,
    graphics: [
      {
        kind: 'rect',
        x1: -2.54,
        y1: 1.016,
        x2: 2.54,
        y2: -1.016,
        fill: 'none',
        strokeWidth: 0.254,
      },
    ],
    pins: [
      { number: '1', name: '~', type: 'passive', x: -5.08, y: 0, angle: 0, length: 2.54 },
      { number: '2', name: '~', type: 'passive', x: 5.08, y: 0, angle: 180, length: 2.54 },
    ],
    bodyBounds: { minX: -5.08, minY: -1.27, maxX: 5.08, maxY: 1.27 },
  },
  {
    libId: 'KeyForge:C_Small',
    referencePrefix: 'C',
    defaultValue: '0.1uF',
    defaultFootprint: 'KeyForge:C_0603',
    lcsc: 'C15849',
    mpn: 'CL10B104KB8NNNC',
    description: 'SMD ceramic capacitor 0603',
    inBom: true,
    onBoard: true,
    hidePinNames: true,
    pinNameOffset: 0,
    graphics: [
      {
        kind: 'polyline',
        points: [
          [-0.508, -1.524],
          [-0.508, 1.524],
        ],
        strokeWidth: 0.3048,
      },
      {
        kind: 'polyline',
        points: [
          [0.508, -1.524],
          [0.508, 1.524],
        ],
        strokeWidth: 0.3048,
      },
      {
        kind: 'polyline',
        points: [
          [-2.54, 0],
          [-0.508, 0],
        ],
        strokeWidth: 0.1524,
      },
      {
        kind: 'polyline',
        points: [
          [0.508, 0],
          [2.54, 0],
        ],
        strokeWidth: 0.1524,
      },
    ],
    pins: [
      { number: '1', name: '~', type: 'passive', x: -5.08, y: 0, angle: 0, length: 2.54 },
      { number: '2', name: '~', type: 'passive', x: 5.08, y: 0, angle: 180, length: 2.54 },
    ],
    bodyBounds: { minX: -5.08, minY: -1.524, maxX: 5.08, maxY: 1.524 },
  },
  {
    libId: 'KeyForge:LED_Small',
    referencePrefix: 'D',
    defaultValue: 'LED_CHG',
    defaultFootprint: 'KeyForge:LED_0603',
    lcsc: 'C2286',
    mpn: 'KT-0603R',
    description: 'SMD status indicator LED 0603 (1=K cathode, 2=A anode)',
    inBom: true,
    onBoard: true,
    hidePinNames: true,
    pinNameOffset: 0.508,
    graphics: [
      {
        kind: 'polyline',
        points: [
          [-1.27, 1.016],
          [-1.27, -1.016],
        ],
        strokeWidth: 0.254,
      },
      {
        kind: 'polyline',
        points: [
          [1.27, 1.016],
          [-1.27, 0],
          [1.27, -1.016],
          [1.27, 1.016],
        ],
        strokeWidth: 0.254,
      },
      {
        kind: 'polyline',
        points: [
          [-0.508, 1.524],
          [-1.524, 2.54],
        ],
        strokeWidth: 0.1524,
      },
      {
        kind: 'polyline',
        points: [
          [0.762, 1.524],
          [-0.254, 2.54],
        ],
        strokeWidth: 0.1524,
      },
    ],
    pins: [
      { number: '1', name: 'K', type: 'passive', x: -5.08, y: 0, angle: 0, length: 2.54 },
      { number: '2', name: 'A', type: 'passive', x: 5.08, y: 0, angle: 180, length: 2.54 },
    ],
    bodyBounds: { minX: -5.08, minY: -1.27, maxX: 5.08, maxY: 2.54 },
  },

  // Controllers (generated directly from @keyforge/core-model controllers.ts)
  makeControllerSymbol(
    'promicro-rp2040',
    'KeyForge:ProMicro_RP2040',
    'KeyForge:Controller_ProMicro_RP2040',
    'ProMicro_RP2040',
    'PRO-MICRO-RP2040',
  ),
  makeControllerSymbol(
    'nicenano-v2',
    'KeyForge:NiceNano_v2',
    'KeyForge:Controller_NiceNano_v2',
    'NiceNano_v2',
    'NICE-NANO-V2',
  ),
  makeControllerSymbol(
    'xiao-nrf52840',
    'KeyForge:Seeed_XIAO_nRF52840',
    'KeyForge:Controller_Seeed_XIAO',
    'Seeed_XIAO_nRF52840',
    '102010448',
  ),
  makeControllerSymbol(
    'xiao-rp2040',
    'KeyForge:Seeed_XIAO_RP2040',
    'KeyForge:Controller_Seeed_XIAO',
    'Seeed_XIAO_RP2040',
    '102010428',
  ),

  // Power / Charging / BMS
  makeIcBoxSymbol({
    libId: 'KeyForge:IC_MCP73831',
    referencePrefix: 'U',
    defaultValue: 'MCP73831',
    defaultFootprint: 'KeyForge:IC_MCP73831_SOT23-5',
    lcsc: 'C424093',
    mpn: 'MCP73831T-2ACI/OT',
    description: 'Single-cell LiPo charge management controller (SOT-23-5)',
    leftPins: [
      { number: '4', name: 'VDD' },
      { number: '5', name: 'PROG' },
      { number: '2', name: 'VSS' },
    ],
    rightPins: [
      { number: '3', name: 'VBAT' },
      { number: '1', name: 'STAT' },
    ],
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:IC_DW01A',
    referencePrefix: 'U',
    defaultValue: 'DW01A',
    defaultFootprint: 'KeyForge:IC_DW01A_SOT23-6',
    lcsc: 'C351410',
    mpn: 'DW01A',
    description: 'One-cell Lithium-ion/Polymer battery protection IC (SOT-23-6)',
    leftPins: [
      { number: '5', name: 'VCC' },
      { number: '2', name: 'CS' },
      { number: '6', name: 'GND' },
    ],
    rightPins: [
      { number: '1', name: 'OD' },
      { number: '3', name: 'OC' },
      { number: '4', name: 'TD' },
    ],
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:IC_FS8205A',
    referencePrefix: 'Q',
    defaultValue: 'FS8205A',
    defaultFootprint: 'KeyForge:IC_FS8205A_TSSOP-8',
    lcsc: 'C16052',
    mpn: 'FS8205A',
    description: 'Dual N-channel enhancement mode MOSFET for BMS protection',
    leftPins: [
      { number: '1', name: 'D1' },
      { number: '2', name: 'S1' },
      { number: '3', name: 'S1' },
      { number: '4', name: 'G1' },
    ],
    rightPins: [
      { number: '8', name: 'D2' },
      { number: '7', name: 'S2' },
      { number: '6', name: 'S2' },
      { number: '5', name: 'G2' },
    ],
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:IC_MAX17048',
    referencePrefix: 'U',
    defaultValue: 'MAX17048',
    defaultFootprint: 'KeyForge:IC_MAX17048_DFN-8',
    lcsc: 'C2682616',
    mpn: 'MAX17048G+T10',
    description: 'ModelGauge 1-cell LiPo I2C fuel gauge IC (DFN-8)',
    leftPins: [
      { number: '2', name: 'CELL' },
      { number: '3', name: 'VDD' },
      { number: '1', name: 'CTG' },
      { number: '4', name: 'GND' },
    ],
    rightPins: [
      { number: '8', name: 'SDA' },
      { number: '7', name: 'SCL' },
      { number: '5', name: 'ALRT' },
      { number: '6', name: 'QSTRT' },
    ],
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Module_TP4056',
    referencePrefix: 'U',
    defaultValue: 'TP4056_Module',
    defaultFootprint: 'KeyForge:Module_TP4056',
    mpn: 'TP4056-USB-C',
    description: 'TP4056 1A LiPo USB-C charger breakout module',
    leftPins: [
      { number: '1', name: 'IN+' },
      { number: '2', name: 'IN-' },
      { number: '3', name: 'B+' },
    ],
    rightPins: [
      { number: '4', name: 'B-' },
      { number: '5', name: 'OUT+' },
      { number: '6', name: 'OUT-' },
    ],
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Module_BQ24074',
    referencePrefix: 'U',
    defaultValue: 'BQ24074_Module',
    defaultFootprint: 'KeyForge:Module_BQ24074',
    mpn: 'BQ24074RGTR',
    description: 'TI BQ24074 power-path LiPo charger module',
    leftPins: [
      { number: '1', name: 'IN' },
      { number: '2', name: 'GND' },
      { number: '5', name: 'EN' },
    ],
    rightPins: [
      { number: '3', name: 'BAT' },
      { number: '4', name: 'OUT' },
      { number: '6', name: 'CHG' },
    ],
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Module_UPS_5V_3A',
    referencePrefix: 'U',
    defaultValue: 'UPS_5V_3A',
    defaultFootprint: 'KeyForge:Module_UPS_5V_3A',
    mpn: 'UPS-5V-3A',
    description: '5V 3A SBC uninterruptible power supply boost + charger module',
    leftPins: [
      { number: '1', name: 'VIN_5V' },
      { number: '2', name: 'GND' },
    ],
    rightPins: [
      { number: '3', name: 'VOUT_5V' },
      { number: '4', name: 'VBAT' },
    ],
    bodyHalfWidth: 10.16,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Conn_JST_2Pin',
    referencePrefix: 'J',
    defaultValue: 'BATT_2P',
    defaultFootprint: 'KeyForge:Conn_JST_PH_2Pin',
    lcsc: 'C295747',
    mpn: 'S2B-PH-K-S',
    description: '2-pin LiPo/Li-Ion battery connector',
    leftPins: [
      { number: '1', name: '+' },
      { number: '2', name: '-' },
    ],
    rightPins: [],
    bodyHalfWidth: 5.08,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:SW_SPDT',
    referencePrefix: 'SW',
    defaultValue: 'SW_PWR',
    defaultFootprint: 'KeyForge:SW_SPDT_Slide',
    lcsc: 'C431540',
    mpn: 'MSK-12C02',
    description: 'SPDT sub-miniature slide power switch',
    leftPins: [
      { number: '1', name: 'A' },
      { number: '2', name: 'COM' },
      { number: '3', name: 'B' },
    ],
    rightPins: [],
    bodyHalfWidth: 5.08,
  }),

  // Peripherals
  makeIcBoxSymbol({
    libId: 'KeyForge:RotaryEncoder_EC11',
    referencePrefix: 'ENC',
    defaultValue: 'EC11',
    defaultFootprint: 'KeyForge:RotaryEncoder_EC11',
    lcsc: 'C470667',
    mpn: 'EC11E15244G1',
    description: 'EC11 rotary encoder with integrated momentary push switch',
    leftPins: [
      { number: 'A', name: 'A' },
      { number: 'C', name: 'C' },
      { number: 'B', name: 'B' },
    ],
    rightPins: [
      { number: 'S1', name: 'S1' },
      { number: 'S2', name: 'S2' },
    ],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:OLED_SSD1306_4Pin',
    referencePrefix: 'J',
    defaultValue: 'OLED_SSD1306',
    defaultFootprint: 'KeyForge:OLED_SSD1306_4Pin',
    mpn: 'SSD1306-4PIN',
    description: 'SSD1306 I2C OLED display 4-pin header',
    leftPins: [
      { number: '1', name: 'GND' },
      { number: '2', name: 'VCC' },
      { number: '3', name: 'SCL' },
      { number: '4', name: 'SDA' },
    ],
    rightPins: [],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:NiceView_5Pin',
    referencePrefix: 'J',
    defaultValue: 'NICE_VIEW',
    defaultFootprint: 'KeyForge:NiceView_5Pin',
    mpn: 'NICE-VIEW-5PIN',
    description: 'nice!view Sharp memory LCD 5-pin SPI header',
    leftPins: [
      { number: '1', name: 'MOSI' },
      { number: '2', name: 'SCK' },
      { number: '3', name: 'VCC' },
      { number: '4', name: 'GND' },
      { number: '5', name: 'CS' },
    ],
    rightPins: [],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Conn_FFC_6Pin',
    referencePrefix: 'J',
    defaultValue: 'FFC_6P_TPS',
    defaultFootprint: 'KeyForge:Conn_FFC_6Pin_0.5mm',
    lcsc: 'C2856800',
    mpn: 'AFC07-S06ECA-00',
    description: '6-pin 0.5mm FFC connector for Azoteq TPS43/TPS65 trackpad',
    leftPins: [
      { number: '1', name: 'VDD' },
      { number: '2', name: 'GND' },
      { number: '3', name: 'SDA' },
      { number: '4', name: 'SCL' },
      { number: '5', name: 'RDY' },
      { number: '6', name: 'NRST' },
    ],
    rightPins: [],
    bodyHalfWidth: 7.62,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Conn_FFC_12Pin',
    referencePrefix: 'J',
    defaultValue: 'FFC_12P_CIRQUE',
    defaultFootprint: 'KeyForge:Conn_FFC_12Pin_0.5mm',
    lcsc: 'C2856806',
    mpn: 'AFC07-S12ECA-00',
    description: '12-pin 0.5mm FFC connector for Cirque Pinnacle trackpad (I2C/SPI)',
    leftPins: [
      { number: '1', name: 'VDD' },
      { number: '2', name: 'GND' },
      { number: '3', name: 'SDA/MOSI' },
      { number: '4', name: 'SCL/SCK' },
      { number: '5', name: 'MISO' },
      { number: '6', name: 'CS' },
    ],
    rightPins: [
      { number: '7', name: 'DR' },
      { number: '8', name: 'GND' },
      { number: '9', name: 'GND' },
      { number: '10', name: 'GND' },
      { number: '11', name: 'NC' },
      { number: '12', name: 'NC' },
    ],
    bodyHalfWidth: 10.16,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Header_PMW3360_8Pin',
    referencePrefix: 'J',
    defaultValue: 'PMW3360_8P',
    defaultFootprint: 'KeyForge:Header_PMW3360_8Pin',
    mpn: 'PMW3360-HDR8',
    description: '8-pin SPI breakout header for PMW3360/PMW3389 trackball sensor',
    leftPins: [
      { number: '1', name: 'VCC' },
      { number: '2', name: 'GND' },
      { number: '3', name: 'MOSI' },
      { number: '4', name: 'MISO' },
    ],
    rightPins: [
      { number: '5', name: 'SCK' },
      { number: '6', name: 'NCS' },
      { number: '7', name: 'MOT' },
      { number: '8', name: 'RST' },
    ],
    bodyHalfWidth: 7.62,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Header_Pimoroni_Trackball_5Pin',
    referencePrefix: 'J',
    defaultValue: 'PIMORONI_TB_5P',
    defaultFootprint: 'KeyForge:Header_Pimoroni_Trackball_5Pin',
    mpn: 'PIM447-HDR5',
    description: '5-pin I2C header for Pimoroni Trackball breakout',
    leftPins: [
      { number: '1', name: '3V3' },
      { number: '2', name: 'SDA' },
      { number: '3', name: 'SCL' },
      { number: '4', name: 'INT' },
      { number: '5', name: 'GND' },
    ],
    rightPins: [],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:LED_SK6812_MINI_E',
    referencePrefix: 'D',
    defaultValue: 'SK6812MINI-E',
    defaultFootprint: 'KeyForge:LED_SK6812_MINI_E',
    lcsc: 'C5149201',
    mpn: 'SK6812MINI-E',
    description: 'Reverse-mount addressable per-key RGB LED (1=VDD, 2=DOUT, 3=VSS, 4=DIN)',
    leftPins: [
      { number: '1', name: 'VDD' },
      { number: '4', name: 'DIN' },
    ],
    rightPins: [
      { number: '2', name: 'DOUT' },
      { number: '3', name: 'VSS' },
    ],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:LED_WS2812B',
    referencePrefix: 'D',
    defaultValue: 'WS2812B',
    defaultFootprint: 'KeyForge:LED_WS2812B',
    lcsc: 'C114586',
    mpn: 'WS2812B-B/T',
    description: 'Addressable 5050 underglow RGB LED (1=VDD, 2=DOUT, 3=VSS, 4=DIN)',
    leftPins: [
      { number: '1', name: 'VDD' },
      { number: '4', name: 'DIN' },
    ],
    rightPins: [
      { number: '2', name: 'DOUT' },
      { number: '3', name: 'VSS' },
    ],
    bodyHalfWidth: 6.35,
  }),
  {
    libId: 'KeyForge:SW_Reset',
    referencePrefix: 'SW',
    defaultValue: 'SW_RESET',
    defaultFootprint: 'KeyForge:SW_Reset_Tactile',
    lcsc: 'C318884',
    mpn: 'TS-1187A-B-A-B',
    description: 'Momentary tactile reset pushbutton switch',
    inBom: true,
    onBoard: true,
    hidePinNames: true,
    pinNameOffset: 0.508,
    graphics: [
      { kind: 'circle', cx: -1.778, cy: 0, radius: 0.508, fill: 'none', strokeWidth: 0.254 },
      { kind: 'circle', cx: 1.778, cy: 0, radius: 0.508, fill: 'none', strokeWidth: 0.254 },
      {
        kind: 'polyline',
        points: [
          [-2.032, 1.27],
          [2.032, 1.27],
        ],
        strokeWidth: 0.254,
      },
      {
        kind: 'polyline',
        points: [
          [0, 1.27],
          [0, 2.54],
        ],
        strokeWidth: 0.254,
      },
    ],
    pins: [
      { number: '1', name: '1', type: 'passive', x: -5.08, y: 0, angle: 0, length: 2.54 },
      { number: '2', name: '2', type: 'passive', x: 5.08, y: 0, angle: 180, length: 2.54 },
    ],
    bodyBounds: { minX: -5.08, minY: -1.27, maxX: 5.08, maxY: 2.54 },
  },

  // SBC Link
  makeIcBoxSymbol({
    libId: 'KeyForge:Conn_JST_SH_4Pin_USB',
    referencePrefix: 'J',
    defaultValue: 'SBC_USB_4P',
    defaultFootprint: 'KeyForge:Conn_JST_SH_4Pin_USB',
    lcsc: 'C160404',
    mpn: 'SM04B-SRSS-TB',
    description: '4-pin JST-SH internal USB link to integrated SBC',
    leftPins: [
      { number: '1', name: '5V' },
      { number: '2', name: 'D-' },
      { number: '3', name: 'D+' },
      { number: '4', name: 'GND' },
    ],
    rightPins: [],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Header_USB_Select_3Pin',
    referencePrefix: 'J',
    defaultValue: 'USB_SEL',
    defaultFootprint: 'KeyForge:Header_USB_Select_3Pin',
    mpn: 'HDR-1X3-2.54',
    description: '3-pin jumper header selecting external USB vs internal SBC link',
    leftPins: [
      { number: '1', name: 'EXT' },
      { number: '2', name: 'COM' },
      { number: '3', name: 'SBC' },
    ],
    rightPins: [],
    bodyHalfWidth: 6.35,
  }),
  makeIcBoxSymbol({
    libId: 'KeyForge:Header_UART_4Pin',
    referencePrefix: 'J',
    defaultValue: 'SBC_UART_4P',
    defaultFootprint: 'KeyForge:Header_UART_4Pin',
    mpn: 'HDR-1X4-2.54',
    description: '4-pin UART serial header to integrated SBC',
    leftPins: [
      { number: '1', name: '3V3' },
      { number: '2', name: 'TX' },
      { number: '3', name: 'RX' },
      { number: '4', name: 'GND' },
    ],
    rightPins: [],
    bodyHalfWidth: 6.35,
  }),

  // Mechanical
  {
    libId: 'KeyForge:MountingHole',
    referencePrefix: 'H',
    defaultValue: 'MountingHole',
    defaultFootprint: 'KeyForge:MountingHole_M2',
    description: 'Mechanical PCB mounting hole (NPTH)',
    inBom: false,
    onBoard: true,
    hidePinNames: true,
    hidePinNumbers: true,
    pinNameOffset: 0,
    graphics: [
      { kind: 'circle', cx: 0, cy: 0, radius: 1.905, fill: 'none', strokeWidth: 0.508 },
      { kind: 'circle', cx: 0, cy: 0, radius: 1.27, fill: 'none', strokeWidth: 0.254 },
    ],
    pins: [
      {
        number: '1',
        name: '1',
        type: 'passive',
        x: 0,
        y: -2.54,
        angle: 90,
        length: 1.27,
        hideName: true,
        hideNumber: true,
      },
    ],
    bodyBounds: { minX: -2.54, minY: -2.54, maxX: 2.54, maxY: 2.54 },
  },
];

const SYMBOL_MAP = new Map<string, SymbolDef>(SYMBOL_LIBRARY.map((def) => [def.libId, def]));

export function getSymbolDef(libId: string): SymbolDef {
  const def = SYMBOL_MAP.get(libId);
  if (!def) {
    throw new Error(`Unknown KeyForge symbol libId: "${libId}"`);
  }
  return def;
}

export function hasSymbolDef(libId: string): boolean {
  return SYMBOL_MAP.has(libId);
}

function emitGraphic(g: SymbolGraphic): string {
  const fillType = g.fill ?? 'none';
  const strokeW = fmtNum(g.strokeWidth ?? 0.254, 4);
  if (g.kind === 'rect') {
    return `\t\t\t\t(rectangle (start ${fmtNum(g.x1)} ${fmtNum(g.y1)}) (end ${fmtNum(g.x2)} ${fmtNum(g.y2)}) (stroke (width ${strokeW}) (type default)) (fill (type ${fillType})))`;
  }
  if (g.kind === 'circle') {
    return `\t\t\t\t(circle (center ${fmtNum(g.cx)} ${fmtNum(g.cy)}) (radius ${fmtNum(g.radius)}) (stroke (width ${strokeW}) (type default)) (fill (type ${fillType})))`;
  }
  const pts = g.points.map(([px, py]) => `(xy ${fmtNum(px)} ${fmtNum(py)})`).join(' ');
  return `\t\t\t\t(polyline (pts ${pts}) (stroke (width ${strokeW}) (type default)) (fill (type ${fillType})))`;
}

function emitPin(pin: SymbolPinDef): string {
  const nameEffects = pin.hideName
    ? '(effects (font (size 1.27 1.27)) (hide yes))'
    : '(effects (font (size 1.27 1.27)))';
  const numEffects = pin.hideNumber
    ? '(effects (font (size 1.27 1.27)) (hide yes))'
    : '(effects (font (size 1.27 1.27)))';
  return `\t\t\t\t(pin ${pin.type} line (at ${fmtNum(pin.x)} ${fmtNum(pin.y)} ${pin.angle}) (length ${fmtNum(pin.length)}) (name ${quoteStr(pin.name)} ${nameEffects}) (number ${quoteStr(pin.number)} ${numEffects}))`;
}

/**
 * Serializes a single KiCad 8 `(symbol ...)` definition for embedding in `(lib_symbols ...)`.
 */
export function emitLibSymbolSExpr(def: SymbolDef): string {
  const shortName = def.libId.includes(':') ? (def.libId.split(':')[1] ?? def.libId) : def.libId;
  const lines: string[] = [`\t\t(symbol ${quoteStr(def.libId)}`];

  if (def.isPower) {
    lines.push('\t\t\t(power)');
  }
  if (def.hidePinNumbers) {
    lines.push('\t\t\t(pin_numbers (hide yes))');
  }
  const pinNamesAttrs = [`(offset ${fmtNum(def.pinNameOffset ?? 1.016, 3)})`];
  if (def.hidePinNames) {
    pinNamesAttrs.push('(hide yes)');
  }
  lines.push(`\t\t\t(pin_names ${pinNamesAttrs.join(' ')})`);
  lines.push('\t\t\t(exclude_from_sim no)');
  lines.push(`\t\t\t(in_bom ${def.inBom ? 'yes' : 'no'})`);
  lines.push(`\t\t\t(on_board ${def.onBoard ? 'yes' : 'no'})`);

  const refY = roundCoord(def.bodyBounds.maxY + 1.27);
  const valY = roundCoord(def.bodyBounds.minY - 1.27);
  const refEffects = def.isPower
    ? '(effects (font (size 1.27 1.27)) (hide yes))'
    : '(effects (font (size 1.27 1.27)))';

  lines.push(
    `\t\t\t(property "Reference" ${quoteStr(def.referencePrefix)} (at 0 ${fmtNum(refY)} 0) ${refEffects})`,
  );
  lines.push(
    `\t\t\t(property "Value" ${quoteStr(def.defaultValue)} (at 0 ${fmtNum(valY)} 0) (effects (font (size 1.27 1.27))))`,
  );
  lines.push(
    `\t\t\t(property "Footprint" ${quoteStr(def.defaultFootprint)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
  );
  lines.push(
    `\t\t\t(property "Datasheet" ${quoteStr(def.datasheet ?? '~')} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
  );
  lines.push(
    `\t\t\t(property "Description" ${quoteStr(def.description)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
  );
  if (def.lcsc) {
    lines.push(
      `\t\t\t(property "LCSC" ${quoteStr(def.lcsc)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
  }
  if (def.mpn) {
    lines.push(
      `\t\t\t(property "MPN" ${quoteStr(def.mpn)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
  }

  lines.push(`\t\t\t(symbol ${quoteStr(`${shortName}_0_1`)}`);
  for (const g of def.graphics) {
    lines.push(emitGraphic(g));
  }
  lines.push('\t\t\t)');

  lines.push(`\t\t\t(symbol ${quoteStr(`${shortName}_1_1`)}`);
  for (const pin of def.pins) {
    lines.push(emitPin(pin));
  }
  lines.push('\t\t\t)');

  lines.push('\t\t)');
  return lines.join('\n');
}
