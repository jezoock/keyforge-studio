// @vitest-environment node
import { createProjectFromPreset, type KeyboardProject } from '@keyforge/core-model';
import { validateWatertightStl } from '@keyforge/plate-engine';
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildCaseAssembly,
  buildCasePlan,
  CadDisposer,
  type CaseModelResult,
  type DisposableCadObject,
  generateCaseModel,
  initCaseKernel,
  isCaseKernelReady,
  withCadScope,
} from '../index.js';

function clonePreset(id: string, mutate?: (project: KeyboardProject) => void): KeyboardProject {
  const project = createProjectFromPreset(id);
  mutate?.(project);
  return project;
}

function assertAllPartsWatertight(result: CaseModelResult, label: string): void {
  expect(result.parts.length, `${label}: should generate at least one part`).toBeGreaterThan(0);
  for (const part of result.parts) {
    expect(part.mesh.triangleCount, `${label}/${part.id}: triangleCount`).toBeGreaterThan(0);
    expect(part.volumeMm3, `${label}/${part.id}: positive volume`).toBeGreaterThan(0);
    expect(part.mesh.vertices.length, `${label}/${part.id}: vertices`).toBeGreaterThan(0);
    expect(part.mesh.normals.length, `${label}/${part.id}: normals`).toBe(
      part.mesh.vertices.length,
    );
    expect(part.mesh.edgeLines.length, `${label}/${part.id}: edgeLines`).toBeGreaterThan(0);

    if (part.stlBytes) {
      const report = validateWatertightStl(part.stlBytes);
      expect(
        report.isValid,
        `${label}/${part.id}: STL valid failed: ${report.errors.join('; ')}`,
      ).toBe(true);
      expect(
        report.openEdges,
        `${label}/${part.id}: STL openEdges (${report.errors.join('; ')})`,
      ).toBe(0);
      expect(
        report.nonManifoldEdges,
        `${label}/${part.id}: STL nonManifoldEdges (${report.errors.join('; ')})`,
      ).toBe(0);
      expect(
        report.invertedEdges,
        `${label}/${part.id}: STL invertedEdges (${report.errors.join('; ')})`,
      ).toBe(0);
      expect(
        report.isWatertight,
        `${label}/${part.id}: STL watertight failed: ${report.errors.join('; ')}`,
      ).toBe(true);
      expect(report.signedVolumeMm3, `${label}/${part.id}: STL signed volume`).toBeGreaterThan(0);
    }
  }
}

describe('@keyforge/case-engine', () => {
  beforeAll(async () => {
    await Promise.all([initCaseKernel(), initCaseKernel()]);
    expect(isCaseKernelReady()).toBe(true);
  }, 60_000);

  describe('kernel & WASM memory lifecycle', () => {
    it('tracks, promotes, and disposes CAD objects in LIFO order safely', () => {
      const calls: string[] = [];
      const makeMock = (name: string): DisposableCadObject => ({
        delete: () => {
          calls.push(name);
        },
      });

      const a = makeMock('a');
      const b = makeMock('b');
      const c = makeMock('c');
      const flaky: DisposableCadObject = {
        delete: () => {
          calls.push('flaky');
          throw new Error('already deleted');
        },
      };

      const disposer = new CadDisposer();
      disposer.track(a);
      disposer.track(b);
      disposer.track(c);
      disposer.track(flaky);
      disposer.keep(b);

      expect(disposer.size).toBe(3);
      disposer.disposeAll();
      expect(disposer.isDisposed).toBe(true);
      expect(disposer.size).toBe(0);
      expect(calls).toEqual(['flaky', 'c', 'a']);

      // Repeated disposeAll is a safe no-op.
      disposer.disposeAll();
      expect(calls).toEqual(['flaky', 'c', 'a']);
    });

    it('withCadScope cleans up tracked objects even when builder throws', () => {
      let deleted = false;
      expect(() => {
        withCadScope((disposer) => {
          disposer.track({
            delete: () => {
              deleted = true;
            },
          });
          throw new Error('boom');
        });
      }).toThrow('boom');
      expect(deleted).toBe(true);
    });

    it('handles repeated generateCaseModel runs and explicit buildCaseAssembly disposal', async () => {
      const macro = clonePreset('macropad-3x3-encoder', (p) => {
        p.case.mountStyle = 'tray';
      });
      const r1 = await generateCaseModel(macro, { include3mf: false });
      const r2 = await generateCaseModel(macro, { include3mf: false });
      expect(r1.parts.length).toBe(r2.parts.length);
      expect(r1.parts[0]?.volumeMm3).toBeCloseTo(r2.parts[0]?.volumeMm3 ?? 0, 1);

      const handle = await buildCaseAssembly(macro);
      expect(handle.parts.length).toBeGreaterThan(0);
      handle.dispose();
    }, 60_000);
  });

  describe('all mount styles and presets', () => {
    it('builds macropad-3x3-encoder in tray mode with watertight STL, STEP, and 3MF', async () => {
      const project = clonePreset('macropad-3x3-encoder', (p) => {
        p.case.mountStyle = 'tray';
        p.case.includeWristRest = true;
      });
      const result = await generateCaseModel(project, {
        includeStl: true,
        includeStep: true,
        include3mf: true,
      });

      expect(result.mountStyle).toBe('tray');
      expect(result.parts.map((p) => p.id)).toEqual(['bottom-case', 'wrist-rest']);
      expect(result.printBed.fits220).toBe(true);
      assertAllPartsWatertight(result, 'macropad-tray');

      // Validate STEP single part & full assembly.
      const bottomStep = result.parts[0]?.stepBytes;
      expect(bottomStep).toBeDefined();
      const singleStepText = strFromU8(bottomStep as Uint8Array);
      expect(singleStepText).toContain('ISO-10303-21;');
      expect(singleStepText).toContain('END-ISO-10303-21;');

      expect(result.assemblyStepBytes).toBeDefined();
      const assemblyStepText = strFromU8(result.assemblyStepBytes as Uint8Array);
      expect(assemblyStepText).toContain('ISO-10303-21;');
      expect(assemblyStepText).toContain('END-ISO-10303-21;');

      // Validate multi-body 3MF ZIP archive.
      expect(result.assembly3mfBytes).toBeDefined();
      const unzipped = unzipSync(result.assembly3mfBytes as Uint8Array);
      expect(unzipped['[Content_Types].xml']).toBeDefined();
      expect(unzipped['_rels/.rels']).toBeDefined();
      expect(unzipped['3D/3dmodel.model']).toBeDefined();
      const modelXml = strFromU8(unzipped['3D/3dmodel.model'] as Uint8Array);
      expect(modelXml).toContain('unit="millimeter"');
      expect(modelXml).toContain('Tray Case Body');
      expect(modelXml).toContain('Ergonomic Wrist Rest');
    }, 60_000);

    it('builds ortho-40 in sandwich mode (bottom-case, spacer-frame, top-case)', async () => {
      const project = clonePreset('ortho-40');
      const result = await generateCaseModel(project, {
        includeStl: true,
        include3mf: true,
      });

      expect(result.mountStyle).toBe('sandwich');
      expect(result.parts.map((p) => p.id)).toEqual(['bottom-case', 'spacer-frame', 'top-case']);
      assertAllPartsWatertight(result, 'ortho-40-sandwich');
    }, 60_000);

    it('builds wireless-65-knob-oled in gasket mode with battery bay, switch, OLED & encoder', async () => {
      const project = clonePreset('wireless-65-knob-oled');
      const result = await generateCaseModel(project, {
        includeStl: true,
        include3mf: true,
      });

      expect(result.mountStyle).toBe('gasket');
      expect(result.parts.map((p) => p.id)).toEqual(['bottom-case', 'top-case']);
      expect(result.internalMockups.some((m) => m.kind === 'battery')).toBe(true);
      expect(result.internalMockups.some((m) => m.kind === 'display')).toBe(true);
      expect(result.internalMockups.some((m) => m.kind === 'encoder')).toBe(true);
      expect(result.printBed.fits220).toBe(false);
      expect(result.printBed.recommendedSplit).toBe(true);
      assertAllPartsWatertight(result, 'wireless-65-gasket');
    }, 60_000);

    it('builds ergo-65-trackpad in top-mount mode and supports Cirque 35mm circular pocket', async () => {
      const tpsProject = clonePreset('ergo-65-trackpad', (p) => {
        p.case.mountStyle = 'top-mount';
      });
      const tpsResult = await generateCaseModel(tpsProject, {
        includeStl: true,
        include3mf: false,
      });
      expect(tpsResult.mountStyle).toBe('top-mount');
      expect(tpsResult.parts.map((p) => p.id)).toEqual(['bottom-case', 'top-case']);
      expect(tpsResult.internalMockups.some((m) => m.kind === 'trackpad')).toBe(true);
      assertAllPartsWatertight(tpsResult, 'ergo-65-tps43');

      const cirqueProject = clonePreset('ergo-65-trackpad', (p) => {
        p.case.mountStyle = 'top-mount';
        if (p.hardware.peripherals.trackpad) {
          p.hardware.peripherals.trackpad.model = 'cirque-35';
        }
      });
      const cirqueResult = await generateCaseModel(cirqueProject, {
        includeStl: true,
        include3mf: false,
      });
      assertAllPartsWatertight(cirqueResult, 'ergo-65-cirque35');
    }, 90_000);

    it('builds pro-75-trackball with PMW3360 cup + retaining ring, BTU variant, and Pimoroni I2C', async () => {
      const opticalProject = clonePreset('pro-75-trackball');
      const opticalResult = await generateCaseModel(opticalProject, {
        includeStl: true,
        include3mf: false,
      });
      expect(opticalResult.parts.map((p) => p.id)).toEqual([
        'bottom-case',
        'top-case',
        'trackball-cup',
        'trackball-ring',
      ]);
      assertAllPartsWatertight(opticalResult, 'pro-75-pmw3360-ceramic');

      const btuProject = clonePreset('pro-75-trackball', (p) => {
        if (p.hardware.peripherals.trackball) {
          p.hardware.peripherals.trackball.bearingType = 'btu';
        }
      });
      const btuResult = await generateCaseModel(btuProject, {
        includeStl: true,
        include3mf: false,
      });
      expect(btuResult.parts.some((p) => p.id === 'trackball-cup')).toBe(true);
      assertAllPartsWatertight(btuResult, 'pro-75-pmw3360-btu');

      const pimoroniProject = clonePreset('pro-75-trackball', (p) => {
        if (p.hardware.peripherals.trackball) {
          p.hardware.peripherals.trackball.model = 'pimoroni-i2c';
          p.hardware.peripherals.trackball.bus = 'i2c';
          p.hardware.peripherals.trackball.bearingType = 'none';
        }
      });
      const pimoroniResult = await generateCaseModel(pimoroniProject, {
        includeStl: true,
        include3mf: false,
      });
      expect(pimoroniResult.parts.map((p) => p.id)).toEqual(['bottom-case', 'top-case']);
      assertAllPartsWatertight(pimoroniResult, 'pro-75-pimoroni');
    }, 120_000);

    it('builds cyberdeck-65-rpi5 with rear-bay RPi 5, fan-40mm, access cover, 18650 bay & under-pcb mode', async () => {
      const rearBayProject = clonePreset('cyberdeck-65-rpi5', (p) => {
        p.hardware.sbc.cooling = 'fan-40mm';
      });
      const rearResult = await generateCaseModel(rearBayProject, {
        includeStl: true,
        include3mf: true,
      });
      expect(rearResult.mountStyle).toBe('cyberdeck-clamshell');
      expect(rearResult.parts.map((p) => p.id)).toEqual([
        'bottom-case',
        'top-case',
        'sbc-access-cover',
        'wrist-rest',
      ]);
      expect(rearResult.internalMockups.some((m) => m.kind === 'sbc')).toBe(true);
      expect(rearResult.internalMockups.some((m) => m.kind === 'sbc-cooling')).toBe(true);
      expect(rearResult.internalMockups.some((m) => m.kind === 'battery')).toBe(true);
      assertAllPartsWatertight(rearResult, 'cyberdeck-rear-bay');

      const underPcbProject = clonePreset('cyberdeck-65-rpi5', (p) => {
        p.hardware.sbc.placement = 'under-pcb';
        p.hardware.sbc.model = 'rpi-zero-2w';
        p.hardware.sbc.cooling = 'passive-heatsink';
        p.case.internalClearanceMm = 22;
        p.case.includeWristRest = false;
      });
      const underResult = await generateCaseModel(underPcbProject, {
        includeStl: true,
        include3mf: false,
      });
      assertAllPartsWatertight(underResult, 'cyberdeck-under-pcb');
    }, 120_000);
  });

  describe('print-bed splitting & collision validation', () => {
    it('splits oversized shells into watertight -left and -right halves fitting within 220x220 mm', async () => {
      const project = clonePreset('wireless-65-knob-oled');
      const result = await generateCaseModel(project, {
        includeStl: true,
        include3mf: false,
        splitForPrintBed: {
          enabled: true,
          bedWidthMm: 220,
          bedDepthMm: 220,
        },
      });

      expect(result.printBed.isSplit).toBe(true);
      expect(result.printBed.fits220).toBe(true);
      expect(result.printBed.oversizedPartIds).toEqual([]);
      expect(result.parts.map((p) => p.id)).toEqual([
        'bottom-case-left',
        'bottom-case-right',
        'top-case-left',
        'top-case-right',
      ]);
      for (const part of result.parts) {
        expect(part.boundingBox.widthMm).toBeLessThanOrEqual(220);
        expect(part.boundingBox.depthMm).toBeLessThanOrEqual(220);
      }
      assertAllPartsWatertight(result, 'wireless-65-split');
    }, 90_000);

    it('detects forced 3D AABB collision when a thick 18650 battery has tiny clearance', () => {
      const project = clonePreset('wireless-65-knob-oled', (p) => {
        p.hardware.power.enabled = true;
        p.hardware.power.batteryModel = 'liion-18650-3500';
        p.case.internalClearanceMm = 3.5;
        p.case.frontHeightMm = 14;
      });
      const plan = buildCasePlan(project);
      expect(plan.collisions.length).toBeGreaterThan(0);
      expect(plan.collisions.some((c) => c.code === 'battery-pcb-collision')).toBe(true);
      expect(plan.warnings.some((w) => w.code === 'battery-pcb-collision')).toBe(true);
    });
  });
});
