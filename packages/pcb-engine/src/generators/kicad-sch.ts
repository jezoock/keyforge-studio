import type { KeyboardProject } from '@keyforge/core-model';
import {
  emitLibSymbolSExpr,
  getSymbolDef,
  pinOutwardUnitVector,
  roundCoord,
  symbolPinToSheetPoint,
} from '../library/index.js';
import { fmtNum, quoteStr, uuidFromSeed } from '../sexpr.js';
import type { PcbComponentMetadata, PcbDesign } from '../types.js';

const GRID = 2.54;
const POWER_NET_TO_LIB: Record<string, string> = {
  GND: 'power:GND',
  '+5V': 'power:+5V',
  '+3V3': 'power:+3V3',
  VBAT: 'power:VBAT',
  VCHG: 'power:VCHG',
};

function snapGrid(val: number): number {
  return roundCoord(Math.round(val / GRID) * GRID);
}

interface PlacedSymbolBlock {
  x: number;
  y: number;
  comp: PcbComponentMetadata;
}

function choosePaperSize(maxX: number, maxY: number): 'A3' | 'A2' | 'A1' | 'A0' {
  if (maxX <= 400 && maxY <= 280) return 'A3';
  if (maxX <= 575 && maxY <= 400) return 'A2';
  if (maxX <= 820 && maxY <= 575) return 'A1';
  return 'A0';
}

function emitSectionTitle(text: string, x: number, y: number, seed: string): string {
  return [
    `\t(text ${quoteStr(text)} (exclude_from_sim no) (at ${fmtNum(x)} ${fmtNum(y)} 0)`,
    '\t\t(effects (font (size 2.54 2.54) (bold yes)) (justify left bottom))',
    `\t\t(uuid ${quoteStr(uuidFromSeed(seed))})`,
    '\t)',
  ].join('\n');
}

function emitWire(x1: number, y1: number, x2: number, y2: number, seed: string): string {
  return [
    '\t(wire',
    `\t\t(pts (xy ${fmtNum(x1)} ${fmtNum(y1)}) (xy ${fmtNum(x2)} ${fmtNum(y2)}))`,
    '\t\t(stroke (width 0) (type default))',
    `\t\t(uuid ${quoteStr(uuidFromSeed(seed))})`,
    '\t)',
  ].join('\n');
}

function emitLabel(name: string, x: number, y: number, angle: number, seed: string): string {
  const justify = angle === 180 ? 'right bottom' : 'left bottom';
  return [
    `\t(label ${quoteStr(name)} (at ${fmtNum(x)} ${fmtNum(y)} ${angle}) (fields_autoplaced yes)`,
    `\t\t(effects (font (size 1.27 1.27)) (justify ${justify}))`,
    `\t\t(uuid ${quoteStr(uuidFromSeed(seed))})`,
    '\t)',
  ].join('\n');
}

function emitNoConnect(x: number, y: number, seed: string): string {
  return `\t(no_connect (at ${fmtNum(x)} ${fmtNum(y)}) (uuid ${quoteStr(uuidFromSeed(seed))}))`;
}

function emitSymbolInstance(params: {
  libId: string;
  ref: string;
  value: string;
  footprint: string;
  x: number;
  y: number;
  lcsc?: string;
  mpn?: string;
  inBom: boolean;
  onBoard: boolean;
  projectSlug: string;
  rootUuid: string;
  seedPrefix: string;
  isPower?: boolean;
}): string {
  const sym = getSymbolDef(params.libId);
  const symUuid = uuidFromSeed(`${params.seedPrefix}:sym`);
  const refY = roundCoord(params.y - sym.bodyBounds.maxY - 1.27);
  const valY = roundCoord(params.y - sym.bodyBounds.minY + 1.27);
  const refHide = params.isPower ? ' (hide yes)' : '';

  const lines: string[] = [
    `\t(symbol (lib_id ${quoteStr(params.libId)}) (at ${fmtNum(params.x)} ${fmtNum(params.y)} 0) (unit 1)`,
    '\t\t(exclude_from_sim no)',
    `\t\t(in_bom ${params.inBom ? 'yes' : 'no'})`,
    `\t\t(on_board ${params.onBoard ? 'yes' : 'no'})`,
    '\t\t(dnp no)',
    `\t\t(uuid ${quoteStr(symUuid)})`,
    `\t\t(property "Reference" ${quoteStr(params.ref)} (at ${fmtNum(params.x)} ${fmtNum(refY)} 0) (effects (font (size 1.27 1.27))${refHide}))`,
    `\t\t(property "Value" ${quoteStr(params.value)} (at ${fmtNum(params.x)} ${fmtNum(valY)} 0) (effects (font (size 1.27 1.27))))`,
    `\t\t(property "Footprint" ${quoteStr(params.footprint)} (at ${fmtNum(params.x)} ${fmtNum(params.y)} 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    `\t\t(property "Datasheet" ${quoteStr(sym.datasheet ?? '~')} (at ${fmtNum(params.x)} ${fmtNum(params.y)} 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
  ];

  if (params.lcsc) {
    lines.push(
      `\t\t(property "LCSC" ${quoteStr(params.lcsc)} (at ${fmtNum(params.x)} ${fmtNum(params.y)} 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
  }
  if (params.mpn) {
    lines.push(
      `\t\t(property "MPN" ${quoteStr(params.mpn)} (at ${fmtNum(params.x)} ${fmtNum(params.y)} 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
  }

  for (const pin of sym.pins) {
    lines.push(
      `\t\t(pin ${quoteStr(pin.number)} (uuid ${quoteStr(uuidFromSeed(`${params.seedPrefix}:pin:${pin.number}`))}))`,
    );
  }

  lines.push(
    '\t\t(instances',
    `\t\t\t(project ${quoteStr(params.projectSlug)}`,
    `\t\t\t\t(path ${quoteStr(`/${params.rootUuid}`)}`,
    `\t\t\t\t\t(reference ${quoteStr(params.ref)})`,
    '\t\t\t\t\t(unit 1)',
    '\t\t\t\t)',
    '\t\t\t)',
    '\t\t)',
    '\t)',
  );

  return lines.join('\n');
}

/**
 * Generates an authentic KiCad 8/9 `.kicad_sch` (version `20231120`) schematic with
 * embedded `lib_symbols`, organized functional blocks, `PWR_FLAG` power rail drivers,
 * pin-aligned wire stubs + labels, and `no_connect` markers on all unused pins.
 */
export function generateKicadSch(project: KeyboardProject, design: PcbDesign): string {
  const rootUuid = uuidFromSeed(`${project.slug}:sch:root`);
  const schematicComponents = design.components.filter((c) => !c.pcbOnly);

  // Track every lib_id actually instantiated so `lib_symbols` stays minimal and exact.
  const usedLibIds = new Set<string>();
  for (const comp of schematicComponents) {
    usedLibIds.add(comp.libId);
  }
  const activePowerRails = design.powerRails.filter((rail) => POWER_NET_TO_LIB[rail] !== undefined);
  if (activePowerRails.length > 0) {
    usedLibIds.add('power:PWR_FLAG');
  }
  for (const rail of activePowerRails) {
    const pwrLib = POWER_NET_TO_LIB[rail];
    if (pwrLib) {
      usedLibIds.add(pwrLib);
    }
  }

  // Group components cleanly into schematic sheet blocks.
  const byBlock = {
    mcu: schematicComponents.filter((c) => c.block === 'mcu'),
    matrix: schematicComponents.filter((c) => c.block === 'matrix'),
    power: schematicComponents.filter((c) => c.block === 'power'),
    peripherals: schematicComponents.filter((c) => c.block === 'peripherals'),
    rgb: schematicComponents.filter((c) => c.block === 'rgb'),
    sbc: schematicComponents.filter((c) => c.block === 'sbc'),
    mechanical: schematicComponents.filter((c) => c.block === 'mechanical'),
  };

  const bodyItems: string[] = [];
  let pwrCounter = 0;
  let flgCounter = 0;
  let maxX = 280;
  let maxY = 180;

  const trackMax = (x: number, y: number): void => {
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const nextPwrRef = (): string => {
    pwrCounter += 1;
    return `#PWR${String(pwrCounter).padStart(2, '0')}`;
  };
  const nextFlgRef = (): string => {
    flgCounter += 1;
    return `#FLG${String(flgCounter).padStart(2, '0')}`;
  };

  const placeSymbolAndWirePins = (item: PlacedSymbolBlock): void => {
    const { comp, x, y } = item;
    const sym = getSymbolDef(comp.libId);
    bodyItems.push(
      emitSymbolInstance({
        libId: comp.libId,
        ref: comp.ref,
        value: comp.value,
        footprint: comp.footprintName,
        x,
        y,
        ...(comp.lcsc ? { lcsc: comp.lcsc } : {}),
        ...(comp.mpn ? { mpn: comp.mpn } : {}),
        inBom: comp.inBom,
        onBoard: comp.onBoard,
        projectSlug: project.slug,
        rootUuid,
        seedPrefix: `${project.slug}:sch:${comp.ref}`,
      }),
    );

    trackMax(x + sym.bodyBounds.maxX + 20, y - sym.bodyBounds.minY + 20);

    // Track per-side power pin counts to stagger stub lengths for clean spacing.
    let leftPwrIdx = 0;
    let rightPwrIdx = 0;

    for (const pin of sym.pins) {
      const pt = symbolPinToSheetPoint(x, y, pin.x, pin.y, 0);
      const netName = comp.pinNets[pin.number] ?? '';
      if (netName === '') {
        bodyItems.push(
          emitNoConnect(pt.x, pt.y, `${project.slug}:sch:nc:${comp.ref}:${pin.number}`),
        );
        continue;
      }

      const out = pinOutwardUnitVector(pin.angle, 0);
      const pwrLib = POWER_NET_TO_LIB[netName];
      const baseStub = pwrLib ? 5.08 : 7.62;
      const stagger = pwrLib
        ? out.x < 0
          ? (leftPwrIdx++ % 2) * 2.54
          : out.x > 0
            ? (rightPwrIdx++ % 2) * 2.54
            : 0
        : 0;
      const stubLen = baseStub + stagger;
      const endX = roundCoord(pt.x + out.x * stubLen);
      const endY = roundCoord(pt.y + out.y * stubLen);

      bodyItems.push(
        emitWire(pt.x, pt.y, endX, endY, `${project.slug}:sch:wire:${comp.ref}:${pin.number}`),
      );
      trackMax(endX + 18, endY + 12);

      if (pwrLib) {
        const pwrRef = nextPwrRef();
        usedLibIds.add(pwrLib);
        bodyItems.push(
          emitSymbolInstance({
            libId: pwrLib,
            ref: pwrRef,
            value: netName,
            footprint: '',
            x: endX,
            y: endY,
            inBom: false,
            onBoard: false,
            projectSlug: project.slug,
            rootUuid,
            seedPrefix: `${project.slug}:sch:pwr:${pwrRef}`,
            isPower: true,
          }),
        );
      } else {
        const labelAngle = out.x < 0 ? 180 : 0;
        bodyItems.push(
          emitLabel(
            netName,
            endX,
            endY,
            labelAngle,
            `${project.slug}:sch:lbl:${comp.ref}:${pin.number}`,
          ),
        );
      }
    }
  };

  // Helper placing a list of components in a tidy grid inside a titled section.
  const placeSectionGrid = (params: {
    title: string;
    items: readonly PcbComponentMetadata[];
    startX: number;
    startY: number;
    columns: number;
    colStep: number;
    rowStep: number;
    seed: string;
  }): number => {
    if (params.items.length === 0) return params.startY;
    bodyItems.push(
      emitSectionTitle(params.title, params.startX - 15.24, params.startY - 12.7, params.seed),
    );
    let maxRowBottom = params.startY;
    params.items.forEach((comp, idx) => {
      const col = idx % params.columns;
      const row = Math.floor(idx / params.columns);
      const sx = snapGrid(params.startX + col * params.colStep);
      const sy = snapGrid(params.startY + row * params.rowStep);
      placeSymbolAndWirePins({ x: sx, y: sy, comp });
      const sym = getSymbolDef(comp.libId);
      const bottom = sy - sym.bodyBounds.minY;
      if (bottom > maxRowBottom) maxRowBottom = bottom;
    });
    return snapGrid(maxRowBottom + 27.94);
  };

  // --- Section 1: Power Rail Drivers (PWR_FLAG) ---
  let cursorY = 30.48;
  if (activePowerRails.length > 0) {
    bodyItems.push(
      emitSectionTitle(
        'POWER RAILS & ERC PWR_FLAG DRIVERS',
        25.4,
        cursorY - 10.16,
        `${project.slug}:sch:sec:pwrflag`,
      ),
    );
    activePowerRails.forEach((rail, idx) => {
      const pwrLib = POWER_NET_TO_LIB[rail];
      if (!pwrLib) return;
      const px = snapGrid(35.56 + idx * 20.32);
      const py = snapGrid(cursorY + 5.08);
      const wireEndY = snapGrid(py + (rail === 'GND' ? 5.08 : -5.08));

      const flgRef = nextFlgRef();
      const pwrRef = nextPwrRef();
      bodyItems.push(
        emitSymbolInstance({
          libId: 'power:PWR_FLAG',
          ref: flgRef,
          value: 'PWR_FLAG',
          footprint: '',
          x: px,
          y: py,
          inBom: false,
          onBoard: false,
          projectSlug: project.slug,
          rootUuid,
          seedPrefix: `${project.slug}:sch:flg:${flgRef}`,
          isPower: true,
        }),
      );
      bodyItems.push(emitWire(px, py, px, wireEndY, `${project.slug}:sch:flgwire:${rail}`));
      bodyItems.push(
        emitSymbolInstance({
          libId: pwrLib,
          ref: pwrRef,
          value: rail,
          footprint: '',
          x: px,
          y: wireEndY,
          inBom: false,
          onBoard: false,
          projectSlug: project.slug,
          rootUuid,
          seedPrefix: `${project.slug}:sch:flgpwr:${pwrRef}`,
          isPower: true,
        }),
      );
      trackMax(px + 20, Math.max(py, wireEndY) + 15);
    });
    cursorY = snapGrid(cursorY + 25.4);
  }

  // --- Section 2: MCU Controller ---
  cursorY = placeSectionGrid({
    title: 'MCU CONTROLLER',
    items: byBlock.mcu,
    startX: 60.96,
    startY: cursorY + 20.32,
    columns: 1,
    colStep: 60.96,
    rowStep: 50.8,
    seed: `${project.slug}:sch:sec:mcu`,
  });

  // --- Section 3: Power / Charging / BMS ---
  cursorY = placeSectionGrid({
    title: 'POWER / CHARGING / BMS',
    items: byBlock.power,
    startX: 45.72,
    startY: cursorY + 12.7,
    columns: 4,
    colStep: 55.88,
    rowStep: 30.48,
    seed: `${project.slug}:sch:sec:power`,
  });

  // --- Section 4: Peripherals ---
  cursorY = placeSectionGrid({
    title: 'PERIPHERALS (ENCODERS / DISPLAY / POINTER / RESET)',
    items: byBlock.peripherals,
    startX: 45.72,
    startY: cursorY + 12.7,
    columns: 4,
    colStep: 55.88,
    rowStep: 33.02,
    seed: `${project.slug}:sch:sec:peripherals`,
  });

  // --- Section 5: SBC Link ---
  cursorY = placeSectionGrid({
    title: 'SBC INTERCONNECT',
    items: byBlock.sbc,
    startX: 45.72,
    startY: cursorY + 12.7,
    columns: 3,
    colStep: 55.88,
    rowStep: 30.48,
    seed: `${project.slug}:sch:sec:sbc`,
  });

  // --- Section 6: Mechanical (Mounting Holes) ---
  cursorY = placeSectionGrid({
    title: 'MECHANICAL (MOUNTING HOLES)',
    items: byBlock.mechanical,
    startX: 45.72,
    startY: cursorY + 12.7,
    columns: 8,
    colStep: 20.32,
    rowStep: 20.32,
    seed: `${project.slug}:sch:sec:mech`,
  });

  // --- Section 7: Switch Matrix (Switches + Diodes paired neatly in right column) ---
  const matrixStartX = 289.56;
  let rightY = 40.64;
  if (byBlock.matrix.length > 0) {
    bodyItems.push(
      emitSectionTitle(
        `SWITCH MATRIX (${design.stats.switchCount} KEYS)`,
        matrixStartX - 15.24,
        rightY - 12.7,
        `${project.slug}:sch:sec:matrix`,
      ),
    );
    const matrixCols = 6;
    const matrixColStep = 43.18;
    const matrixRowStep = 20.32;
    let maxMatrixBottom = rightY;
    byBlock.matrix.forEach((comp, idx) => {
      const col = idx % matrixCols;
      const row = Math.floor(idx / matrixCols);
      const sx = snapGrid(matrixStartX + col * matrixColStep);
      const sy = snapGrid(rightY + row * matrixRowStep);
      placeSymbolAndWirePins({ x: sx, y: sy, comp });
      const sym = getSymbolDef(comp.libId);
      const bottom = sy - sym.bodyBounds.minY;
      if (bottom > maxMatrixBottom) maxMatrixBottom = bottom;
    });
    rightY = snapGrid(maxMatrixBottom + 27.94);
  }

  // --- Section 8: RGB LED Chain ---
  if (byBlock.rgb.length > 0) {
    placeSectionGrid({
      title: `RGB LED CHAIN (${design.stats.ledCount} LEDS)`,
      items: byBlock.rgb,
      startX: matrixStartX,
      startY: rightY,
      columns: 5,
      colStep: 48.26,
      rowStep: 25.4,
      seed: `${project.slug}:sch:sec:rgb`,
    });
  }

  const paper = choosePaperSize(maxX, maxY);

  const libSymbolEntries = [...usedLibIds]
    .sort()
    .map((id) => emitLibSymbolSExpr(getSymbolDef(id)))
    .join('\n');

  const lines: string[] = [
    '(kicad_sch',
    '\t(version 20231120)',
    '\t(generator "keyforge-studio")',
    '\t(generator_version "0.1.0")',
    `\t(uuid ${quoteStr(rootUuid)})`,
    `\t(paper ${quoteStr(paper)})`,
    '\t(title_block',
    `\t\t(title ${quoteStr(project.name)})`,
    `\t\t(comment 1 ${quoteStr(`Controller: ${design.hardwarePlan.controller.name}`)})`,
    `\t\t(comment 2 ${quoteStr(`Matrix: ${design.hardwarePlan.matrix.rows}x${design.hardwarePlan.matrix.cols} (${design.hardwarePlan.matrix.topology}, ${project.hardware.matrixDirection})`)})`,
    '\t)',
    '\t(lib_symbols',
    libSymbolEntries,
    '\t)',
    ...bodyItems,
    '\t(sheet_instances',
    '\t\t(path "/"',
    '\t\t\t(page "1")',
    '\t\t)',
    '\t)',
    ')',
    '',
  ];

  return lines.join('\n');
}
