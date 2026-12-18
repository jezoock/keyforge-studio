import { z } from 'zod';

export const CurrencySchema = z.enum(['EUR', 'USD']);
export type Currency = z.infer<typeof CurrencySchema>;

export const SourcingStrategySchema = z.enum(['lowest-unit-cost', 'min-suppliers']);
export type SourcingStrategy = z.infer<typeof SourcingStrategySchema>;

export const BomCategorySchema = z.enum([
  'switches',
  'stabilizers',
  'diodes',
  'controller',
  'pcb',
  'plate',
  'case',
  'peripherals',
  'power',
  'sbc',
  'fasteners',
  'keycaps',
  'other',
]);
export type BomCategory = z.infer<typeof BomCategorySchema>;

export const BomOverrideSchema = z.object({
  id: z.string().min(1),
  partKey: z.string().min(1),
  category: BomCategorySchema.optional(),
  label: z.string().min(1).optional(),
  supplier: z.string().min(1).optional(),
  sku: z.string().min(1).optional(),
  url: z.string().url().optional(),
  quantity: z.number().int().min(0).optional(),
  unitPrice: z.number().finite().nonnegative().optional(),
  currency: CurrencySchema.optional(),
  excluded: z.boolean().default(false),
  notes: z.string().default(''),
});
export type BomOverride = z.infer<typeof BomOverrideSchema>;
export type BomOverrideInput = z.input<typeof BomOverrideSchema>;

export const SourcingPreferencesSchema = z.object({
  currency: CurrencySchema.default('EUR'),
  strategy: SourcingStrategySchema.default('lowest-unit-cost'),
  preferredSuppliers: z.array(z.string().min(1)).default(['LCSC', 'JLCPCB', 'AliExpress']),
  spareMarginPercent: z.number().finite().min(0).max(100).default(10),
  pcbQuantity: z.number().int().min(1).max(100).default(5),
  includeShippingEstimate: z.boolean().default(true),
});
export type SourcingPreferences = z.infer<typeof SourcingPreferencesSchema>;
export type SourcingPreferencesInput = z.input<typeof SourcingPreferencesSchema>;
