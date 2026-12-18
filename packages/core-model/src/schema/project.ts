import { type ZodError, z } from 'zod';
import { BomOverrideSchema, SourcingPreferencesSchema } from './bom.js';
import { CaseConfigSchema } from './case.js';
import { HardwareConfigSchema } from './hardware.js';
import { KleLayoutSchema } from './kle.js';
import { PcbConfigSchema } from './pcb.js';
import { PlateConfigSchema } from './plate.js';

export const KeyboardProjectSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  layout: KleLayoutSchema,
  hardware: HardwareConfigSchema.default({}),
  plate: PlateConfigSchema.default({}),
  pcb: PcbConfigSchema.default({}),
  case: CaseConfigSchema.default({}),
  bomOverrides: z.array(BomOverrideSchema).default([]),
  sourcingPreferences: SourcingPreferencesSchema.default({}),
});

export type KeyboardProject = z.infer<typeof KeyboardProjectSchema>;
export type KeyboardProjectInput = z.input<typeof KeyboardProjectSchema>;

export class ProjectParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ProjectParseError';
  }
}

export class ProjectValidationError extends Error {
  readonly issues: ZodError['issues'];

  constructor(error: ZodError) {
    const summary = error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    super(`Project validation failed: ${summary}`, { cause: error });
    this.name = 'ProjectValidationError';
    this.issues = error.issues;
  }
}

export function slugifyProjectName(name: string): string {
  const normalized = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized.length > 0 ? normalized : 'untitled-keyboard';
}

function createProjectId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultProject(
  overrides: Partial<KeyboardProjectInput> = {},
): KeyboardProject {
  const rawName = overrides.name?.trim();
  const name = rawName && rawName.length > 0 ? rawName : 'Untitled Keyboard';
  const rawSlug = overrides.slug?.trim();
  const slug = rawSlug && rawSlug.length > 0 ? rawSlug : slugifyProjectName(name);
  const now = new Date().toISOString();

  return KeyboardProjectSchema.parse({
    schemaVersion: 1,
    id: overrides.id ?? createProjectId(),
    slug,
    name,
    description: overrides.description ?? '',
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    layout: overrides.layout ?? {
      meta: { name },
      keys: [],
    },
    hardware: overrides.hardware ?? {},
    plate: overrides.plate ?? {},
    pcb: overrides.pcb ?? {},
    case: overrides.case ?? {},
    bomOverrides: overrides.bomOverrides ?? [],
    sourcingPreferences: overrides.sourcingPreferences ?? {},
  });
}

export function validateProject(
  data: unknown,
): z.SafeParseReturnType<KeyboardProjectInput, KeyboardProject> {
  return KeyboardProjectSchema.safeParse(data);
}

export function parseProjectJson(json: string): KeyboardProject {
  if (typeof json !== 'string' || json.trim().length === 0) {
    throw new ProjectParseError('Project JSON input is empty.');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ProjectParseError(`Invalid project JSON: ${detail}`, { cause: error });
  }

  const parsed = KeyboardProjectSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProjectValidationError(parsed.error);
  }
  return parsed.data;
}

export function serializeProjectJson(project: KeyboardProject, pretty = true): string {
  const validated = KeyboardProjectSchema.parse(project);
  return JSON.stringify(validated, null, pretty ? 2 : undefined);
}
