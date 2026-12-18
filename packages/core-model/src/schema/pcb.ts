import { z } from 'zod';

export const PcbFinishSchema = z.enum(['hasl', 'lead-free-hasl', 'enig']);
export type PcbFinish = z.infer<typeof PcbFinishSchema>;

export const PcbSolderMaskColorSchema = z.enum([
  'black',
  'white',
  'green',
  'blue',
  'red',
  'purple',
  'yellow',
  'matte-black',
]);
export type PcbSolderMaskColor = z.infer<typeof PcbSolderMaskColorSchema>;

export const PcbSilkscreenColorSchema = z.enum(['white', 'black']);
export type PcbSilkscreenColor = z.infer<typeof PcbSilkscreenColorSchema>;

export const PcbEdgeCutShapeSchema = z.enum(['rectangular', 'rounded', 'tight-contour']);
export type PcbEdgeCutShape = z.infer<typeof PcbEdgeCutShapeSchema>;

export const PcbControllerPlacementSchema = z.enum([
  'top-left',
  'top-center',
  'top-right',
  'under-spacebar',
  'bottom-center',
]);
export type PcbControllerPlacement = z.infer<typeof PcbControllerPlacementSchema>;

export const PcbAutoRouteEngineSchema = z.enum(['freerouting', 'fastroute', 'manual']);
export type PcbAutoRouteEngine = z.infer<typeof PcbAutoRouteEngineSchema>;

export const PcbTraceRoutingSchema = z.object({
  signalWidthMm: z.number().finite().positive().default(0.25),
  powerWidthMm: z.number().finite().positive().default(0.5),
  clearanceMm: z.number().finite().positive().default(0.2),
  viaDiameterMm: z.number().finite().positive().default(0.6),
  viaDrillMm: z.number().finite().positive().default(0.3),
});
export type PcbTraceRouting = z.infer<typeof PcbTraceRoutingSchema>;

export const PcbPlacementOverrideSchema = z.object({
  dxMm: z.number().finite().default(0),
  dyMm: z.number().finite().default(0),
  rotationDeg: z.number().finite().optional(),
  side: z.enum(['F.Cu', 'B.Cu']).optional(),
});
export type PcbPlacementOverride = z.infer<typeof PcbPlacementOverrideSchema>;

export const PcbConfigSchema = z.object({
  thicknessMm: z.number().finite().positive().default(1.6),
  layers: z.union([z.literal(2), z.literal(4)]).default(2),
  copperWeightOz: z.union([z.literal(1), z.literal(2)]).default(1),
  surfaceFinish: PcbFinishSchema.default('enig'),
  solderMaskColor: PcbSolderMaskColorSchema.default('matte-black'),
  silkscreenColor: PcbSilkscreenColorSchema.default('white'),
  edgeCutShape: PcbEdgeCutShapeSchema.default('rounded'),
  edgeMarginMm: z.number().finite().nonnegative().default(3.5),
  cornerRadiusMm: z.number().finite().nonnegative().default(3),
  controllerPlacement: PcbControllerPlacementSchema.default('top-center'),
  usbCutoutSide: z.enum(['top', 'left', 'right']).default('top'),
  autoRouteEngine: PcbAutoRouteEngineSchema.default('freerouting'),
  routingRules: PcbTraceRoutingSchema.default({}),
  placementOverrides: z.record(z.string(), PcbPlacementOverrideSchema).default({}),
});
export type PcbConfig = z.infer<typeof PcbConfigSchema>;
export type PcbConfigInput = z.input<typeof PcbConfigSchema>;
