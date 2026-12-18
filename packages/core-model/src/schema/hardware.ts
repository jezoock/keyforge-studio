import { z } from 'zod';
import { KeyMatrixCoordSchema } from './kle.js';

export const ConnectivitySchema = z.enum(['wired', 'wireless-ble']);
export type Connectivity = z.infer<typeof ConnectivitySchema>;

export const ControllerIdSchema = z.enum([
  'promicro-rp2040',
  'nicenano-v2',
  'xiao-nrf52840',
  'xiao-rp2040',
]);
export type ControllerId = z.infer<typeof ControllerIdSchema>;

export const SwitchTypeSchema = z.enum([
  'mx-solder',
  'mx-hotswap',
  'choc-v1-solder',
  'choc-v1-hotswap',
]);
export type SwitchType = z.infer<typeof SwitchTypeSchema>;

export const StabilizerTypeSchema = z.enum(['cherry-pcb', 'cherry-plate', 'costar']);
export type StabilizerType = z.infer<typeof StabilizerTypeSchema>;

export const DiodePackageSchema = z.enum(['sod-123', 'do-35']);
export type DiodePackage = z.infer<typeof DiodePackageSchema>;

export const MatrixDirectionSchema = z.enum(['col2row', 'row2col']);
export type MatrixDirection = z.infer<typeof MatrixDirectionSchema>;

export const BatteryModelSchema = z.enum([
  'lipo-301230-110',
  'lipo-402030-250',
  'lipo-603048-1000',
  'lipo-103450-2000',
  'liion-18650-3500',
  'custom',
]);
export type BatteryModel = z.infer<typeof BatteryModelSchema>;

export const BatteryDimensionsSchema = z.object({
  length: z.number().finite().positive(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  capacityMah: z.number().finite().positive(),
});
export type BatteryDimensions = z.infer<typeof BatteryDimensionsSchema>;

export const ChargerCircuitSchema = z.enum([
  'controller-integrated',
  'mcp73831-onboard',
  'tp4056-module',
  'bq24074-onboard',
  'ups-5v-3a-sbc',
]);
export type ChargerCircuit = z.infer<typeof ChargerCircuitSchema>;

export const BatteryConnectorSchema = z.enum(['jst-ph-2', 'jst-sh-2', 'solder-pads']);
export type BatteryConnector = z.infer<typeof BatteryConnectorSchema>;

export const PowerConfigSchema = z.object({
  enabled: z.boolean().default(false),
  batteryModel: BatteryModelSchema.default('lipo-402030-250'),
  batteryDimensionsMm: BatteryDimensionsSchema.optional(),
  chargerCircuit: ChargerCircuitSchema.default('controller-integrated'),
  bmsProtection: z.boolean().default(false),
  fuelGauge: z.boolean().default(false),
  powerSwitch: z.boolean().default(false),
  batteryConnector: BatteryConnectorSchema.default('jst-ph-2'),
});
export type PowerConfig = z.infer<typeof PowerConfigSchema>;

export const EncoderConfigSchema = z.object({
  id: z.string().min(1),
  model: z.literal('ec11'),
  pushSwitch: z.boolean().default(true),
  keyId: z.string().min(1).optional(),
  xMm: z.number().finite().optional(),
  yMm: z.number().finite().optional(),
});
export type EncoderConfig = z.infer<typeof EncoderConfigSchema>;

export const DisplayModelSchema = z.enum(['ssd1306-091', 'ssd1306-096', 'nice-view']);
export type DisplayModel = z.infer<typeof DisplayModelSchema>;

export const DisplayConfigSchema = z.object({
  model: DisplayModelSchema,
  bus: z.enum(['i2c', 'spi']),
  keyId: z.string().min(1).optional(),
  xMm: z.number().finite().optional(),
  yMm: z.number().finite().optional(),
  rotationDeg: z.number().finite().optional(),
});
export type DisplayConfig = z.infer<typeof DisplayConfigSchema>;

export const TrackpadModelSchema = z.enum([
  'azoteq-tps43',
  'azoteq-tps65',
  'cirque-23',
  'cirque-35',
  'cirque-40',
]);
export type TrackpadModel = z.infer<typeof TrackpadModelSchema>;

export const TrackpadConfigSchema = z.object({
  model: TrackpadModelSchema,
  bus: z.enum(['i2c', 'spi']),
  keyId: z.string().min(1).optional(),
  xMm: z.number().finite().optional(),
  yMm: z.number().finite().optional(),
});
export type TrackpadConfig = z.infer<typeof TrackpadConfigSchema>;

export const TrackballModelSchema = z.enum([
  'pmw3360-25',
  'pmw3360-34',
  'pmw3360-38',
  'pmw3389-34',
  'pimoroni-i2c',
]);
export type TrackballModel = z.infer<typeof TrackballModelSchema>;

export const TrackballBearingTypeSchema = z.enum(['ceramic-2.5mm', 'btu', 'none']);
export type TrackballBearingType = z.infer<typeof TrackballBearingTypeSchema>;

export const TrackballConfigSchema = z.object({
  model: TrackballModelSchema,
  bus: z.enum(['spi', 'i2c']),
  bearingType: TrackballBearingTypeSchema,
  keyId: z.string().min(1).optional(),
  xMm: z.number().finite().optional(),
  yMm: z.number().finite().optional(),
});
export type TrackballConfig = z.infer<typeof TrackballConfigSchema>;

export const PeripheralsConfigSchema = z.object({
  encoders: z.array(EncoderConfigSchema).default([]),
  display: DisplayConfigSchema.nullable().default(null),
  trackpad: TrackpadConfigSchema.nullable().default(null),
  trackball: TrackballConfigSchema.nullable().default(null),
  rgbPerKey: z.boolean().default(false),
  rgbUnderglow: z.number().int().min(0).max(64).default(0),
  resetSwitch: z.boolean().default(true),
});
export type PeripheralsConfig = z.infer<typeof PeripheralsConfigSchema>;

export const SbcPortTypeSchema = z.enum([
  'usb-c',
  'usb-a',
  'micro-hdmi',
  'mini-hdmi',
  'hdmi',
  'ethernet',
  'audio-35mm',
  'microsd',
  'gpio-40pin',
  'csi',
  'dsi',
  'other',
]);
export type SbcPortType = z.infer<typeof SbcPortTypeSchema>;

export const SbcPortSideSchema = z.enum(['left', 'right', 'top', 'bottom', 'front', 'rear']);
export type SbcPortSide = z.infer<typeof SbcPortSideSchema>;

export const SbcPortSpecSchema = z.object({
  id: z.string().min(1),
  type: SbcPortTypeSchema,
  side: SbcPortSideSchema,
  offsetMm: z.number().finite().nonnegative(),
  widthMm: z.number().finite().positive(),
  heightMm: z.number().finite().positive(),
  zOffsetMm: z.number().finite().default(0),
});
export type SbcPortSpec = z.infer<typeof SbcPortSpecSchema>;

export const SbcMechanicalSpecSchema = z.object({
  widthMm: z.number().finite().positive(),
  lengthMm: z.number().finite().positive(),
  pcbThicknessMm: z.number().finite().positive().default(1.6),
  maxComponentHeightMm: z.number().finite().positive(),
  mountingHoleSpacingMm: z.object({
    x: z.number().finite().positive(),
    y: z.number().finite().positive(),
  }),
  mountingHoleDiameterMm: z.number().finite().positive().default(2.75),
  ports: z.array(SbcPortSpecSchema).default([]),
});
export type SbcMechanicalSpec = z.infer<typeof SbcMechanicalSpecSchema>;

export const SbcModelSchema = z.enum([
  'rpi-zero-2w',
  'rpi-4b',
  'rpi-5',
  'rpi-cm4-nano',
  'rpi-cm5-nano',
  'radxa-zero-3w',
  'custom',
]);
export type SbcModel = z.infer<typeof SbcModelSchema>;

export const SbcPlacementSchema = z.enum(['rear-bay', 'under-pcb']);
export type SbcPlacement = z.infer<typeof SbcPlacementSchema>;

export const SbcKeyboardLinkSchema = z.enum(['internal-usb-jst', 'uart', 'ble']);
export type SbcKeyboardLink = z.infer<typeof SbcKeyboardLinkSchema>;

export const SbcCoolingSchema = z.enum(['passive-heatsink', 'fan-30mm', 'fan-40mm']);
export type SbcCooling = z.infer<typeof SbcCoolingSchema>;

export const SbcConfigSchema = z.object({
  enabled: z.boolean().default(false),
  model: SbcModelSchema.default('rpi-5'),
  placement: SbcPlacementSchema.default('rear-bay'),
  keyboardLink: SbcKeyboardLinkSchema.default('internal-usb-jst'),
  externalUsbPassThrough: z.boolean().default(true),
  cooling: SbcCoolingSchema.default('passive-heatsink'),
  exposeGpioSlot: z.boolean().default(false),
  customDimensions: SbcMechanicalSpecSchema.optional(),
});
export type SbcConfig = z.infer<typeof SbcConfigSchema>;

export const MatrixModeSchema = z.enum(['geometric', 'compact', 'manual']);
export type MatrixMode = z.infer<typeof MatrixModeSchema>;

export const MatrixTopologySchema = z.enum(['standard', 'duplex']);
export type MatrixTopology = z.infer<typeof MatrixTopologySchema>;

export const MatrixAssignmentSchema = z.object({
  mode: MatrixModeSchema.default('geometric'),
  topology: MatrixTopologySchema.default('standard'),
  rows: z.number().int().min(0).default(0),
  cols: z.number().int().min(0).default(0),
  rowPins: z.array(z.string().min(1)).default([]),
  colPins: z.array(z.string().min(1)).default([]),
  keyMap: z.record(z.string().min(1), KeyMatrixCoordSchema).default({}),
});
export type MatrixAssignment = z.infer<typeof MatrixAssignmentSchema>;

export const HardwareConfigSchema = z.object({
  connectivity: ConnectivitySchema.default('wired'),
  controller: ControllerIdSchema.default('promicro-rp2040'),
  switchType: SwitchTypeSchema.default('mx-hotswap'),
  stabilizerType: StabilizerTypeSchema.default('cherry-pcb'),
  diodePackage: DiodePackageSchema.default('sod-123'),
  matrixDirection: MatrixDirectionSchema.default('col2row'),
  power: PowerConfigSchema.default({}),
  peripherals: PeripheralsConfigSchema.default({}),
  sbc: SbcConfigSchema.default({}),
  matrix: MatrixAssignmentSchema.default({}),
});
export type HardwareConfig = z.infer<typeof HardwareConfigSchema>;
export type HardwareConfigInput = z.input<typeof HardwareConfigSchema>;
