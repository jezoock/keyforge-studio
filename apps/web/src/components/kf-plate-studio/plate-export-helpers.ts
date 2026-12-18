import type { KeyboardProject } from '@keyforge/core-model';
import {
  exportPlateLayerToDxf,
  exportPlateLayerToStl,
  exportPlateLayerToSvg,
  type PlateLayer,
  type PlateLayerId,
  type PlateStackResult,
  validateWatertightStl,
} from '@keyforge/plate-engine';
import { getPlatformBridge, type SaveFileResult } from '@keyforge/platform';
import { strToU8, zipSync } from 'fflate';

export type PlateExportFormat = 'svg-laser' | 'svg-preview' | 'dxf' | 'stl';

export interface PlateZipExportOptions {
  onlyRecommended?: boolean;
}

export function sanitizeSlug(projectSlug: string): string {
  const cleaned = projectSlug
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'keyboard';
}

export function buildPlateFilename(
  projectSlug: string,
  layerId: PlateLayerId,
  format: PlateExportFormat,
): string {
  const slug = sanitizeSlug(projectSlug);
  switch (format) {
    case 'svg-laser':
      return `${slug}-${layerId}-laser.svg`;
    case 'svg-preview':
      return `${slug}-${layerId}-preview.svg`;
    case 'dxf':
      return `${slug}-${layerId}.dxf`;
    case 'stl':
      return `${slug}-${layerId}.stl`;
  }
}

export interface PlateLayerExportResult extends SaveFileResult {
  watertight?: boolean;
}

export async function exportPlateLayerFile(
  projectSlug: string,
  layer: PlateLayer,
  format: PlateExportFormat,
): Promise<PlateLayerExportResult> {
  const filename = buildPlateFilename(projectSlug, layer.id, format);
  let content: string | Uint8Array;
  let mimeType: string;
  let watertight: boolean | undefined;

  switch (format) {
    case 'svg-laser':
      content = exportPlateLayerToSvg(layer, {
        mode: 'laser',
        includeDimensions: false,
        includeMetadata: true,
      });
      mimeType = 'image/svg+xml';
      break;
    case 'svg-preview':
      content = exportPlateLayerToSvg(layer, {
        mode: 'preview',
        includeDimensions: true,
        includeMetadata: true,
      });
      mimeType = 'image/svg+xml';
      break;
    case 'dxf':
      content = exportPlateLayerToDxf(layer);
      mimeType = 'application/dxf';
      break;
    case 'stl': {
      const stlBytes = exportPlateLayerToStl(layer);
      watertight = validateWatertightStl(stlBytes).isWatertight;
      content = stlBytes;
      mimeType = 'model/stl';
      break;
    }
  }

  const saved = await getPlatformBridge().saveFile({
    filename,
    content,
    mimeType,
  });
  return watertight !== undefined ? { ...saved, watertight } : saved;
}

export function buildPlateReadmeText(
  project: KeyboardProject,
  stack: PlateStackResult,
  selectedLayers: readonly PlateLayer[],
  onlyRecommended: boolean,
): string {
  const slug = sanitizeSlug(project.slug);
  const selectedTotalThicknessMm = selectedLayers.reduce(
    (sum, layer) => sum + layer.thicknessMm * layer.quantity,
    0,
  );
  const kerfStr =
    project.plate.kerfCompensationMm >= 0
      ? `+${project.plate.kerfCompensationMm.toFixed(2)}`
      : project.plate.kerfCompensationMm.toFixed(2);

  const lines: string[] = [
    '====================================================================',
    'KeyForge Studio — Manufacturing Plate Pack Summary',
    '====================================================================',
    '',
    `Project:          ${project.name} (${slug})`,
    `Export Scope:     ${onlyRecommended ? 'Recommended layers only' : 'All 6 layers'}`,
    `Overall Envelope: ${stack.summary.widthMm.toFixed(2)} × ${stack.summary.heightMm.toFixed(2)} mm`,
    `Cutouts Summary:  ${stack.summary.switchCutouts} switches, ${stack.summary.stabilizerCutouts} stabilizers, ${stack.summary.peripheralCutouts} peripherals, ${stack.summary.mountingHoles} mounting holes`,
    '',
    '--- Plate Configuration ---',
    `Material:         ${project.plate.material}`,
    `Mount Style:      ${project.plate.mountStyle}${project.plate.mountStyle === 'gasket' ? ` (${project.plate.gasketTabCount} tabs)` : ''}`,
    `Cutout Standard:  ${project.plate.cutoutStandard}`,
    `Kerf Comp:        ${kerfStr} mm`,
    `Edge Margin:      ${project.plate.edgeMarginMm.toFixed(2)} mm`,
    `Corner Radius:    ${project.plate.cornerRadiusMm.toFixed(2)} mm`,
    `Mounting Hole Ø:  ${project.plate.mountingHoleDiameterMm.toFixed(2)} mm`,
    `Relief Cuts:      ${project.plate.acousticReliefCuts ? 'Enabled' : 'Disabled'}`,
    '',
    `--- Included Layers (${selectedLayers.length}) ---`,
  ];

  for (const layer of selectedLayers) {
    const tag = layer.recommended ? 'Recommended' : 'Optional';
    lines.push(
      `- ${layer.name} [${layer.id}] (${tag})`,
      `  Dimensions: ${layer.widthMm.toFixed(2)} × ${layer.heightMm.toFixed(2)} × ${layer.thicknessMm.toFixed(2)} mm | Qty: ×${layer.quantity} | Cutouts: ${layer.cutouts.length}`,
      `  Material:   ${layer.materialHint}`,
      `  Files:      svg/${buildPlateFilename(slug, layer.id, 'svg-laser')}, dxf/${buildPlateFilename(slug, layer.id, 'dxf')}, stl/${buildPlateFilename(slug, layer.id, 'stl')}`,
    );
  }

  lines.push(
    '',
    `Included Stack Height:    ${selectedTotalThicknessMm.toFixed(2)} mm`,
    `Recommended Stack Height: ${stack.summary.totalThicknessMm.toFixed(2)} mm`,
    '',
    `--- Warnings & Engineering Notes (${stack.warnings.length}) ---`,
  );

  if (stack.warnings.length === 0) {
    lines.push('None — all cutouts cleared margins without collisions.');
  } else {
    for (const warn of stack.warnings) {
      const layerNote = warn.layerId ? ` [${warn.layerId}]` : '';
      lines.push(`[${warn.severity.toUpperCase()}]${layerNote} (${warn.code}) ${warn.message}`);
    }
  }

  lines.push('');
  return `${lines.join('\n')}`;
}

export function buildPlateStackZipBytes(
  project: KeyboardProject,
  stack: PlateStackResult,
  options: PlateZipExportOptions = {},
): Uint8Array {
  const onlyRecommended = options.onlyRecommended ?? true;
  const slug = sanitizeSlug(project.slug);
  const selectedLayers = onlyRecommended
    ? stack.layers.filter((layer) => layer.recommended)
    : stack.layers;

  const entries: Record<string, Uint8Array> = {};

  for (const layer of selectedLayers) {
    const svgText = exportPlateLayerToSvg(layer, {
      mode: 'laser',
      includeDimensions: false,
      includeMetadata: true,
    });
    const dxfText = exportPlateLayerToDxf(layer);
    const stlBytes = exportPlateLayerToStl(layer);

    entries[`svg/${buildPlateFilename(slug, layer.id, 'svg-laser')}`] = strToU8(svgText);
    entries[`dxf/${buildPlateFilename(slug, layer.id, 'dxf')}`] = strToU8(dxfText);
    entries[`stl/${buildPlateFilename(slug, layer.id, 'stl')}`] = stlBytes;
  }

  entries['README.txt'] = strToU8(
    buildPlateReadmeText(project, stack, selectedLayers, onlyRecommended),
  );

  return zipSync(entries, { level: 6 });
}

export async function exportPlateStackZip(
  project: KeyboardProject,
  stack: PlateStackResult,
  options: PlateZipExportOptions = {},
): Promise<SaveFileResult> {
  const slug = sanitizeSlug(project.slug);
  const bytes = buildPlateStackZipBytes(project, stack, options);
  return getPlatformBridge().saveFile({
    filename: `${slug}-plates-pack.zip`,
    content: bytes,
    mimeType: 'application/zip',
  });
}
