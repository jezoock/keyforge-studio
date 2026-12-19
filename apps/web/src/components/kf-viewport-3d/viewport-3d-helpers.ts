import type { CaseBox3D, CasePartId, CasePartMesh } from '@keyforge/case-engine';
import {
  type CaseMaterial,
  computeLayoutGeometry,
  getSwitchPitchForSwitchType,
  type KeyboardProject,
  type PlateMaterial,
} from '@keyforge/core-model';
import * as THREE from 'three';

export type CameraPresetId = 'iso' | 'front' | 'side' | 'rear' | 'top' | 'bottom';
export type SectionCutAxis = 'off' | 'x' | 'y' | 'z';
export type PrintBedSizeMm = 220 | 256 | 300;

export interface ViewportMockupVisibility {
  keycaps: boolean;
  plateAndFoam: boolean;
  pcb: boolean;
  battery: boolean;
  sbc: boolean;
  pointers: boolean;
  edges: boolean;
  printBed: boolean;
}

export const DEFAULT_VIEWPORT_VISIBILITY: ViewportMockupVisibility = {
  keycaps: true,
  plateAndFoam: true,
  pcb: true,
  battery: true,
  sbc: true,
  pointers: true,
  edges: true,
  printBed: true,
};

export interface CaseMaterialPreset {
  colorHex: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  opacity: number;
  transparent: boolean;
}

/**
 * Normalizes a hex color string to `#rrggbb` with fallback if malformed.
 */
export function normalizeHexColor(hex: string | undefined, fallback = '#24292e'): string {
  if (!hex) {
    return fallback;
  }
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

/**
 * Returns physically-based material parameters tuned per enclosure manufacturing process.
 */
export function getCaseMaterialPreset(
  material: CaseMaterial,
  colorHex: string,
): CaseMaterialPreset {
  const safeColor = normalizeHexColor(colorHex);
  switch (material) {
    case 'pla':
      return {
        colorHex: safeColor,
        roughness: 0.62,
        metalness: 0.03,
        clearcoat: 0.05,
        clearcoatRoughness: 0.55,
        opacity: 1,
        transparent: false,
      };
    case 'petg':
      return {
        colorHex: safeColor,
        roughness: 0.38,
        metalness: 0.04,
        clearcoat: 0.28,
        clearcoatRoughness: 0.32,
        opacity: 1,
        transparent: false,
      };
    case 'abs':
      return {
        colorHex: safeColor,
        roughness: 0.48,
        metalness: 0.04,
        clearcoat: 0.12,
        clearcoatRoughness: 0.42,
        opacity: 1,
        transparent: false,
      };
    case 'asa':
      return {
        colorHex: safeColor,
        roughness: 0.54,
        metalness: 0.03,
        clearcoat: 0.08,
        clearcoatRoughness: 0.48,
        opacity: 1,
        transparent: false,
      };
    case 'resin':
      return {
        colorHex: safeColor,
        roughness: 0.22,
        metalness: 0.05,
        clearcoat: 0.65,
        clearcoatRoughness: 0.18,
        opacity: 1,
        transparent: false,
      };
    case 'cnc-aluminum':
      return {
        colorHex: safeColor,
        roughness: 0.28,
        metalness: 0.88,
        clearcoat: 0.18,
        clearcoatRoughness: 0.24,
        opacity: 1,
        transparent: false,
      };
    case 'acrylic-stacked':
      return {
        colorHex: safeColor,
        roughness: 0.18,
        metalness: 0.02,
        clearcoat: 0.5,
        clearcoatRoughness: 0.16,
        opacity: 0.62,
        transparent: true,
      };
    case 'wood':
      return {
        colorHex: safeColor,
        roughness: 0.72,
        metalness: 0.0,
        clearcoat: 0.08,
        clearcoatRoughness: 0.52,
        opacity: 1,
        transparent: false,
      };
  }
}

/**
 * Returns realistic PBR styling for switch plate mockups matching `project.plate.material`.
 */
export function getPlateMaterialPreset(material: PlateMaterial): CaseMaterialPreset {
  switch (material) {
    case 'fr4':
      return {
        colorHex: '#181a20',
        roughness: 0.46,
        metalness: 0.08,
        clearcoat: 0.1,
        clearcoatRoughness: 0.4,
        opacity: 1,
        transparent: false,
      };
    case 'aluminum':
      return {
        colorHex: '#cbd5e1',
        roughness: 0.28,
        metalness: 0.88,
        clearcoat: 0.1,
        clearcoatRoughness: 0.28,
        opacity: 1,
        transparent: false,
      };
    case 'brass':
      return {
        colorHex: '#d4af37',
        roughness: 0.24,
        metalness: 0.92,
        clearcoat: 0.18,
        clearcoatRoughness: 0.2,
        opacity: 1,
        transparent: false,
      };
    case 'polycarbonate':
      return {
        colorHex: '#e2e8f0',
        roughness: 0.26,
        metalness: 0.02,
        clearcoat: 0.4,
        clearcoatRoughness: 0.22,
        opacity: 0.56,
        transparent: true,
      };
    case 'pom':
      return {
        colorHex: '#1e293b',
        roughness: 0.4,
        metalness: 0.02,
        clearcoat: 0.2,
        clearcoatRoughness: 0.35,
        opacity: 1,
        transparent: false,
      };
    case 'acrylic':
      return {
        colorHex: '#bae6fd',
        roughness: 0.16,
        metalness: 0.02,
        clearcoat: 0.5,
        clearcoatRoughness: 0.14,
        opacity: 0.54,
        transparent: true,
      };
    case 'steel':
      return {
        colorHex: '#94a3b8',
        roughness: 0.22,
        metalness: 0.94,
        clearcoat: 0.15,
        clearcoatRoughness: 0.22,
        opacity: 1,
        transparent: false,
      };
  }
}

/**
 * Returns the Three.js solder mask hex tint matching `project.pcb.solderMaskColor`.
 */
export function getPcbMaskHex(solderMaskColor: KeyboardProject['pcb']['solderMaskColor']): string {
  switch (solderMaskColor) {
    case 'matte-black':
      return '#17191f';
    case 'black':
      return '#0b0e14';
    case 'green':
      return '#14532d';
    case 'blue':
      return '#1e3a8a';
    case 'red':
      return '#7f1d1d';
    case 'purple':
      return '#4c1d95';
    case 'white':
      return '#e2e8f0';
    case 'yellow':
      return '#854d0e';
  }
}

export type ExplodableLayerId =
  | CasePartId
  | 'battery'
  | 'sbc'
  | 'sbc-cooling'
  | 'pcb'
  | 'plate-foam'
  | 'plate'
  | 'switches'
  | 'trackpad'
  | 'display'
  | 'encoder'
  | 'keycaps'
  | 'trackball';

const EXPLODE_TARGET_OFFSETS_MM: Record<ExplodableLayerId, readonly [number, number, number]> = {
  'sbc-access-cover': [0, 0, -48],
  'wrist-rest': [0, -34, 0],
  'bottom-case': [0, 0, 0],
  'bottom-case-left': [-28, 0, 0],
  'bottom-case-right': [28, 0, 0],
  battery: [0, 0, 14],
  sbc: [0, 0, 18],
  'sbc-cooling': [0, 0, 28],
  'spacer-frame': [0, 0, 26],
  pcb: [0, 0, 32],
  'plate-foam': [0, 0, 48],
  plate: [0, 0, 62],
  switches: [0, 0, 74],
  trackpad: [0, 0, 74],
  display: [0, 0, 74],
  encoder: [0, 0, 74],
  keycaps: [0, 0, 92],
  trackball: [0, 0, 82],
  'trackball-cup': [0, 0, 76],
  'top-case': [0, 0, 114],
  'top-case-left': [-28, 0, 114],
  'top-case-right': [28, 0, 114],
  'trackball-ring': [0, 0, 126],
};

/**
 * Computes the CAD-space (`Z`-up, mm) exploded translation vector for any CAD part or mockup layer.
 */
export function computeExplodedOffsetMm(
  layerId: ExplodableLayerId,
  explodeFactor: number,
  fallbackOffset?: readonly [number, number, number],
): [number, number, number] {
  const clamped = Number.isFinite(explodeFactor) ? Math.min(1, Math.max(0, explodeFactor)) : 0;
  if (clamped === 0) {
    return [0, 0, 0];
  }
  const base = EXPLODE_TARGET_OFFSETS_MM[layerId] ?? fallbackOffset ?? [0, 0, 0];
  return [base[0] * clamped, base[1] * clamped, base[2] * clamped];
}

export interface SectionCutPlaneSpec {
  plane: THREE.Plane;
  axis: Exclude<SectionCutAxis, 'off'>;
  coordCadMm: number;
  guidePositionWorld: [number, number, number];
  guideRotationEuler: [number, number, number];
  guideSize: [number, number];
}

/**
 * Computes a Three.js world-space clipping plane and translucent guide rectangle
 * from a CAD-space (`Z`-up) section cut specification.
 *
 * Remember `cadGroup.rotation.x = -Math.PI / 2`:
 *   CAD X -> World +X
 *   CAD Y -> World -Z
 *   CAD Z -> World +Y
 */
export function computeSectionCutSpec(
  bounds: CaseBox3D,
  axis: SectionCutAxis,
  offsetPct: number,
  flip: boolean,
): SectionCutPlaneSpec | null {
  if (axis === 'off') {
    return null;
  }

  const clampedPct = Number.isFinite(offsetPct) ? Math.min(100, Math.max(-100, offsetPct)) : 0;
  const dir = flip ? 1 : -1;

  const spanX = Math.max(40, bounds.maxX - bounds.minX);
  const spanY = Math.max(40, bounds.maxY - bounds.minY);
  const spanZ = Math.max(20, bounds.maxZ - bounds.minZ);
  const midX = (bounds.minX + bounds.maxX) * 0.5;
  const midY = (bounds.minY + bounds.maxY) * 0.5;
  const midZ = (bounds.minZ + bounds.maxZ) * 0.5;

  if (axis === 'x') {
    const coordCadMm = midX + (clampedPct / 100) * spanX * 0.55;
    const plane = new THREE.Plane(new THREE.Vector3(dir, 0, 0), -dir * coordCadMm);
    return {
      plane,
      axis,
      coordCadMm,
      guidePositionWorld: [coordCadMm, midZ, -midY],
      guideRotationEuler: [0, Math.PI / 2, 0],
      guideSize: [spanY * 1.35, Math.max(spanZ * 2.2, 80)],
    };
  }

  if (axis === 'y') {
    const coordCadMm = midY + (clampedPct / 100) * spanY * 0.55;
    // worldZ = -cadY => dir * (cadY - coordCadMm) >= 0 <=> (-dir)*worldZ - dir*coordCadMm >= 0
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, -dir), -dir * coordCadMm);
    return {
      plane,
      axis,
      coordCadMm,
      guidePositionWorld: [midX, midZ, -coordCadMm],
      guideRotationEuler: [0, 0, 0],
      guideSize: [spanX * 1.35, Math.max(spanZ * 2.2, 80)],
    };
  }

  // axis === 'z' (CAD Z maps to World +Y)
  const coordCadMm = midZ + (clampedPct / 100) * spanZ * 0.55;
  const plane = new THREE.Plane(new THREE.Vector3(0, dir, 0), -dir * coordCadMm);
  return {
    plane,
    axis,
    coordCadMm,
    guidePositionWorld: [midX, coordCadMm, -midY],
    guideRotationEuler: [-Math.PI / 2, 0, 0],
    guideSize: [spanX * 1.35, spanY * 1.35],
  };
}

export interface Keycap3DPlacement {
  id: string;
  deckX: number;
  deckY: number;
  widthMm: number;
  depthMm: number;
  rotationZRad: number;
  colorHex: string;
  heightMm: number;
  isChoc: boolean;
  secondary?: {
    offsetX: number;
    offsetY: number;
    widthMm: number;
    depthMm: number;
  };
}

export interface DeckFrameInfo {
  deckCenterY: number;
  deckPlateTopZ: number;
  deckPlateBottomZ: number;
  plateWidthMm: number;
  plateDepthMm: number;
  plateThicknessMm: number;
  switchToPcbGapMm: number;
  typingAngleDeg: number;
  originOffsetX: number;
  originOffsetY: number;
}

/**
 * Generates deck-local (`Z`-up, centered at plate center) 3D placement specs for every
 * non-decal switch keycap using `computeLayoutGeometry(project.layout, pitch)`.
 */
export function computeKeycap3DPlacements(
  project: KeyboardProject,
  deckFrame: Pick<
    DeckFrameInfo,
    'plateWidthMm' | 'plateDepthMm' | 'originOffsetX' | 'originOffsetY'
  >,
): Keycap3DPlacement[] {
  const isChoc = project.hardware.switchType.startsWith('choc');
  const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
  const layoutGeom = computeLayoutGeometry(project.layout, pitch);
  const keyGeomMap = new Map(layoutGeom.keys.map((kg) => [kg.id, kg]));
  const gapMm = isChoc ? 0.9 : 1.05;
  const heightMm = isChoc ? 4.2 : 8.6;
  const placements: Keycap3DPlacement[] = [];

  for (const key of project.layout.keys) {
    if (key.decal || key.role !== 'switch') {
      continue;
    }
    const kg = keyGeomMap.get(key.id);
    if (!kg) {
      continue;
    }
    const plateX = kg.centerMm.x - deckFrame.originOffsetX;
    const plateY = kg.centerMm.y - deckFrame.originOffsetY;
    const deckX = plateX - deckFrame.plateWidthMm * 0.5;
    const deckY = deckFrame.plateDepthMm * 0.5 - plateY;
    const widthMm = Math.max(8, kg.primaryRectMm.width - gapMm);
    const depthMm = Math.max(8, kg.primaryRectMm.height - gapMm);

    // KLE rotates clockwise with Y-down; right-handed CAD Z-up uses negative Z angle.
    const rotationZRad = (-kg.rotationAngle * Math.PI) / 180;
    const colorHex = normalizeHexColor(key.color, '#cbd5e1');

    let secondary: Keycap3DPlacement['secondary'];
    if (kg.secondaryRectMm) {
      const primCx = kg.primaryRectMm.x + kg.primaryRectMm.width * 0.5;
      const primCy = kg.primaryRectMm.y + kg.primaryRectMm.height * 0.5;
      const secCx = kg.secondaryRectMm.x + kg.secondaryRectMm.width * 0.5;
      const secCy = kg.secondaryRectMm.y + kg.secondaryRectMm.height * 0.5;
      secondary = {
        offsetX: secCx - primCx,
        offsetY: -(secCy - primCy),
        widthMm: Math.max(6, kg.secondaryRectMm.width - gapMm),
        depthMm: Math.max(6, kg.secondaryRectMm.height - gapMm),
      };
    }

    placements.push({
      id: key.id,
      deckX,
      deckY,
      widthMm,
      depthMm,
      rotationZRad,
      colorHex,
      heightMm,
      isChoc,
      ...(secondary ? { secondary } : {}),
    });
  }

  return placements;
}

/**
 * Builds a tapered sculpted keycap `BufferGeometry` in deck-local Z-up coordinates
 * with its base resting at `z = 0` and top face rising to `z = heightMm`.
 */
export function buildTaperedKeycapGeometry(
  baseW: number,
  baseD: number,
  heightMm: number,
  isChoc: boolean,
): THREE.BufferGeometry {
  const taperX = isChoc ? 0.9 : 2.1;
  const taperY = isChoc ? 0.9 : 2.2;
  const topW = Math.max(baseW * 0.55, baseW - taperX * 2);
  const topD = Math.max(baseD * 0.55, baseD - taperY * 2);
  const topShiftY = isChoc ? 0 : 0.45;

  const hbw = baseW * 0.5;
  const hbd = baseD * 0.5;
  const htw = topW * 0.5;
  const htd = topD * 0.5;
  const z0 = 0;
  const z1 = heightMm;

  // 8 corners: bottom (0..3), top (4..7) in counter-clockwise Z-up order
  const b0: [number, number, number] = [-hbw, -hbd, z0];
  const b1: [number, number, number] = [hbw, -hbd, z0];
  const b2: [number, number, number] = [hbw, hbd, z0];
  const b3: [number, number, number] = [-hbw, hbd, z0];

  const t0: [number, number, number] = [-htw, -htd + topShiftY, z1];
  const t1: [number, number, number] = [htw, -htd + topShiftY, z1];
  const t2: [number, number, number] = [htw, htd + topShiftY, z1];
  const t3: [number, number, number] = [-htw, htd + topShiftY, z1];

  const positions: number[] = [];
  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ): void => {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  };

  // Top face (+Z)
  pushQuad(t0, t1, t2, t3);
  // Bottom face (-Z)
  pushQuad(b3, b2, b1, b0);
  // Front skirt (-Y)
  pushQuad(b0, b1, t1, t0);
  // Right skirt (+X)
  pushQuad(b1, b2, t2, t1);
  // Rear skirt (+Y)
  pushQuad(b2, b3, t3, t2);
  // Left skirt (-X)
  pushQuad(b3, b0, t0, t3);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a Three.js `BufferGeometry` from a `@keyforge/case-engine` `CasePartMesh`.
 */
export function buildCasePartBufferGeometry(mesh: CasePartMesh): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(mesh.vertices.slice(), 3));
  if (mesh.normals.length === mesh.vertices.length && mesh.normals.length > 0) {
    geom.setAttribute('normal', new THREE.BufferAttribute(mesh.normals.slice(), 3));
  }
  geom.setIndex(new THREE.BufferAttribute(mesh.triangles.slice(), 1));
  if (mesh.normals.length !== mesh.vertices.length || mesh.normals.length === 0) {
    geom.computeVertexNormals();
  }
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

export interface CameraPresetTarget {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * Computes Three.js world-space camera eye & look-at target for standard CAD views.
 */
export function computeCameraPreset(
  preset: CameraPresetId,
  centerWorld: [number, number, number],
  radiusMm: number,
  fovDeg = 38,
): CameraPresetTarget {
  const safeRadius = Math.max(40, radiusMm);
  const halfFovRad = ((fovDeg * Math.PI) / 180) * 0.5;
  const dist = (safeRadius / Math.sin(halfFovRad)) * 1.18;
  const [cx, cy, cz] = centerWorld;

  switch (preset) {
    case 'iso':
      return {
        position: [cx + dist * 0.58, cy + dist * 0.55, cz + dist * 0.62],
        target: [cx, cy, cz],
      };
    case 'front':
      return {
        position: [cx, cy + dist * 0.14, cz + dist * 0.98],
        target: [cx, cy, cz],
      };
    case 'rear':
      return {
        position: [cx, cy + dist * 0.22, cz - dist * 0.96],
        target: [cx, cy, cz],
      };
    case 'side':
      return {
        position: [cx + dist * 0.98, cy + dist * 0.14, cz + dist * 0.06],
        target: [cx, cy, cz],
      };
    case 'top':
      return {
        position: [cx, cy + dist * 1.02, cz + dist * 0.015],
        target: [cx, cy, cz],
      };
    case 'bottom':
      return {
        position: [cx, cy - dist * 1.02, cz + dist * 0.02],
        target: [cx, cy, cz],
      };
  }
}

/**
 * Recursively disposes geometries, materials, and texture maps attached to an Object3D tree.
 */
export function disposeObject3D(root: THREE.Object3D): void {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();

  root.traverse((obj) => {
    const withGeom = obj as { geometry?: THREE.BufferGeometry };
    if (withGeom.geometry && !disposedGeoms.has(withGeom.geometry)) {
      disposedGeoms.add(withGeom.geometry);
      withGeom.geometry.dispose();
    }

    const withMat = obj as { material?: THREE.Material | THREE.Material[] };
    if (!withMat.material) {
      return;
    }
    const mats = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
    for (const mat of mats) {
      if (disposedMats.has(mat)) {
        continue;
      }
      disposedMats.add(mat);
      const texMat = mat as unknown as Record<string, unknown>;
      for (const value of Object.values(texMat)) {
        if (value instanceof THREE.Texture) {
          value.dispose();
        }
      }
      mat.dispose();
    }
  });
}

/**
 * Derives deck alignment parameters from case internal mockups and plate bounds.
 */
export function resolveDeckFrameFromMockups(
  project: KeyboardProject,
  internalMockups: ReadonlyArray<{
    kind: string;
    centerMm: [number, number, number];
    sizeMm: [number, number, number];
    tiltAngleDeg: number;
  }>,
): DeckFrameInfo {
  const plateMockup = internalMockups.find((m) => m.kind === 'plate');
  const pcbMockup = internalMockups.find((m) => m.kind === 'pcb');
  const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
  const layoutGeom = computeLayoutGeometry(project.layout, pitch);
  const margin = Math.max(0, project.plate.edgeMarginMm);

  const isChoc = project.hardware.switchType.startsWith('choc');
  const switchToPcbGapMm = isChoc ? 2.2 : 5.0;

  const fallbackPlateW = layoutGeom.boundingBoxMm.widthMm + margin * 2;
  const fallbackPlateD = layoutGeom.boundingBoxMm.heightMm + margin * 2;
  const plateWidthMm = plateMockup?.sizeMm[0] ?? fallbackPlateW;
  const plateDepthMm = plateMockup?.sizeMm[1] ?? fallbackPlateD;
  const plateThicknessMm = plateMockup?.sizeMm[2] ?? project.plate.thicknessMm;
  const deckCenterY = plateMockup?.centerMm[1] ?? pcbMockup?.centerMm[1] ?? 0;
  const deckPlateCenterZ = plateMockup?.centerMm[2] ?? 18;
  const deckPlateTopZ = deckPlateCenterZ + plateThicknessMm * 0.5;
  const deckPlateBottomZ = deckPlateCenterZ - plateThicknessMm * 0.5;
  const typingAngleDeg = plateMockup?.tiltAngleDeg ?? project.case.typingAngleDeg;

  // Match `generatePlateStack` centering: plate origin is offset symmetrically from layout bbox.
  const layoutCenterX = (layoutGeom.boundingBoxMm.minX + layoutGeom.boundingBoxMm.maxX) * 0.5;
  const layoutCenterY = (layoutGeom.boundingBoxMm.minY + layoutGeom.boundingBoxMm.maxY) * 0.5;

  return {
    deckCenterY,
    deckPlateTopZ,
    deckPlateBottomZ,
    plateWidthMm,
    plateDepthMm,
    plateThicknessMm,
    switchToPcbGapMm,
    typingAngleDeg,
    originOffsetX: layoutCenterX - plateWidthMm * 0.5,
    originOffsetY: layoutCenterY - plateDepthMm * 0.5,
  };
}
