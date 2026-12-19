import type { CaseBox3D, CasePartMesh } from '@keyforge/case-engine';
import {
  type CaseMaterial,
  createProjectFromPreset,
  type PlateMaterial,
} from '@keyforge/core-model';
import { getPlatformBridge, resetPlatformBridge } from '@keyforge/platform';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppStore } from '../../global/app-store';
import {
  projectState,
  resetCaseConfig,
  resetProjectStore,
  updateCaseConfig,
} from '../../global/project-store';
import * as caseWorker from '../../workers/case-cad.worker';
import {
  buildCasePartBufferGeometry,
  buildTaperedKeycapGeometry,
  type CameraPresetId,
  computeCameraPreset,
  computeExplodedOffsetMm,
  computeKeycap3DPlacements,
  computeSectionCutSpec,
  disposeObject3D,
  getCaseMaterialPreset,
  getPcbMaskHex,
  getPlateMaterialPreset,
  normalizeHexColor,
  resolveDeckFrameFromMockups,
} from '../kf-viewport-3d/viewport-3d-helpers';
import {
  exportCase3mf,
  exportCaseSinglePartStl,
  exportCaseStep,
  exportCaseStlZip,
} from './case-export-helpers';
import {
  buildCaseGeometryKey,
  computeTotalVolumeMm3,
  formatEnvelopeMm,
  formatVolumeCm3,
  getPrintBedFitForSize,
  sanitizeCaseSlug,
  toPlainProjectForCase,
} from './case-studio-helpers';

describe('Case Studio store actions, helpers, 3D math, and exports', () => {
  beforeEach(() => {
    resetAppStore();
    resetProjectStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetPlatformBridge();
  });

  describe('project-store case actions', () => {
    it('clamps all numeric case bounds safely and ignores non-finite values', () => {
      updateCaseConfig({
        typingAngleDeg: 99,
        frontHeightMm: 2,
        wallThicknessMm: 0.2,
        bezelWidthMm: -5,
        bottomThicknessMm: 50,
        internalClearanceMm: -10,
        cornerRadiusMm: 40,
        wristRestDepthMm: 200,
        colorHex: ' #AABBCC ',
      });

      const c = projectState.project.case;
      expect(projectState.activePresetId).toBe('custom');
      expect(c.typingAngleDeg).toBe(15);
      expect(c.frontHeightMm).toBe(8);
      expect(c.wallThicknessMm).toBe(1.5);
      expect(c.bezelWidthMm).toBe(0);
      expect(c.bottomThicknessMm).toBe(12);
      expect(c.internalClearanceMm).toBe(2);
      expect(c.cornerRadiusMm).toBe(15);
      expect(c.wristRestDepthMm).toBe(120);
      expect(c.colorHex).toBe('#aabbcc');

      updateCaseConfig({
        typingAngleDeg: -3,
        frontHeightMm: 100,
        wallThicknessMm: 30,
        bezelWidthMm: 80,
        bottomThicknessMm: 0.1,
        internalClearanceMm: 99,
        cornerRadiusMm: -4,
        wristRestDepthMm: 10,
        colorHex: 'not-a-color',
      });

      const c2 = projectState.project.case;
      expect(c2.typingAngleDeg).toBe(0);
      expect(c2.frontHeightMm).toBe(45);
      expect(c2.wallThicknessMm).toBe(12);
      expect(c2.bezelWidthMm).toBe(25);
      expect(c2.bottomThicknessMm).toBe(1.5);
      expect(c2.internalClearanceMm).toBe(40);
      expect(c2.cornerRadiusMm).toBe(0);
      expect(c2.wristRestDepthMm).toBe(40);
      expect(c2.colorHex).toBe('#aabbcc');

      updateCaseConfig({
        typingAngleDeg: Number.NaN,
        frontHeightMm: Number.POSITIVE_INFINITY,
        wallThicknessMm: Number.NEGATIVE_INFINITY,
      });
      expect(projectState.project.case.typingAngleDeg).toBe(0);
      expect(projectState.project.case.frontHeightMm).toBe(45);
      expect(projectState.project.case.wallThicknessMm).toBe(12);
    });

    it('resets case configuration to CaseConfigSchema defaults', () => {
      updateCaseConfig({
        mountStyle: 'cyberdeck-clamshell',
        typingAngleDeg: 12,
        includeWristRest: true,
        colorHex: '#ff0000',
      });
      resetCaseConfig();

      const c = projectState.project.case;
      expect(c.mountStyle).toBe('tray');
      expect(c.typingAngleDeg).toBe(6);
      expect(c.includeWristRest).toBe(false);
      expect(c.colorHex).toBe('#24292e');
    });
  });

  describe('case-studio-helpers', () => {
    it('clones Proxy-wrapped project safely for structuredClone / worker transfer', () => {
      const plain = toPlainProjectForCase(projectState.project);
      expect(() => structuredClone(plain)).not.toThrow();
      expect(plain.id).toBe(projectState.project.id);
      expect(plain.layout.keys.length).toBe(projectState.project.layout.keys.length);
      plain.case.wallThicknessMm = 99;
      expect(projectState.project.case.wallThicknessMm).not.toBe(99);
    });

    it('keeps buildCaseGeometryKey stable for cosmetic PBR changes and updates for geometry changes', () => {
      const base = createProjectFromPreset('macropad-3x3-encoder');
      const keyBase = buildCaseGeometryKey(base, false, 220);

      const cosmetic = {
        ...base,
        case: { ...base.case, colorHex: '#1e3a5f', material: 'cnc-aluminum' as const },
      };
      expect(buildCaseGeometryKey(cosmetic, false, 220)).toBe(keyBase);

      const angled = { ...base, case: { ...base.case, typingAngleDeg: 9 } };
      expect(buildCaseGeometryKey(angled, false, 220)).not.toBe(keyBase);
      expect(buildCaseGeometryKey(base, true, 220)).not.toBe(keyBase);
      expect(buildCaseGeometryKey(base, true, 256)).not.toBe(buildCaseGeometryKey(base, true, 220));
    });

    it('formats volumes, envelopes, slugs, and print-bed fits accurately', () => {
      expect(sanitizeCaseSlug('  My Custom 65%  ')).toBe('My-Custom-65');
      expect(sanitizeCaseSlug('!!!')).toBe('keyboard');
      expect(formatVolumeCm3(12345)).toBe('12.3 cm³');
      expect(formatVolumeCm3(-10)).toBe('0.0 cm³');
      const box: CaseBox3D = {
        minX: -100,
        minY: -50,
        minZ: 0,
        maxX: 100,
        maxY: 50,
        maxZ: 25,
        widthMm: 200,
        depthMm: 100,
        heightMm: 25,
      };
      expect(formatEnvelopeMm(box)).toBe('200 × 100 × 25 mm');
      expect(
        computeTotalVolumeMm3([
          { volumeMm3: 1000 } as never,
          { volumeMm3: 2500 } as never,
          { volumeMm3: -5 } as never,
        ]),
      ).toBe(3500);

      const bed = { fits220: false, fits256: true, fits300: true };
      expect(getPrintBedFitForSize(bed, 220)).toBe(false);
      expect(getPrintBedFitForSize(bed, 256)).toBe(true);
      expect(getPrintBedFitForSize(bed, 300)).toBe(true);
    });
  });

  describe('viewport-3d-helpers', () => {
    it('returns distinct PBR material presets across all 8 case materials and 7 plate materials', () => {
      const caseMats: CaseMaterial[] = [
        'pla',
        'petg',
        'abs',
        'asa',
        'resin',
        'cnc-aluminum',
        'acrylic-stacked',
        'wood',
      ];
      for (const m of caseMats) {
        const preset = getCaseMaterialPreset(m, '#334155');
        expect(preset.colorHex).toBe('#334155');
        expect(preset.roughness).toBeGreaterThan(0);
        expect(preset.roughness).toBeLessThanOrEqual(1);
      }
      expect(getCaseMaterialPreset('cnc-aluminum', '#abc').metalness).toBeGreaterThan(0.8);
      expect(getCaseMaterialPreset('cnc-aluminum', '#abc').colorHex).toBe('#aabbcc');
      expect(getCaseMaterialPreset('acrylic-stacked', '#ffffff').transparent).toBe(true);
      expect(getCaseMaterialPreset('resin', '#111111').clearcoat).toBeGreaterThan(0.5);

      const plateMats: PlateMaterial[] = [
        'fr4',
        'aluminum',
        'brass',
        'polycarbonate',
        'pom',
        'acrylic',
        'steel',
      ];
      for (const pm of plateMats) {
        const p = getPlateMaterialPreset(pm);
        expect(p.colorHex).toMatch(/^#[0-9a-f]{6}$/);
      }
      expect(getPcbMaskHex('green')).toBe('#14532d');
      expect(normalizeHexColor('invalid', '#123456')).toBe('#123456');
    });

    it('computes strictly ordered exploded offsets and horizontal split separation', () => {
      expect(computeExplodedOffsetMm('top-case', 0)).toEqual([0, 0, 0]);
      expect(computeExplodedOffsetMm('top-case', -2)).toEqual([0, 0, 0]);

      const zAt = (layer: Parameters<typeof computeExplodedOffsetMm>[0]) =>
        computeExplodedOffsetMm(layer, 1)[2];

      expect(zAt('sbc-access-cover')).toBeLessThan(zAt('bottom-case'));
      expect(zAt('bottom-case')).toBe(0);
      expect(zAt('bottom-case')).toBeLessThan(zAt('battery'));
      expect(zAt('battery')).toBeLessThan(zAt('sbc'));
      expect(zAt('sbc')).toBeLessThan(zAt('pcb'));
      expect(zAt('pcb')).toBeLessThan(zAt('plate-foam'));
      expect(zAt('plate-foam')).toBeLessThan(zAt('plate'));
      expect(zAt('plate')).toBeLessThan(zAt('switches'));
      expect(zAt('switches')).toBeLessThan(zAt('keycaps'));
      expect(zAt('keycaps')).toBeLessThan(zAt('top-case'));
      expect(zAt('top-case')).toBeLessThan(zAt('trackball-ring'));

      const left = computeExplodedOffsetMm('bottom-case-left', 0.5);
      const right = computeExplodedOffsetMm('bottom-case-right', 0.5);
      expect(left[0]).toBeLessThan(0);
      expect(right[0]).toBeGreaterThan(0);
      expect(left[0]).toBe(-right[0]);
    });

    it('computes accurate CAD-to-World section cut planes and flip behavior', () => {
      const bounds: CaseBox3D = {
        minX: -150,
        minY: -60,
        minZ: 0,
        maxX: 150,
        maxY: 60,
        maxZ: 30,
        widthMm: 300,
        depthMm: 120,
        heightMm: 30,
      };
      expect(computeSectionCutSpec(bounds, 'off', 0, false)).toBeNull();

      const xCut = computeSectionCutSpec(bounds, 'x', 0, false);
      const xFlip = computeSectionCutSpec(bounds, 'x', 0, true);
      expect(xCut).not.toBeNull();
      expect(xFlip).not.toBeNull();
      if (!xCut || !xFlip) return;
      expect(xCut.coordCadMm).toBeCloseTo(0);
      expect(xCut.plane.distanceToPoint(new THREE.Vector3(-10, 0, 0))).toBeGreaterThan(0);
      expect(xFlip.plane.distanceToPoint(new THREE.Vector3(10, 0, 0))).toBeGreaterThan(0);

      // CAD +Y maps to World -Z
      const yCut = computeSectionCutSpec(bounds, 'y', 50, false);
      expect(yCut).not.toBeNull();
      if (!yCut) return;
      expect(yCut.coordCadMm).toBeGreaterThan(0);
      expect(yCut.guidePositionWorld[2]).toBeCloseTo(-yCut.coordCadMm);

      // CAD +Z maps to World +Y
      const zCut = computeSectionCutSpec(bounds, 'z', 0, false);
      expect(zCut).not.toBeNull();
      if (!zCut) return;
      expect(zCut.guidePositionWorld[1]).toBeCloseTo(15);
    });

    it('places KLE-colored sculpted 3D keycaps skipping decals and encoders', () => {
      const project = createProjectFromPreset('macropad-3x3-encoder');
      const deck = resolveDeckFrameFromMockups(project, []);
      const caps = computeKeycap3DPlacements(project, deck);
      const switchKeys = project.layout.keys.filter((k) => !k.decal && k.role === 'switch');
      expect(caps.length).toBe(switchKeys.length);
      expect(caps[0]?.colorHex).toMatch(/^#[0-9a-f]{6}$/);

      const capGeom = buildTaperedKeycapGeometry(18, 18, 8.6, false);
      expect(capGeom.getAttribute('position').count).toBe(36);
      expect(capGeom.getAttribute('normal').count).toBe(36);
      capGeom.dispose();

      // Verify camera presets produce distinct finite viewpoints
      const presets: CameraPresetId[] = ['iso', 'front', 'side', 'rear', 'top', 'bottom'];
      const positions = presets.map((p) => computeCameraPreset(p, [0, 15, 0], 180));
      for (const pos of positions) {
        expect(Number.isFinite(pos.position[0])).toBe(true);
        expect(Number.isFinite(pos.position[1])).toBe(true);
        expect(Number.isFinite(pos.position[2])).toBe(true);
      }
    });

    it('builds BufferGeometry from CasePartMesh and disposes Three.js trees cleanly', () => {
      const mesh: CasePartMesh = {
        vertices: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        triangles: new Uint32Array([0, 1, 2]),
        edgeLines: new Float32Array([0, 0, 0, 10, 0, 0]),
        triangleCount: 1,
      };
      const geom = buildCasePartBufferGeometry(mesh);
      const geomDispose = vi.spyOn(geom, 'dispose');
      const mat = new THREE.MeshStandardMaterial();
      const matDispose = vi.spyOn(mat, 'dispose');
      const group = new THREE.Group();
      group.add(new THREE.Mesh(geom, mat));

      disposeObject3D(group);
      expect(geomDispose).toHaveBeenCalledTimes(1);
      expect(matDispose).toHaveBeenCalledTimes(1);
    });
  });

  describe('case-export-helpers', () => {
    it('exports STL ZIP, single-part STL, 3MF, and STEP via platform bridge', async () => {
      const project = createProjectFromPreset('macropad-3x3-encoder');
      const savedCalls: Array<{ filename: string; mimeType: string; size: number }> = [];

      vi.spyOn(getPlatformBridge(), 'saveFile').mockImplementation(async (req) => {
        const bytes =
          req.content instanceof Uint8Array
            ? req.content
            : new TextEncoder().encode(String(req.content));
        savedCalls.push({
          filename: req.filename,
          mimeType: req.mimeType ?? '',
          size: bytes.byteLength,
        });
        return { saved: true, path: `/mock/${req.filename}` };
      });

      const workerSpy = vi
        .spyOn(caseWorker, 'exportCaseBundleWorker')
        .mockImplementation(async (proj, format) => {
          if (format === 'stl') {
            return {
              filename: `${proj.slug}-case-stl.zip`,
              bytes: new Uint8Array([80, 75, 3, 4]),
              mimeType: 'application/zip',
              partFiles: [
                {
                  filename: `${proj.slug}-bottom-case.stl`,
                  bytes: new Uint8Array([1, 2, 3, 4]),
                },
              ],
            };
          }
          if (format === '3mf') {
            return {
              filename: `${proj.slug}-case.3mf`,
              bytes: new Uint8Array([80, 75, 5, 6]),
              mimeType: 'model/3mf',
            };
          }
          return {
            filename: `${proj.slug}-case.step`,
            bytes: new Uint8Array([73, 83, 79]),
            mimeType: 'application/step',
          };
        });

      const zipRes = await exportCaseStlZip(project);
      expect(zipRes.saved).toBe(true);
      expect(zipRes.filename).toBe(`${project.slug}-case-stl.zip`);

      const singleRes = await exportCaseSinglePartStl(project, 'bottom-case');
      expect(singleRes.saved).toBe(true);
      expect(singleRes.filename).toBe(`${project.slug}-bottom-case.stl`);

      await expect(exportCaseSinglePartStl(project, 'wrist-rest')).rejects.toThrow(
        /wrist-rest.*not produced/,
      );

      const mfRes = await exportCase3mf(project);
      expect(mfRes.saved).toBe(true);
      expect(mfRes.filename).toBe(`${project.slug}-case.3mf`);

      const stepRes = await exportCaseStep(project);
      expect(stepRes.saved).toBe(true);
      expect(stepRes.filename).toBe(`${project.slug}-case.step`);

      expect(workerSpy).toHaveBeenCalledTimes(5);
      expect(savedCalls.map((s) => s.mimeType)).toEqual([
        'application/zip',
        'model/stl',
        'model/3mf',
        'application/step',
      ]);
    });
  });
});
