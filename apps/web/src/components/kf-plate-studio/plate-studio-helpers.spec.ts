import { generatePlateStack } from '@keyforge/plate-engine';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetAppStore } from '../../global/app-store';
import { projectState, resetProjectStore, updatePlateConfig } from '../../global/project-store';
import {
  buildLayerBodyEvenOddPath,
  countLayerCutouts,
  formatCutoutHudText,
  formatKerfHint,
  getCutoutSemanticGroup,
  getCutoutStrokeColor,
  polygonToSvgPath,
  toPlainProjectForPlates,
} from './plate-studio-helpers';

describe('plate-studio-helpers', () => {
  beforeEach(() => {
    resetAppStore();
    resetProjectStore();
  });

  it('converts reactive projectState.project safely for generatePlateStack and structuredClone', () => {
    updatePlateConfig({ mountStyle: 'gasket', gasketTabCount: 10, acousticReliefCuts: true });
    const plain = toPlainProjectForPlates(projectState.project);

    expect(() => structuredClone(plain)).not.toThrow();

    const stack = generatePlateStack(plain);
    expect(stack.layers).toHaveLength(6);

    const switchPlate = stack.layers[0];
    expect(switchPlate).toBeDefined();
    if (!switchPlate) return;

    const counts = countLayerCutouts(switchPlate);
    expect(counts.switches).toBeGreaterThan(50);
    expect(counts.holes).toBe(4); // gasket mount keeps 4 corner alignment holes without tray standoffs

    const evenOdd = buildLayerBodyEvenOddPath(switchPlate);
    expect(evenOdd.startsWith('M ')).toBe(true);
    expect(evenOdd).toContain(' Z ');
  });

  it('formats HUD text, kerf hints, SVG paths, and semantic cutout colors', () => {
    expect(polygonToSvgPath([])).toBe('');
    expect(
      polygonToSvgPath([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ]),
    ).toBe('M 0.000 0.000 L 10.000 0.000 L 10.000 10.000 Z');

    expect(formatKerfHint(0)).toBe('Nominal (0.00 mm)');
    expect(formatKerfHint(0.08)).toBe('Laser +');
    expect(formatKerfHint(-0.08)).toBe('3D Print -');

    expect(
      formatCutoutHudText({
        id: 'mnt-1',
        kind: 'mounting-hole',
        label: 'M2 mounting hole',
        polygon: [
          { x: 0, y: 0 },
          { x: 2.2, y: 0 },
          { x: 2.2, y: 2.2 },
          { x: 0, y: 2.2 },
        ],
        circle: { cx: 1.1, cy: 1.1, radius: 1.1 },
      }),
    ).toBe('M2 mounting hole · Ø 2.2 mm');

    expect(
      formatCutoutHudText({
        id: 'sw-1',
        kind: 'switch',
        label: 'MX + 2u Cherry PCB stab',
        polygon: [
          { x: 0, y: 0 },
          { x: 30.6, y: 0 },
          { x: 30.6, y: 15 },
          { x: 0, y: 15 },
        ],
      }),
    ).toBe('MX + 2u Cherry PCB stab · 30.6 × 15.0 mm');

    expect(getCutoutSemanticGroup('switch')).toBe('switches');
    expect(getCutoutSemanticGroup('stabilizer')).toBe('stabilizers');
    expect(getCutoutSemanticGroup('trackball')).toBe('peripherals');
    expect(getCutoutSemanticGroup('mounting-hole')).toBe('mounting');
    expect(getCutoutSemanticGroup('relief-cut')).toBe('relief-cuts');
    expect(getCutoutSemanticGroup('spacer-cavity')).toBe('cavities');

    expect(getCutoutStrokeColor('switches', 'laser', 'dark')).toBe('#ef4444');
    expect(getCutoutStrokeColor('relief-cuts', 'laser', 'light')).toBe('#00aa00');
    expect(getCutoutStrokeColor('outline', 'preview', 'dark')).toBe('#94a3b8');
  });
});
