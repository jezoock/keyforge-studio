import { z } from 'zod';

export const PlateMaterialSchema = z.enum([
  'fr4',
  'aluminum',
  'brass',
  'polycarbonate',
  'pom',
  'acrylic',
  'steel',
]);
export type PlateMaterial = z.infer<typeof PlateMaterialSchema>;

export const PlateMountStyleSchema = z.enum([
  'tray',
  'gasket',
  'top-mount',
  'sandwich',
  'integrated',
]);
export type PlateMountStyle = z.infer<typeof PlateMountStyleSchema>;

export const PlateCutoutStandardSchema = z.enum(['mx-14mm', 'mx-14mm-tabs', 'choc-v1', 'choc-v2']);
export type PlateCutoutStandard = z.infer<typeof PlateCutoutStandardSchema>;

export const PlateConfigSchema = z.object({
  enabled: z.boolean().default(true),
  material: PlateMaterialSchema.default('fr4'),
  thicknessMm: z.number().finite().positive().default(1.5),
  mountStyle: PlateMountStyleSchema.default('tray'),
  cutoutStandard: PlateCutoutStandardSchema.default('mx-14mm'),
  kerfCompensationMm: z.number().finite().min(-0.5).max(0.5).default(0),
  edgeMarginMm: z.number().finite().nonnegative().default(4),
  cornerRadiusMm: z.number().finite().nonnegative().default(3),
  bottomPlateEnabled: z.boolean().default(true),
  bottomPlateThicknessMm: z.number().finite().positive().default(1.6),
  acousticReliefCuts: z.boolean().default(false),
  mountingHoleDiameterMm: z.number().finite().positive().default(2.2),
  gasketTabCount: z.number().int().min(0).max(24).default(8),
});
export type PlateConfig = z.infer<typeof PlateConfigSchema>;
export type PlateConfigInput = z.input<typeof PlateConfigSchema>;
