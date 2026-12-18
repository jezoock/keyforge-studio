import { createProjectFromPreset } from '@keyforge/core-model';
import { describe, expect, it } from 'vitest';
import { buildPcbDesign } from '../builder/index.js';
import { generateKicadPcb, generateKicadPro, generateKicadSch } from '../generators/index.js';
import { applyRoutingToDesign, routePcbDesign, runPcbDrc } from '../router/index.js';
import type { PcbTrack, PcbVia } from '../types.js';
import { validateKicadProjectFiles } from '../validation/index.js';

const ROUTING_PRESET_IDS = [
  'macropad-3x3-encoder',
  'ortho-40',
  'ansi-60',
  'wireless-65-knob-oled',
  'ergo-65-trackpad',
  'pro-75-trackball',
  'cyberdeck-65-rpi5',
] as const;

describe('PCB autorouter and embedded DRC across presets', () => {
  it.each(ROUTING_PRESET_IDS)(
    'routes %s deterministically with zero DRC errors and valid KiCad output',
    (id) => {
      const project = createProjectFromPreset(id);
      const design = buildPcbDesign(project);
      const progressEvents: number[] = [];

      const routing = routePcbDesign(design, {
        onProgress: (p) => progressEvents.push(p.completedEdges),
      });

      // Zero shorts, zero keepout violations, zero edge violations, zero drill violations.
      const errorViolations = routing.drc.violations.filter((v) => v.severity === 'error');
      expect(
        errorViolations,
        `DRC errors on ${id}: ${JSON.stringify(errorViolations, null, 2)}`,
      ).toEqual([]);
      expect(routing.drc.errorCount).toBe(0);
      expect(routing.drc.passed).toBe(true);
      expect(routing.stats.trackCount).toBeGreaterThan(0);
      expect(progressEvents.length).toBeGreaterThan(0);
      expect(progressEvents[progressEvents.length - 1]).toBeGreaterThan(0);

      if (id === 'macropad-3x3-encoder' || id === 'ortho-40') {
        expect(routing.drc.completionPct).toBeGreaterThanOrEqual(95);
      } else {
        expect(routing.drc.completionPct).toBeGreaterThanOrEqual(88);
      }

      // Power traces use powerWidthMm where feasible (wider than signalWidthMm).
      const signalWidths = routing.tracks
        .filter((t) => t.netName.startsWith('SW_D_'))
        .map((t) => t.widthMm);
      const powerWidths = routing.tracks
        .filter((t) => t.netName === '+5V' || t.netName === '+3V3' || t.netName === 'VBAT')
        .map((t) => t.widthMm);
      if (signalWidths.length > 0 && powerWidths.length > 0) {
        expect(Math.min(...signalWidths)).toBe(design.config.routingRules.signalWidthMm);
        expect(Math.max(...powerWidths)).toBe(design.config.routingRules.powerWidthMm);
      }

      // Emit routed .kicad_pcb and verify segments/vias pass structural validator.
      const routedDesign = applyRoutingToDesign(design, {
        tracks: routing.tracks,
        vias: routing.vias,
      });
      const files = {
        projectJson: generateKicadPro(project, routedDesign),
        schematic: generateKicadSch(project, routedDesign),
        pcb: generateKicadPcb(project, routedDesign),
        design: routedDesign,
      };
      const report = validateKicadProjectFiles(files);
      expect(
        report.isValid,
        `Validation errors on routed ${id}: ${JSON.stringify(report.errors)}`,
      ).toBe(true);
      expect(report.summary.pcbTracks).toBe(routing.stats.trackCount);
      expect(report.summary.pcbVias).toBe(routing.stats.viaCount);
      expect(routedDesign.tracks?.length).toBe(routing.stats.trackCount);
      expect(routedDesign.vias?.length).toBe(routing.stats.viaCount);
    },
    30_000,
  );

  it('produces identical tracks and vias across repeated runs (100% deterministic)', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const design = buildPcbDesign(project);
    const run1 = routePcbDesign(design);
    const run2 = routePcbDesign(design);

    expect(run2.tracks).toEqual(run1.tracks);
    expect(run2.vias).toEqual(run1.vias);
    expect(run2.drc.completionPct).toBe(run1.drc.completionPct);

    const routedDesign1 = applyRoutingToDesign(design, { tracks: run1.tracks, vias: run1.vias });
    const routedDesign2 = applyRoutingToDesign(design, { tracks: run2.tracks, vias: run2.vias });
    expect(generateKicadPcb(project, routedDesign2)).toBe(generateKicadPcb(project, routedDesign1));
  });

  it('supports explicit ground routing when routeGround: true', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const design = buildPcbDesign(project);
    const routing = routePcbDesign(design, { routeGround: true });
    expect(routing.drc.errorCount).toBe(0);
    expect(routing.tracks.some((t) => t.netName === 'GND')).toBe(true);
  });
});

describe('runPcbDrc violation detection', () => {
  it('detects an injected cross-net copper short and an edge clearance violation', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const design = buildPcbDesign(project);
    const [netA, netB] = design.nets.filter((n) => n.name !== 'GND' && n.pins.length > 0);
    expect(netA).toBeDefined();
    expect(netB).toBeDefined();
    if (!netA || !netB) return;

    const cx = (design.outline.bounds.minX + design.outline.bounds.maxX) / 2;
    const cy = (design.outline.bounds.minY + design.outline.bounds.maxY) / 2;

    const badTracks: PcbTrack[] = [
      {
        id: 'trk-bad-1',
        netId: netA.id,
        netName: netA.name,
        layer: 'F.Cu',
        widthMm: 0.25,
        start: { x: cx - 5, y: cy },
        end: { x: cx + 5, y: cy },
      },
      {
        id: 'trk-bad-2',
        netId: netB.id,
        netName: netB.name,
        layer: 'F.Cu',
        widthMm: 0.25,
        start: { x: cx, y: cy - 5 },
        end: { x: cx, y: cy + 5 },
      },
      {
        id: 'trk-outside',
        netId: netA.id,
        netName: netA.name,
        layer: 'F.Cu',
        widthMm: 0.25,
        start: { x: design.outline.bounds.minX - 5, y: cy },
        end: { x: design.outline.bounds.minX - 1, y: cy },
      },
      {
        id: 'trk-thin',
        netId: netA.id,
        netName: netA.name,
        layer: 'F.Cu',
        widthMm: 0.08,
        start: { x: cx + 8, y: cy },
        end: { x: cx + 10, y: cy },
      },
    ];

    const badVias: PcbVia[] = [
      {
        id: 'via-tiny',
        netId: netA.id,
        netName: netA.name,
        x: cx + 12,
        y: cy,
        diameterMm: 0.3,
        drillMm: 0.15,
        layers: ['F.Cu', 'B.Cu'],
      },
    ];

    const drc = runPcbDrc(design, { tracks: badTracks, vias: badVias });
    expect(drc.passed).toBe(false);
    expect(drc.errorCount).toBeGreaterThanOrEqual(4);
    expect(drc.violations.some((v) => v.code === 'SHORT_TRACK_TRACK')).toBe(true);
    expect(drc.violations.some((v) => v.code === 'TRACK_OUTSIDE_BOARD')).toBe(true);
    expect(drc.violations.some((v) => v.code === 'TRACK_WIDTH_TOO_SMALL')).toBe(true);
    expect(drc.violations.some((v) => v.code === 'VIA_DRILL_TOO_SMALL')).toBe(true);
    expect(drc.violations.some((v) => v.code === 'VIA_ANNULAR_RING_TOO_SMALL')).toBe(true);
  });

  it('detects injected track and via violations inside a keepout zone', () => {
    const project = createProjectFromPreset('ergo-65-trackpad');
    const design = buildPcbDesign(project);
    const kz = design.keepoutZones[0];
    const net = design.nets.find((n) => n.name !== 'GND');
    expect(kz).toBeDefined();
    expect(net).toBeDefined();
    if (!kz || !net) return;

    const avgX = kz.polygon.reduce((s, p) => s + p.x, 0) / kz.polygon.length;
    const avgY = kz.polygon.reduce((s, p) => s + p.y, 0) / kz.polygon.length;

    const drc = runPcbDrc(design, {
      tracks: [
        {
          id: 'trk-kz',
          netId: net.id,
          netName: net.name,
          layer: 'F.Cu',
          widthMm: 0.25,
          start: { x: avgX - 2, y: avgY },
          end: { x: avgX + 2, y: avgY },
        },
      ],
      vias: [
        {
          id: 'via-kz',
          netId: net.id,
          netName: net.name,
          x: avgX,
          y: avgY,
          diameterMm: 0.6,
          drillMm: 0.3,
          layers: ['F.Cu', 'B.Cu'],
        },
      ],
    });

    expect(drc.passed).toBe(false);
    expect(drc.violations.some((v) => v.code === 'TRACK_IN_KEEPOUT')).toBe(true);
    expect(drc.violations.some((v) => v.code === 'VIA_IN_KEEPOUT')).toBe(true);
  });
});
