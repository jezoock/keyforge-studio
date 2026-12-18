import { createProjectFromPreset } from '@keyforge/core-model';
import { describe, expect, it } from 'vitest';
import { buildPcbDesign } from '../builder/index.js';
import {
  generateBuildPcbWorkflowYaml,
  generateJlcpcbBomCsv,
  generateJlcpcbCplCsv,
  generateKicadJobset,
} from '../fabrication/index.js';
import { applyRoutingToDesign } from '../router/index.js';
import { findChildList, getListTag, isList, parseSExpr } from '../sexpr.js';
import { exportSpecctraDsn, importSpecctraSes } from '../specctra/index.js';

describe('Specctra DSN export and SES import', () => {
  it('exports a valid, parseable Specctra DSN with keepouts, placement, library, and net classes', () => {
    const project = createProjectFromPreset('ergo-65-trackpad');
    const design = buildPcbDesign(project);
    const dsn = exportSpecctraDsn(design);

    // Must parse cleanly with strict S-expression parser.
    const roots = parseSExpr(dsn);
    expect(roots).toHaveLength(1);
    const pcb = roots[0];
    expect(isList(pcb) && getListTag(pcb) === 'pcb').toBe(true);
    if (!isList(pcb)) return;

    const structure = findChildList(pcb, 'structure');
    expect(structure).toBeDefined();
    expect(structure && findChildList(structure, 'boundary')).toBeDefined();
    expect(structure && findChildList(structure, 'keepout')).toBeDefined();
    expect(structure && findChildList(structure, 'via')).toBeDefined();
    expect(structure && findChildList(structure, 'rule')).toBeDefined();

    expect(findChildList(pcb, 'placement')).toBeDefined();
    expect(findChildList(pcb, 'library')).toBeDefined();
    expect(findChildList(pcb, 'network')).toBeDefined();
    expect(findChildList(pcb, 'wiring')).toBeDefined();

    expect(dsn).toContain('(resolution um 10)');
    expect(dsn).toContain('(unit um)');
    expect(dsn).toContain('(class Default');
    expect(dsn).toContain('(class Power');
    // Y-up transform: positive KiCad Y coordinates become negative in DSN.
    const sampleComp = design.components.find((c) => c.onBoard && c.y > 0);
    expect(sampleComp).toBeDefined();
    if (sampleComp) {
      expect(dsn).toContain(String(Math.round(-sampleComp.y * 1000)));
    }
    // Strict determinism across calls.
    expect(exportSpecctraDsn(design)).toBe(dsn);
  });

  it('round-trips Specctra SES coordinates back to KiCad mm (< 0.01 mm error) and attaches routing', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const design = buildPcbDesign(project);
    const targetEdge = design.ratsnest.find((e) => e.netName.startsWith('SW_D_'));
    expect(targetEdge).toBeDefined();
    if (!targetEdge) return;

    // Freerouting `(resolution um 10)` uses 10 units per um = 10,000 units per mm, Y-up.
    const scale = 10_000;
    const x1 = Math.round(targetEdge.fromX * scale);
    const y1 = Math.round(-targetEdge.fromY * scale);
    const xm = Math.round(((targetEdge.fromX + targetEdge.toX) / 2) * scale);
    const ym = Math.round(-((targetEdge.fromY + targetEdge.toY) / 2) * scale);
    const x2 = Math.round(targetEdge.toX * scale);
    const y2 = Math.round(-targetEdge.toY * scale);

    const ses = [
      '(session "macropad-3x3-encoder.ses"',
      '  (base_design "macropad-3x3-encoder.dsn")',
      '  (routes',
      '    (resolution um 10)',
      '    (network_out',
      `      (net "${targetEdge.netName}"`,
      `        (wire (path B.Cu 2500 ${x1} ${y1} ${xm} ${ym}))`,
      `        (via "Via[0-1]_600:300_um" ${xm} ${ym})`,
      `        (wire (path B.Cu 2500 ${xm} ${ym} ${x2} ${y2}))`,
      '      )',
      '      (net "UNKNOWN_NET_XYZ"',
      '        (wire (path F.Cu 2500 0 0 10000 0))',
      '      )',
      '    )',
      '  )',
      ')',
    ].join('\n');

    const imported = importSpecctraSes(ses, design);
    expect(imported.matchedNets).toEqual([targetEdge.netName]);
    expect(imported.unmatchedNets).toEqual(['UNKNOWN_NET_XYZ']);
    expect(imported.tracks).toHaveLength(2);
    expect(imported.vias).toHaveLength(1);

    const first = imported.tracks[0];
    const last = imported.tracks[1];
    const via = imported.vias[0];
    expect(first?.netId).toBe(targetEdge.netId);
    expect(first?.widthMm).toBeCloseTo(0.25, 4);
    expect(Math.abs((first?.start.x ?? 0) - targetEdge.fromX)).toBeLessThan(0.01);
    expect(Math.abs((first?.start.y ?? 0) - targetEdge.fromY)).toBeLessThan(0.01);
    expect(Math.abs((last?.end.x ?? 0) - targetEdge.toX)).toBeLessThan(0.01);
    expect(Math.abs((last?.end.y ?? 0) - targetEdge.toY)).toBeLessThan(0.01);
    expect(via?.diameterMm).toBeCloseTo(0.6, 4);
    expect(via?.drillMm).toBeCloseTo(0.3, 4);

    const baseline = applyRoutingToDesign(design, { tracks: [], vias: [] });
    const updated = applyRoutingToDesign(design, {
      tracks: imported.tracks,
      vias: imported.vias,
    });
    expect(updated.tracks).toHaveLength(2);
    expect(updated.vias).toHaveLength(1);
    expect(updated.stats.ratsnestCount).toBe(baseline.stats.ratsnestCount - 1);
  });

  it('handles malformed SES inputs gracefully with warnings', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const design = buildPcbDesign(project);
    const res = importSpecctraSes('(unclosed', design);
    expect(res.tracks).toEqual([]);
    expect(res.vias).toEqual([]);
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});

describe('Fabrication pipeline generators', () => {
  it('generates valid KiCad 9 .kicad_jobset JSON configuration', () => {
    const project = createProjectFromPreset('cyberdeck-65-rpi5');
    const design = buildPcbDesign(project);
    const raw = generateKicadJobset(project, design);
    const jobset = JSON.parse(raw) as {
      meta: { projectSlug: string; version: number };
      jobs: Array<{ type: string; id: string }>;
      outputs: Array<{ id: string }>;
    };
    expect(jobset.meta.version).toBe(1);
    expect(jobset.meta.projectSlug).toBe(project.slug);
    const types = jobset.jobs.map((j) => j.type);
    expect(types).toContain('sch_erc');
    expect(types).toContain('pcb_drc');
    expect(types).toContain('pcb_export_gerbers');
    expect(types).toContain('pcb_export_drill');
    expect(types).toContain('pcb_export_pos');
    expect(types).toContain('pcb_export_svg');
    expect(jobset.outputs.length).toBeGreaterThanOrEqual(3);
  });

  it('generates GitHub Actions build-pcb.yml workflow template with optional fastroute step', () => {
    const standard = generateBuildPcbWorkflowYaml({ projectSlug: 'my-board' });
    expect(standard).toContain('kicad/kicad:9.0');
    expect(standard).toContain('PROJECT_SLUG: my-board');
    expect(standard).toContain('kicad-cli sch erc');
    expect(standard).toContain('kicad-cli pcb drc');
    expect(standard).toContain('kicad-cli pcb export gerbers');
    expect(standard).toContain('kicad-cli pcb export drill');
    expect(standard).toContain('kicad-cli pcb export pos');
    expect(standard).not.toContain('fastroute autorouting');

    const withFastroute = generateBuildPcbWorkflowYaml({
      projectSlug: 'my-board',
      useFastroute: true,
    });
    expect(withFastroute).toContain('fastroute autorouting');
  });

  it('generates grouped JLCPCB BOM CSV and board-relative CPL CSV', () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const design = buildPcbDesign(project);

    const bom = generateJlcpcbBomCsv(design);
    const bomLines = bom.trim().split('\n');
    expect(bomLines[0]).toBe('Comment,Designator,Footprint,LCSC Part #');
    expect(bomLines.length).toBeGreaterThan(1);
    expect(bom).toContain('C81598'); // 1N4148W SOD-123 diodes grouped together

    const cpl = generateJlcpcbCplCsv(design);
    const cplLines = cpl.trim().split('\n');
    expect(cplLines[0]).toBe('Designator,Mid X,Mid Y,Layer,Rotation');
    expect(cplLines.length).toBeGreaterThan(1);
    expect(cpl).toMatch(/,top,|,(bottom),/);
    expect(cpl).toContain('mm,');
  });
});
