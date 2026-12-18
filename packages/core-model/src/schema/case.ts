import { z } from 'zod';

export const CaseMaterialSchema = z.enum([
  'pla',
  'petg',
  'abs',
  'asa',
  'resin',
  'cnc-aluminum',
  'acrylic-stacked',
  'wood',
]);
export type CaseMaterial = z.infer<typeof CaseMaterialSchema>;

export const CaseMountStyleSchema = z.enum([
  'tray',
  'gasket',
  'top-mount',
  'sandwich',
  'cyberdeck-clamshell',
]);
export type CaseMountStyle = z.infer<typeof CaseMountStyleSchema>;

export const CaseProfileSchema = z.enum(['high-profile', 'low-profile', 'floating']);
export type CaseProfile = z.infer<typeof CaseProfileSchema>;

export const HeatSetInsertSizeSchema = z.enum(['m2', 'm2.5', 'm3']);
export type HeatSetInsertSize = z.infer<typeof HeatSetInsertSizeSchema>;

export const CaseConfigSchema = z.object({
  enabled: z.boolean().default(true),
  material: CaseMaterialSchema.default('pla'),
  mountStyle: CaseMountStyleSchema.default('tray'),
  profile: CaseProfileSchema.default('high-profile'),
  typingAngleDeg: z.number().finite().min(0).max(15).default(6),
  frontHeightMm: z.number().finite().positive().default(18),
  wallThicknessMm: z.number().finite().positive().default(3.5),
  bezelWidthMm: z.number().finite().nonnegative().default(5),
  bottomThicknessMm: z.number().finite().positive().default(3),
  internalClearanceMm: z.number().finite().positive().default(5),
  cornerRadiusMm: z.number().finite().nonnegative().default(4),
  heatSetInsertSize: HeatSetInsertSizeSchema.default('m2'),
  includeWristRest: z.boolean().default(false),
  wristRestDepthMm: z.number().finite().positive().default(75),
  colorHex: z.string().default('#24292e'),
});
export type CaseConfig = z.infer<typeof CaseConfigSchema>;
export type CaseConfigInput = z.input<typeof CaseConfigSchema>;
