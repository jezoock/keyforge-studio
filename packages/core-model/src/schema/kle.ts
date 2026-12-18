import { z } from 'zod';

export const KeyRoleSchema = z.enum([
  'switch',
  'encoder',
  'oled',
  'trackpad',
  'trackball',
  'blocker',
]);
export type KeyRole = z.infer<typeof KeyRoleSchema>;

export const StabilizerSpecSchema = z.enum([
  'auto',
  'none',
  '2u',
  '2.25u',
  '2.75u',
  '3u',
  '6u',
  '6.25u',
  '7u',
]);
export type StabilizerSpec = z.infer<typeof StabilizerSpecSchema>;

export const KeyMatrixCoordSchema = z.object({
  row: z.number().int().min(0),
  col: z.number().int().min(0),
  duplexHalf: z.union([z.literal(0), z.literal(1)]).optional(),
});
export type KeyMatrixCoord = z.infer<typeof KeyMatrixCoordSchema>;

export const KleBackgroundSchema = z.object({
  name: z.string().default(''),
  style: z.string().default(''),
});
export type KleBackground = z.infer<typeof KleBackgroundSchema>;

export const KleMetadataSchema = z.object({
  name: z.string().default(''),
  author: z.string().default(''),
  notes: z.string().default(''),
  backcolor: z.string().default('#eeeeee'),
  background: KleBackgroundSchema.nullable().default(null),
  switchMount: z.string().default(''),
  switchBrand: z.string().default(''),
  switchType: z.string().default(''),
  radii: z.string().default(''),
  css: z.string().default(''),
  pcb: z.boolean().optional(),
  plate: z.boolean().optional(),
});
export type KleMetadata = z.infer<typeof KleMetadataSchema>;
export type KleMetadataInput = z.input<typeof KleMetadataSchema>;

const OptionalTextColorSlotSchema = z
  .string()
  .nullish()
  .transform((value): string | undefined => (value === null ? undefined : value));

const OptionalTextSizeSlotSchema = z
  .number()
  .finite()
  .nonnegative()
  .nullish()
  .transform((value): number | undefined => (value === null || value === 0 ? undefined : value));

export function createEmptyLabels(): string[] {
  return Array.from({ length: 12 }, () => '');
}

export const PhysicalKeySchema = z.object({
  id: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().finite().positive().default(1),
  h: z.number().finite().positive().default(1),
  x2: z.number().finite().default(0),
  y2: z.number().finite().default(0),
  w2: z.number().finite().nonnegative().default(0),
  h2: z.number().finite().nonnegative().default(0),
  rotationAngle: z.number().finite().default(0),
  rotationX: z.number().finite().default(0),
  rotationY: z.number().finite().default(0),
  color: z.string().default('#cccccc'),
  defaultTextColor: z.string().default('#000000'),
  textColor: z.array(OptionalTextColorSlotSchema).max(12).default([]),
  defaultTextSize: z.number().finite().positive().default(3),
  textSize: z.array(OptionalTextSizeSlotSchema).max(12).default([]),
  labels: z.array(z.string()).length(12).default(createEmptyLabels),
  align: z.number().int().min(0).max(7).default(4),
  profile: z.string().default(''),
  nub: z.boolean().default(false),
  stepped: z.boolean().default(false),
  decal: z.boolean().default(false),
  ghost: z.boolean().default(false),
  role: KeyRoleSchema.default('switch'),
  stabilizer: StabilizerSpecSchema.default('auto'),
  matrix: KeyMatrixCoordSchema.nullable().default(null),
  moduleId: z.string().min(1).optional(),
});
export type PhysicalKey = z.infer<typeof PhysicalKeySchema>;
export type PhysicalKeyInput = z.input<typeof PhysicalKeySchema>;

export const KleLayoutSchema = z.object({
  meta: KleMetadataSchema.default({}),
  keys: z.array(PhysicalKeySchema),
});
export type KleLayout = z.infer<typeof KleLayoutSchema>;
export type KleLayoutInput = z.input<typeof KleLayoutSchema>;
