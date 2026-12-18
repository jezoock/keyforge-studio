import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createProjectFromPreset,
  wireless65KnobOledPreset,
} from '../packages/core-model/dist/index.js';
import {
  applyRoutingToDesign,
  buildPcbDesign,
  exportSpecctraDsn,
  generateBuildPcbWorkflowYaml,
  generateJlcpcbBomCsv,
  generateJlcpcbCplCsv,
  generateKicadJobset,
  generateKicadPcb,
  generateKicadPro,
  generateKicadSch,
  routePcbDesign,
  validateKicadProjectFiles,
} from '../packages/pcb-engine/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outRoot = path.join(repoRoot, 'tmp', 'kicad-fixtures');

function buildCyberdeckWirelessStress() {
  const stress = structuredClone(wireless65KnobOledPreset);
  stress.id = 'cyberdeck-wireless-stress';
  stress.slug = 'cyberdeck-wireless-stress';
  stress.name = 'Cyberdeck Wireless Stress Fixture';
  stress.hardware.controller = 'nicenano-v2';
  stress.hardware.matrix.topology = 'duplex';
  stress.hardware.power = {
    enabled: true,
    batteryModel: 'lipo-603048-1000',
    chargerCircuit: 'mcp73831-onboard',
    bmsProtection: true,
    fuelGauge: true,
    powerSwitch: true,
    batteryConnector: 'jst-ph-2',
  };
  stress.hardware.peripherals = {
    encoders: [{ id: 'enc-stress', model: 'ec11', pushSwitch: true }],
    display: { model: 'ssd1306-091', bus: 'i2c' },
    trackpad: { model: 'azoteq-tps43', bus: 'i2c' },
    trackball: null,
    rgbPerKey: false,
    rgbUnderglow: 0,
    resetSwitch: true,
  };
  stress.hardware.sbc = {
    enabled: true,
    model: 'rpi-5',
    placement: 'rear-bay',
    keyboardLink: 'internal-usb-jst',
    externalUsbPassThrough: true,
    cooling: 'fan-30mm',
    exposeGpioSlot: true,
  };
  stress.pcb = {
    ...stress.pcb,
    layers: 2,
    edgeCutShape: 'rounded',
  };
  return stress;
}

const fixtures = [
  createProjectFromPreset('macropad-3x3-encoder', {
    id: 'macropad-3x3-encoder',
    slug: 'macropad-3x3-encoder',
    name: 'Macropad 3x3 Encoder Fixture',
  }),
  buildCyberdeckWirelessStress(),
];

fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });

let hasFailure = false;

for (const project of fixtures) {
  const dir = path.join(outRoot, project.slug);
  fs.mkdirSync(dir, { recursive: true });

  const baseDesign = buildPcbDesign(project);
  const routing = routePcbDesign(baseDesign);
  const routedDesign = applyRoutingToDesign(baseDesign, {
    tracks: routing.tracks,
    vias: routing.vias,
  });

  const projectJson = generateKicadPro(project, routedDesign);
  const schematic = generateKicadSch(project, routedDesign);
  const pcb = generateKicadPcb(project, routedDesign);
  const files = { projectJson, schematic, pcb, design: routedDesign };

  const validation = validateKicadProjectFiles(files);
  const dsn = exportSpecctraDsn(routedDesign);
  const jobset = generateKicadJobset(project, routedDesign);
  const workflowYaml = generateBuildPcbWorkflowYaml({ projectSlug: project.slug });
  const bomCsv = generateJlcpcbBomCsv(routedDesign);
  const cplCsv = generateJlcpcbCplCsv(routedDesign);

  fs.writeFileSync(path.join(dir, `${project.slug}.kicad_pro`), projectJson, 'utf8');
  fs.writeFileSync(path.join(dir, `${project.slug}.kicad_sch`), schematic, 'utf8');
  fs.writeFileSync(path.join(dir, `${project.slug}.kicad_pcb`), pcb, 'utf8');
  fs.writeFileSync(path.join(dir, `${project.slug}.dsn`), dsn, 'utf8');
  fs.writeFileSync(path.join(dir, `${project.slug}.kicad_jobset`), jobset, 'utf8');
  fs.writeFileSync(path.join(dir, 'build-pcb.yml'), workflowYaml, 'utf8');
  fs.writeFileSync(path.join(dir, 'jlcpcb-bom.csv'), bomCsv, 'utf8');
  fs.writeFileSync(path.join(dir, 'jlcpcb-cpl.csv'), cplCsv, 'utf8');

  console.log(
    `[fixture] ${project.slug}: valid=${validation.isValid}, tracks=${routing.stats.trackCount}, vias=${routing.stats.viaCount}, completion=${routing.stats.completionPct}%, drcErrors=${routing.drc.errorCount}, drcWarnings=${routing.drc.warningCount}, duration=${routing.stats.durationMs}ms`,
  );

  if (!validation.isValid) {
    console.error(`[error] Validation errors for ${project.slug}:`, validation.errors);
    hasFailure = true;
  }
  if (routing.drc.errorCount > 0) {
    console.error(
      `[error] Embedded DRC errors for ${project.slug}:`,
      routing.drc.violations.filter((v) => v.severity === 'error'),
    );
    hasFailure = true;
  }
}

if (hasFailure) {
  process.exit(1);
}
