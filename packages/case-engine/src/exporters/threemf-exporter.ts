import { strToU8, zipSync } from 'fflate';
import type { CasePartArtifact } from '../types.js';
import { weldCaseMeshForExport } from './stl-exporter.js';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeColorHexRgba(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}FF`;
  }
  if (/^[0-9a-fA-F]{8}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  return '#475569FF';
}

function fmt(num: number): string {
  const safe = Math.abs(num) < 1e-6 ? 0 : num;
  return safe.toFixed(4);
}

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

/**
 * Exports all case parts as a single multi-body 3MF archive (millimeter units)
 * compatible with PrusaSlicer, OrcaSlicer, Bambu Studio, and Cura.
 */
export function exportCaseAssemblyTo3mf(
  parts: ReadonlyArray<Pick<CasePartArtifact, 'id' | 'name' | 'colorHex' | 'mesh'>>,
  title = 'KeyForge Studio Case Assembly',
): Uint8Array {
  const baseMaterialsXml = parts
    .map(
      (part) =>
        `        <base name="${escapeXml(part.name)}" displaycolor="${normalizeColorHexRgba(part.colorHex)}"/>`,
    )
    .join('\n');

  const objectsXml: string[] = [];
  const buildItemsXml: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const objectId = i + 2;
    const { vertices, triangles } = weldCaseMeshForExport(part.mesh);

    const vertsXml = vertices
      .map((v) => `          <vertex x="${fmt(v.x)}" y="${fmt(v.y)}" z="${fmt(v.z)}"/>`)
      .join('\n');
    const trisXml = triangles
      .map((t) => `          <triangle v1="${t.a}" v2="${t.b}" v3="${t.c}"/>`)
      .join('\n');

    objectsXml.push(`    <object id="${objectId}" name="${escapeXml(part.name)}" type="model" pid="1" pindex="${i}">
      <mesh>
        <vertices>
${vertsXml}
        </vertices>
        <triangles>
${trisXml}
        </triangles>
      </mesh>
    </object>`);

    buildItemsXml.push(`    <item objectid="${objectId}"/>`);
  }

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">${escapeXml(title)}</metadata>
  <metadata name="Application">KeyForge Studio</metadata>
  <resources>
    <basematerials id="1">
${baseMaterialsXml}
    </basematerials>
${objectsXml.join('\n')}
  </resources>
  <build>
${buildItemsXml.join('\n')}
  </build>
</model>`;

  return zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES_XML),
    '_rels/.rels': strToU8(RELS_XML),
    '3D/3dmodel.model': strToU8(modelXml),
  });
}
