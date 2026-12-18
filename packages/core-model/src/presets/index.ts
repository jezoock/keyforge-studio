import {
  type KeyboardProject,
  KeyboardProjectSchema,
  slugifyProjectName,
} from '../schema/project.js';
import { ansi60Preset } from './ansi-60.js';
import { cyberdeck65Rpi5Preset } from './cyberdeck-65-rpi5.js';
import { ergo65TrackpadPreset } from './ergo-65-trackpad.js';
import { iso60FrPreset } from './iso-60-fr.js';
import { macropad3x3EncoderPreset } from './macropad-3x3-encoder.js';
import { ortho40Preset } from './ortho-40.js';
import { pro75TrackballPreset } from './pro-75-trackball.js';
import { wireless65KnobOledPreset } from './wireless-65-knob-oled.js';

export const PRESET_IDS = [
  'macropad-3x3-encoder',
  'ortho-40',
  'ansi-60',
  'iso-60-fr',
  'wireless-65-knob-oled',
  'ergo-65-trackpad',
  'pro-75-trackball',
  'cyberdeck-65-rpi5',
] as const;

export type PresetId = (typeof PRESET_IDS)[number];

export const PRESETS: readonly KeyboardProject[] = [
  macropad3x3EncoderPreset,
  ortho40Preset,
  ansi60Preset,
  iso60FrPreset,
  wireless65KnobOledPreset,
  ergo65TrackpadPreset,
  pro75TrackballPreset,
  cyberdeck65Rpi5Preset,
];

export {
  ansi60Preset,
  cyberdeck65Rpi5Preset,
  ergo65TrackpadPreset,
  iso60FrPreset,
  macropad3x3EncoderPreset,
  ortho40Preset,
  pro75TrackballPreset,
  wireless65KnobOledPreset,
};

export function getPresetById(id: string): KeyboardProject | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

export interface CreateProjectFromPresetOverrides {
  id?: string;
  name?: string;
  slug?: string;
  description?: string;
}

function createProjectId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createProjectFromPreset(
  id: string,
  overrides: CreateProjectFromPresetOverrides = {},
): KeyboardProject {
  const preset = getPresetById(id);
  if (!preset) {
    throw new Error(`Unknown preset ID: "${id}".`);
  }

  const cloned = structuredClone(preset);
  const now = new Date().toISOString();
  const name = overrides.name?.trim() ? overrides.name.trim() : cloned.name;
  const slug = overrides.slug?.trim()
    ? overrides.slug.trim()
    : overrides.name?.trim()
      ? slugifyProjectName(name)
      : cloned.slug;

  return KeyboardProjectSchema.parse({
    ...cloned,
    id: overrides.id ?? createProjectId(),
    name,
    slug,
    description: overrides.description ?? cloned.description,
    createdAt: now,
    updatedAt: now,
  });
}
