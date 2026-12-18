import { type ControllerId, getControllerSpec } from '@keyforge/core-model';
import type { PcbBoundsMm, PcbPadShape, PcbPadType } from '../types.js';
import { getControllerPinNumber, roundCoord } from './pin-utils.js';

export interface FootprintPadDef {
  /** Electrical pad number matching symbol pin number; empty string "" for mechanical-only holes. */
  number: string;
  type: PcbPadType;
  shape: PcbPadShape;
  x: number;
  y: number;
  width: number;
  height: number;
  drill?: number;
  roundrectRratio?: number;
  rotationDeg?: number;
  layers: string[];
}

export interface FootprintLineDef {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: 'F.SilkS' | 'F.CrtYd' | 'F.Fab';
  width: number;
}

export interface FootprintDef {
  name: string;
  description: string;
  defaultSide: 'F.Cu' | 'B.Cu';
  lcsc?: string;
  mpn?: string;
  /** Local courtyard bounding box (mm, Y-down). */
  courtyard: PcbBoundsMm;
  pads: FootprintPadDef[];
  lines: FootprintLineDef[];
  isThroughHole?: boolean;
  isMechanicalOnly?: boolean;
}

function rectLines(
  b: PcbBoundsMm,
  layer: 'F.SilkS' | 'F.CrtYd' | 'F.Fab',
  width: number,
): FootprintLineDef[] {
  return [
    { x1: b.minX, y1: b.minY, x2: b.maxX, y2: b.minY, layer, width },
    { x1: b.maxX, y1: b.minY, x2: b.maxX, y2: b.maxY, layer, width },
    { x1: b.maxX, y1: b.maxY, x2: b.minX, y2: b.maxY, layer, width },
    { x1: b.minX, y1: b.maxY, x2: b.minX, y2: b.minY, layer, width },
  ];
}

function makeControllerFootprint(
  controllerId: ControllerId,
  name: string,
  mpn: string,
): FootprintDef {
  const spec = getControllerSpec(controllerId);
  const half = spec.pinCount / 2;
  const pitch = 2.54;
  const rowHalfSpacing = 7.62;
  const bodyHalfW = roundCoord(spec.widthMm / 2);
  const bodyHalfH = roundCoord(spec.lengthMm / 2);
  const topYOffset = -roundCoord(((half - 1) / 2) * pitch);

  const pads: FootprintPadDef[] = spec.pins.map((pin) => {
    const num = getControllerPinNumber(spec, pin.side, pin.position);
    const x = pin.side === 'left' ? -rowHalfSpacing : rowHalfSpacing;
    const y = roundCoord(topYOffset + (pin.position - 1) * pitch);
    return {
      number: num,
      type: 'thru_hole',
      shape: num === '1' ? 'rect' : 'circle',
      x,
      y,
      width: 1.7,
      height: 1.7,
      drill: 1.0,
      layers: ['*.Cu', '*.Mask'],
    };
  });

  const courtyard: PcbBoundsMm = {
    minX: -Math.max(bodyHalfW + 0.5, rowHalfSpacing + 1.4),
    minY: -(bodyHalfH + 0.5),
    maxX: Math.max(bodyHalfW + 0.5, rowHalfSpacing + 1.4),
    maxY: bodyHalfH + 0.5,
  };
  const silk: PcbBoundsMm = {
    minX: -bodyHalfW,
    minY: -bodyHalfH,
    maxX: bodyHalfW,
    maxY: bodyHalfH,
  };

  return {
    name,
    description: `${spec.name} (${spec.pinCount}-pin 2.54 mm dual-row footprint, USB-C facing -Y)`,
    defaultSide: 'F.Cu',
    mpn,
    courtyard,
    pads,
    lines: [...rectLines(silk, 'F.SilkS', 0.12), ...rectLines(courtyard, 'F.CrtYd', 0.05)],
    isThroughHole: true,
  };
}

function makeStabilizerFootprint(sizeLabel: string, wireOffsetMm: number): FootprintDef {
  // Exact Cherry PCB-mount stabilizer hole positions (ref: Cherry MX datasheet / ai03 library):
  // - Small screw/peg hole (top / north, -Y): Ø3.05 mm at y = -6.985 mm
  // - Large snap-in clip hole (bottom / south, +Y): Ø3.9878 mm at y = +8.255 mm
  // Symmetric around x = 0 at ±wireOffsetMm.
  const pads: FootprintPadDef[] = [
    {
      number: '',
      type: 'np_thru_hole',
      shape: 'circle',
      x: -wireOffsetMm,
      y: -6.985,
      width: 3.05,
      height: 3.05,
      drill: 3.05,
      layers: ['*.Cu', '*.Mask'],
    },
    {
      number: '',
      type: 'np_thru_hole',
      shape: 'circle',
      x: wireOffsetMm,
      y: -6.985,
      width: 3.05,
      height: 3.05,
      drill: 3.05,
      layers: ['*.Cu', '*.Mask'],
    },
    {
      number: '',
      type: 'np_thru_hole',
      shape: 'circle',
      x: -wireOffsetMm,
      y: 8.255,
      width: 3.9878,
      height: 3.9878,
      drill: 3.9878,
      layers: ['*.Cu', '*.Mask'],
    },
    {
      number: '',
      type: 'np_thru_hole',
      shape: 'circle',
      x: wireOffsetMm,
      y: 8.255,
      width: 3.9878,
      height: 3.9878,
      drill: 3.9878,
      layers: ['*.Cu', '*.Mask'],
    },
  ];
  const courtyard: PcbBoundsMm = {
    minX: -(wireOffsetMm + 3.5),
    minY: -9.5,
    maxX: wireOffsetMm + 3.5,
    maxY: 11.0,
  };
  return {
    name: `KeyForge:Stabilizer_Cherry_PCB_${sizeLabel}`,
    description: `Cherry PCB-mount ${sizeLabel} stabilizer NPTH mounting holes (±${wireOffsetMm} mm)`,
    defaultSide: 'F.Cu',
    courtyard,
    pads,
    lines: rectLines(courtyard, 'F.CrtYd', 0.05),
    isMechanicalOnly: true,
  };
}

function makeHeaderFootprint(
  name: string,
  description: string,
  pinCount: number,
  pitchMm: number,
  mpn: string,
  lcsc?: string,
): FootprintDef {
  const startX = -((pinCount - 1) / 2) * pitchMm;
  const pads: FootprintPadDef[] = [];
  for (let i = 0; i < pinCount; i++) {
    pads.push({
      number: String(i + 1),
      type: 'thru_hole',
      shape: i === 0 ? 'rect' : 'circle',
      x: roundCoord(startX + i * pitchMm),
      y: 0,
      width: 1.7,
      height: 1.7,
      drill: 1.0,
      layers: ['*.Cu', '*.Mask'],
    });
  }
  const halfW = roundCoord((pinCount * pitchMm) / 2);
  const silk: PcbBoundsMm = { minX: -halfW, minY: -1.27, maxX: halfW, maxY: 1.27 };
  const courtyard: PcbBoundsMm = {
    minX: roundCoord(-halfW - 0.5),
    minY: -1.8,
    maxX: roundCoord(halfW + 0.5),
    maxY: 1.8,
  };
  return {
    name,
    description,
    defaultSide: 'F.Cu',
    ...(lcsc ? { lcsc } : {}),
    mpn,
    courtyard,
    pads,
    lines: [...rectLines(silk, 'F.SilkS', 0.12), ...rectLines(courtyard, 'F.CrtYd', 0.05)],
    isThroughHole: true,
  };
}

function makeFfcFootprint(name: string, pinCount: number, lcsc: string, mpn: string): FootprintDef {
  const pitch = 0.5;
  const startX = -((pinCount - 1) / 2) * pitch;
  const pads: FootprintPadDef[] = [];
  for (let i = 0; i < pinCount; i++) {
    pads.push({
      number: String(i + 1),
      type: 'smd',
      shape: 'roundrect',
      x: roundCoord(startX + i * pitch),
      y: -1.85,
      width: 0.3,
      height: 1.2,
      roundrectRratio: 0.25,
      layers: ['F.Cu', 'F.Paste', 'F.Mask'],
    });
  }
  const halfW = roundCoord((pinCount * pitch) / 2 + 2.2);
  const silk: PcbBoundsMm = { minX: -halfW, minY: -1.4, maxX: halfW, maxY: 2.2 };
  const courtyard: PcbBoundsMm = { minX: -halfW - 0.5, minY: -2.8, maxX: halfW + 0.5, maxY: 2.8 };
  return {
    name,
    description: `${pinCount}-pin 0.5mm pitch bottom-contact FFC/FPC SMD connector`,
    defaultSide: 'B.Cu',
    lcsc,
    mpn,
    courtyard,
    pads,
    lines: [...rectLines(silk, 'F.SilkS', 0.12), ...rectLines(courtyard, 'F.CrtYd', 0.05)],
  };
}

function makeMountingHoleFootprint(name: string, drillMm: number, padMm: number): FootprintDef {
  const r = roundCoord(padMm / 2 + 0.5);
  const courtyard: PcbBoundsMm = { minX: -r, minY: -r, maxX: r, maxY: r };
  return {
    name,
    description: `NPTH mounting hole drill Ø${drillMm} mm`,
    defaultSide: 'F.Cu',
    courtyard,
    pads: [
      {
        number: '1',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: 0,
        width: padMm,
        height: padMm,
        drill: drillMm,
        layers: ['*.Cu', '*.Mask'],
      },
    ],
    lines: rectLines(courtyard, 'F.CrtYd', 0.05),
    isMechanicalOnly: true,
  };
}

function makeTwoPinSmd0603(
  name: string,
  description: string,
  lcsc: string,
  mpn: string,
): FootprintDef {
  const silk: PcbBoundsMm = { minX: -1.5, minY: -0.75, maxX: 1.5, maxY: 0.75 };
  const courtyard: PcbBoundsMm = { minX: -1.65, minY: -0.95, maxX: 1.65, maxY: 0.95 };
  return {
    name,
    description,
    defaultSide: 'B.Cu',
    lcsc,
    mpn,
    courtyard,
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -0.8,
        y: 0,
        width: 0.9,
        height: 0.95,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 0.8,
        y: 0,
        width: 0.9,
        height: 0.95,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [...rectLines(silk, 'F.SilkS', 0.12), ...rectLines(courtyard, 'F.CrtYd', 0.05)],
  };
}

function makeAddressableLedFootprint(
  name: string,
  description: string,
  lcsc: string,
  mpn: string,
  halfW: number,
  halfH: number,
  padX: number,
  padY: number,
  padW: number,
  padH: number,
): FootprintDef {
  const courtyard: PcbBoundsMm = {
    minX: roundCoord(-Math.max(halfW, padX + padW / 2) - 0.35),
    minY: roundCoord(-Math.max(halfH, padY + padH / 2) - 0.35),
    maxX: roundCoord(Math.max(halfW, padX + padW / 2) + 0.35),
    maxY: roundCoord(Math.max(halfH, padY + padH / 2) + 0.35),
  };
  const silk: PcbBoundsMm = { minX: -halfW, minY: -halfH, maxX: halfW, maxY: halfH };
  return {
    name,
    description,
    defaultSide: 'B.Cu',
    lcsc,
    mpn,
    courtyard,
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -padX,
        y: -padY,
        width: padW,
        height: padH,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -padX,
        y: padY,
        width: padW,
        height: padH,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: padX,
        y: padY,
        width: padW,
        height: padH,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '4',
        type: 'smd',
        shape: 'roundrect',
        x: padX,
        y: -padY,
        width: padW,
        height: padH,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [...rectLines(silk, 'F.SilkS', 0.12), ...rectLines(courtyard, 'F.CrtYd', 0.05)],
  };
}

export const FOOTPRINT_LIBRARY: readonly FootprintDef[] = [
  // Switches (MX / Choc v1 Solder & Hotswap)
  {
    name: 'KeyForge:SW_MX_Solder',
    description: 'Cherry MX 5-pin PCB-mount solder switch footprint',
    defaultSide: 'F.Cu',
    courtyard: { minX: -7.5, minY: -7.5, maxX: 7.5, maxY: 7.5 },
    pads: [
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: 0,
        width: 4.0,
        height: 4.0,
        drill: 4.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -5.08,
        y: 0,
        width: 1.7,
        height: 1.7,
        drill: 1.7,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 5.08,
        y: 0,
        width: 1.7,
        height: 1.7,
        drill: 1.7,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '1',
        type: 'thru_hole',
        shape: 'circle',
        x: -3.81,
        y: -2.54,
        width: 2.5,
        height: 2.5,
        drill: 1.5,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '2',
        type: 'thru_hole',
        shape: 'circle',
        x: 2.54,
        y: -5.08,
        width: 2.5,
        height: 2.5,
        drill: 1.5,
        layers: ['*.Cu', '*.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -7, minY: -7, maxX: 7, maxY: 7 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -7.5, minY: -7.5, maxX: 7.5, maxY: 7.5 }, 'F.CrtYd', 0.05),
    ],
    isThroughHole: true,
  },
  {
    name: 'KeyForge:SW_MX_Hotswap',
    description: 'Kailh MX Hotswap socket (CPG151101S11) mounted on B.Cu',
    defaultSide: 'F.Cu',
    lcsc: 'C2803347',
    mpn: 'CPG151101S11',
    courtyard: { minX: -8.6, minY: -7.5, maxX: 7.5, maxY: 7.5 },
    pads: [
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: 0,
        width: 4.0,
        height: 4.0,
        drill: 4.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -5.08,
        y: 0,
        width: 1.7,
        height: 1.7,
        drill: 1.7,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 5.08,
        y: 0,
        width: 1.7,
        height: 1.7,
        drill: 1.7,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -3.81,
        y: -2.54,
        width: 3.0,
        height: 3.0,
        drill: 3.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 2.54,
        y: -5.08,
        width: 3.0,
        height: 3.0,
        drill: 3.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -7.085,
        y: -2.54,
        width: 2.55,
        height: 2.5,
        roundrectRratio: 0.15,
        layers: ['B.Cu', 'B.Paste', 'B.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 5.84,
        y: -5.08,
        width: 2.55,
        height: 2.5,
        roundrectRratio: 0.15,
        layers: ['B.Cu', 'B.Paste', 'B.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -7, minY: -7, maxX: 7, maxY: 7 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -8.6, minY: -7.5, maxX: 7.5, maxY: 7.5 }, 'F.CrtYd', 0.05),
    ],
  },
  {
    name: 'KeyForge:SW_Choc_v1_Solder',
    description: 'Kailh Choc v1 (PG1350) low-profile solder switch footprint',
    defaultSide: 'F.Cu',
    courtyard: { minX: -7.8, minY: -7.8, maxX: 7.8, maxY: 7.8 },
    pads: [
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: 0,
        width: 3.4,
        height: 3.4,
        drill: 3.4,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -5.5,
        y: 0,
        width: 1.9,
        height: 1.9,
        drill: 1.9,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 5.5,
        y: 0,
        width: 1.9,
        height: 1.9,
        drill: 1.9,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '1',
        type: 'thru_hole',
        shape: 'circle',
        x: 0,
        y: -5.9,
        width: 2.2,
        height: 2.2,
        drill: 1.2,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '2',
        type: 'thru_hole',
        shape: 'circle',
        x: -5.0,
        y: -3.8,
        width: 2.2,
        height: 2.2,
        drill: 1.2,
        layers: ['*.Cu', '*.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -7.5, minY: -7.5, maxX: 7.5, maxY: 7.5 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -7.8, minY: -7.8, maxX: 7.8, maxY: 7.8 }, 'F.CrtYd', 0.05),
    ],
    isThroughHole: true,
  },
  {
    name: 'KeyForge:SW_Choc_v1_Hotswap',
    description: 'Kailh Choc v1 Hotswap socket (CPG135001S30) mounted on B.Cu',
    defaultSide: 'F.Cu',
    lcsc: 'C5184526',
    mpn: 'CPG135001S30',
    courtyard: { minX: -9.8, minY: -7.8, maxX: 7.8, maxY: 7.8 },
    pads: [
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: 0,
        width: 3.4,
        height: 3.4,
        drill: 3.4,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -5.5,
        y: 0,
        width: 1.9,
        height: 1.9,
        drill: 1.9,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 5.5,
        y: 0,
        width: 1.9,
        height: 1.9,
        drill: 1.9,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 0,
        y: -5.9,
        width: 3.0,
        height: 3.0,
        drill: 3.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -5.0,
        y: -3.8,
        width: 3.0,
        height: 3.0,
        drill: 3.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: 3.275,
        y: -5.95,
        width: 2.55,
        height: 2.5,
        roundrectRratio: 0.15,
        layers: ['B.Cu', 'B.Paste', 'B.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -8.275,
        y: -3.75,
        width: 2.55,
        height: 2.5,
        roundrectRratio: 0.15,
        layers: ['B.Cu', 'B.Paste', 'B.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -7.5, minY: -7.5, maxX: 7.5, maxY: 7.5 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -9.8, minY: -7.8, maxX: 7.8, maxY: 7.8 }, 'F.CrtYd', 0.05),
    ],
  },

  // Stabilizers (Cherry PCB-mount)
  makeStabilizerFootprint('2u', 11.938),
  makeStabilizerFootprint('6u', 38.1),
  makeStabilizerFootprint('6.25u', 50.0),
  makeStabilizerFootprint('7u', 57.15),

  // Diodes (1=K cathode, 2=A anode)
  {
    name: 'KeyForge:D_SOD-123',
    description: 'SOD-123 SMD switching diode (1=K cathode band on -X)',
    defaultSide: 'B.Cu',
    lcsc: 'C81598',
    mpn: '1N4148W',
    courtyard: { minX: -2.4, minY: -1.15, maxX: 2.4, maxY: 1.15 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -1.65,
        y: 0,
        width: 1.0,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 1.65,
        y: 0,
        width: 1.0,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -1.4, minY: -0.9, maxX: 1.4, maxY: 0.9 }, 'F.SilkS', 0.12),
      { x1: -2.3, y1: -0.9, x2: -2.3, y2: 0.9, layer: 'F.SilkS', width: 0.2 },
      ...rectLines({ minX: -2.4, minY: -1.15, maxX: 2.4, maxY: 1.15 }, 'F.CrtYd', 0.05),
    ],
  },
  {
    name: 'KeyForge:D_DO-35_P7.62mm',
    description: 'Axial DO-35 through-hole diode 7.62 mm pitch (1=K cathode)',
    defaultSide: 'F.Cu',
    lcsc: 'C25794',
    mpn: '1N4148',
    courtyard: { minX: -4.9, minY: -1.35, maxX: 4.9, maxY: 1.35 },
    pads: [
      {
        number: '1',
        type: 'thru_hole',
        shape: 'rect',
        x: -3.81,
        y: 0,
        width: 1.6,
        height: 1.6,
        drill: 0.8,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '2',
        type: 'thru_hole',
        shape: 'circle',
        x: 3.81,
        y: 0,
        width: 1.6,
        height: 1.6,
        drill: 0.8,
        layers: ['*.Cu', '*.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -2.1, minY: -1.0, maxX: 2.1, maxY: 1.0 }, 'F.SilkS', 0.12),
      { x1: -1.3, y1: -1.0, x2: -1.3, y2: 1.0, layer: 'F.SilkS', width: 0.2 },
      ...rectLines({ minX: -4.9, minY: -1.35, maxX: 4.9, maxY: 1.35 }, 'F.CrtYd', 0.05),
    ],
    isThroughHole: true,
  },

  // Controllers (derived directly from controllers.ts)
  makeControllerFootprint(
    'promicro-rp2040',
    'KeyForge:Controller_ProMicro_RP2040',
    'PRO-MICRO-RP2040',
  ),
  makeControllerFootprint('nicenano-v2', 'KeyForge:Controller_NiceNano_v2', 'NICE-NANO-V2'),
  makeControllerFootprint('xiao-nrf52840', 'KeyForge:Controller_Seeed_XIAO', 'SEEED-XIAO-14P'),

  // Power / Charging / BMS ICs & Modules
  {
    name: 'KeyForge:IC_MCP73831_SOT23-5',
    description: 'SOT-23-5 LiPo linear charge controller',
    defaultSide: 'B.Cu',
    lcsc: 'C424093',
    mpn: 'MCP73831T-2ACI/OT',
    courtyard: { minX: -2.0, minY: -1.8, maxX: 2.0, maxY: 1.8 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -1.15,
        y: -0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -1.15,
        y: 0,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: -1.15,
        y: 0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '4',
        type: 'smd',
        shape: 'roundrect',
        x: 1.15,
        y: 0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '5',
        type: 'smd',
        shape: 'roundrect',
        x: 1.15,
        y: -0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -0.85, minY: -1.5, maxX: 0.85, maxY: 1.5 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -2.0, minY: -1.8, maxX: 2.0, maxY: 1.8 }, 'F.CrtYd', 0.05),
    ],
  },
  {
    name: 'KeyForge:IC_DW01A_SOT23-6',
    description: 'SOT-23-6 1-cell battery protection IC',
    defaultSide: 'B.Cu',
    lcsc: 'C351410',
    mpn: 'DW01A',
    courtyard: { minX: -2.0, minY: -1.8, maxX: 2.0, maxY: 1.8 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -1.15,
        y: -0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -1.15,
        y: 0,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: -1.15,
        y: 0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '4',
        type: 'smd',
        shape: 'roundrect',
        x: 1.15,
        y: 0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '5',
        type: 'smd',
        shape: 'roundrect',
        x: 1.15,
        y: 0,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '6',
        type: 'smd',
        shape: 'roundrect',
        x: 1.15,
        y: -0.95,
        width: 1.1,
        height: 0.6,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -0.85, minY: -1.5, maxX: 0.85, maxY: 1.5 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -2.0, minY: -1.8, maxX: 2.0, maxY: 1.8 }, 'F.CrtYd', 0.05),
    ],
  },
  {
    name: 'KeyForge:IC_FS8205A_TSSOP-8',
    description: 'TSSOP-8 dual N-channel MOSFET for LiPo BMS',
    defaultSide: 'B.Cu',
    lcsc: 'C16052',
    mpn: 'FS8205A',
    courtyard: { minX: -3.7, minY: -2.0, maxX: 3.7, maxY: 2.0 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -2.8,
        y: -0.975,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -2.8,
        y: -0.325,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: -2.8,
        y: 0.325,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '4',
        type: 'smd',
        shape: 'roundrect',
        x: -2.8,
        y: 0.975,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '5',
        type: 'smd',
        shape: 'roundrect',
        x: 2.8,
        y: 0.975,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '6',
        type: 'smd',
        shape: 'roundrect',
        x: 2.8,
        y: 0.325,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '7',
        type: 'smd',
        shape: 'roundrect',
        x: 2.8,
        y: -0.325,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '8',
        type: 'smd',
        shape: 'roundrect',
        x: 2.8,
        y: -0.975,
        width: 1.4,
        height: 0.4,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -2.2, minY: -1.55, maxX: 2.2, maxY: 1.55 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -3.7, minY: -2.0, maxX: 3.7, maxY: 2.0 }, 'F.CrtYd', 0.05),
    ],
  },
  {
    name: 'KeyForge:IC_MAX17048_DFN-8',
    description: 'DFN-8 (2x2mm) I2C fuel gauge IC',
    defaultSide: 'B.Cu',
    lcsc: 'C2682616',
    mpn: 'MAX17048G+T10',
    courtyard: { minX: -1.8, minY: -1.5, maxX: 1.8, maxY: 1.5 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -1.0,
        y: -0.75,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -1.0,
        y: -0.25,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: -1.0,
        y: 0.25,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '4',
        type: 'smd',
        shape: 'roundrect',
        x: -1.0,
        y: 0.75,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '5',
        type: 'smd',
        shape: 'roundrect',
        x: 1.0,
        y: 0.75,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '6',
        type: 'smd',
        shape: 'roundrect',
        x: 1.0,
        y: 0.25,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '7',
        type: 'smd',
        shape: 'roundrect',
        x: 1.0,
        y: -0.25,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '8',
        type: 'smd',
        shape: 'roundrect',
        x: 1.0,
        y: -0.75,
        width: 0.7,
        height: 0.28,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -1.0, minY: -1.0, maxX: 1.0, maxY: 1.0 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -1.8, minY: -1.5, maxX: 1.8, maxY: 1.5 }, 'F.CrtYd', 0.05),
    ],
  },
  makeHeaderFootprint(
    'KeyForge:Module_TP4056',
    'TP4056 USB-C 1A charger breakout header (6-pin)',
    6,
    2.54,
    'TP4056-USB-C',
  ),
  makeHeaderFootprint(
    'KeyForge:Module_BQ24074',
    'BQ24074 power-path charger breakout header (6-pin)',
    6,
    2.54,
    'BQ24074RGTR',
  ),
  makeHeaderFootprint(
    'KeyForge:Module_UPS_5V_3A',
    '5V 3A SBC UPS boost/charger interconnect header (4-pin)',
    4,
    2.54,
    'UPS-5V-3A',
  ),

  // Battery connectors & SPDT switch
  makeHeaderFootprint(
    'KeyForge:Conn_JST_PH_2Pin',
    'JST-PH 2.0mm 2-pin battery connector',
    2,
    2.0,
    'S2B-PH-K-S',
    'C295747',
  ),
  {
    name: 'KeyForge:Conn_JST_SH_2Pin',
    description: 'JST-SH 1.0mm 2-pin SMD battery connector',
    defaultSide: 'B.Cu',
    lcsc: 'C160402',
    mpn: 'SM02B-SRSS-TB',
    courtyard: { minX: -2.9, minY: -2.2, maxX: 2.9, maxY: 2.4 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -0.5,
        y: -1.55,
        width: 0.6,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 0.5,
        y: -1.55,
        width: 0.6,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -2.2, minY: -1.5, maxX: 2.2, maxY: 1.9 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -2.9, minY: -2.2, maxX: 2.9, maxY: 2.4 }, 'F.CrtYd', 0.05),
    ],
  },
  {
    name: 'KeyForge:SolderPads_Batt_2Pin',
    description: 'Direct-solder 2-pad battery connection',
    defaultSide: 'B.Cu',
    courtyard: { minX: -3.2, minY: -1.8, maxX: 3.2, maxY: 1.8 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -1.8,
        y: 0,
        width: 2.2,
        height: 2.6,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 1.8,
        y: 0,
        width: 2.2,
        height: 2.6,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: rectLines({ minX: -3.2, minY: -1.8, maxX: 3.2, maxY: 1.8 }, 'F.CrtYd', 0.05),
  },
  {
    name: 'KeyForge:SW_SPDT_Slide',
    description: 'MSK-12C02 sub-miniature SPDT slide power switch',
    defaultSide: 'B.Cu',
    lcsc: 'C431540',
    mpn: 'MSK-12C02',
    courtyard: { minX: -4.2, minY: -2.3, maxX: 4.2, maxY: 2.3 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -2.25,
        y: -1.4,
        width: 0.9,
        height: 1.4,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 0.75,
        y: -1.4,
        width: 0.9,
        height: 1.4,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: 2.25,
        y: -1.4,
        width: 0.9,
        height: 1.4,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -3.35, minY: -1.3, maxX: 3.35, maxY: 1.3 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -4.2, minY: -2.3, maxX: 4.2, maxY: 2.3 }, 'F.CrtYd', 0.05),
    ],
  },

  // SMD 0603 Passives
  makeTwoPinSmd0603('KeyForge:R_0603', 'SMD 0603 Resistor', 'C25900', '0603WAF4701T5E'),
  makeTwoPinSmd0603('KeyForge:C_0603', 'SMD 0603 Ceramic Capacitor', 'C15849', 'CL10B104KB8NNNC'),
  makeTwoPinSmd0603('KeyForge:LED_0603', 'SMD 0603 Status LED (1=K, 2=A)', 'C2286', 'KT-0603R'),

  // Peripherals
  {
    name: 'KeyForge:RotaryEncoder_EC11',
    description: 'EC11 rotary encoder with momentary push switch (A, C, B, S1, S2)',
    defaultSide: 'F.Cu',
    lcsc: 'C470667',
    mpn: 'EC11E15244G1',
    courtyard: { minX: -7.5, minY: -8.5, maxX: 7.5, maxY: 8.5 },
    pads: [
      {
        number: 'A',
        type: 'thru_hole',
        shape: 'circle',
        x: -2.5,
        y: 7.5,
        width: 1.8,
        height: 1.8,
        drill: 1.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: 'C',
        type: 'thru_hole',
        shape: 'rect',
        x: 0,
        y: 7.5,
        width: 1.8,
        height: 1.8,
        drill: 1.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: 'B',
        type: 'thru_hole',
        shape: 'circle',
        x: 2.5,
        y: 7.5,
        width: 1.8,
        height: 1.8,
        drill: 1.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: 'S1',
        type: 'thru_hole',
        shape: 'circle',
        x: -2.5,
        y: -7.0,
        width: 1.8,
        height: 1.8,
        drill: 1.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: 'S2',
        type: 'thru_hole',
        shape: 'circle',
        x: 2.5,
        y: -7.0,
        width: 1.8,
        height: 1.8,
        drill: 1.0,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: -5.6,
        y: 0,
        width: 2.5,
        height: 2.5,
        drill: 2.5,
        layers: ['*.Cu', '*.Mask'],
      },
      {
        number: '',
        type: 'np_thru_hole',
        shape: 'circle',
        x: 5.6,
        y: 0,
        width: 2.5,
        height: 2.5,
        drill: 2.5,
        layers: ['*.Cu', '*.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -6.0, minY: -6.25, maxX: 6.0, maxY: 6.25 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -7.5, minY: -8.5, maxX: 7.5, maxY: 8.5 }, 'F.CrtYd', 0.05),
    ],
    isThroughHole: true,
  },
  makeHeaderFootprint(
    'KeyForge:OLED_SSD1306_4Pin',
    'SSD1306 I2C OLED display 4-pin header (GND, VCC, SCL, SDA)',
    4,
    2.54,
    'SSD1306-4PIN',
  ),
  makeHeaderFootprint(
    'KeyForge:NiceView_5Pin',
    'nice!view Sharp LCD 5-pin SPI header (MOSI, SCK, VCC, GND, CS)',
    5,
    2.54,
    'NICE-VIEW-5PIN',
  ),
  makeFfcFootprint('KeyForge:Conn_FFC_6Pin_0.5mm', 6, 'C2856800', 'AFC07-S06ECA-00'),
  makeFfcFootprint('KeyForge:Conn_FFC_12Pin_0.5mm', 12, 'C2856806', 'AFC07-S12ECA-00'),
  makeHeaderFootprint(
    'KeyForge:Header_PMW3360_8Pin',
    'PMW3360/PMW3389 SPI breakout 8-pin header',
    8,
    2.54,
    'PMW3360-HDR8',
  ),
  makeHeaderFootprint(
    'KeyForge:Header_Pimoroni_Trackball_5Pin',
    'Pimoroni I2C trackball 5-pin header',
    5,
    2.54,
    'PIM447-HDR5',
  ),
  makeAddressableLedFootprint(
    'KeyForge:LED_SK6812_MINI_E',
    'SK6812 MINI-E reverse-mount per-key RGB LED',
    'C5149201',
    'SK6812MINI-E',
    1.6,
    1.4,
    2.35,
    0.75,
    1.4,
    0.85,
  ),
  makeAddressableLedFootprint(
    'KeyForge:LED_WS2812B',
    'WS2812B 5050 underglow RGB LED',
    'C114586',
    'WS2812B-B/T',
    2.5,
    2.5,
    2.45,
    1.65,
    1.5,
    1.0,
  ),
  {
    name: 'KeyForge:SW_Reset_Tactile',
    description: 'TS-1187A SMD tactile momentary reset pushbutton',
    defaultSide: 'B.Cu',
    lcsc: 'C318884',
    mpn: 'TS-1187A-B-A-B',
    courtyard: { minX: -3.4, minY: -2.9, maxX: 3.4, maxY: 2.9 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -2.5,
        y: -1.65,
        width: 1.2,
        height: 1.0,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: 2.5,
        y: -1.65,
        width: 1.2,
        height: 1.0,
        roundrectRratio: 0.2,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -2.55, minY: -2.55, maxX: 2.55, maxY: 2.55 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -3.4, minY: -2.9, maxX: 3.4, maxY: 2.9 }, 'F.CrtYd', 0.05),
    ],
  },

  // SBC Link
  {
    name: 'KeyForge:Conn_JST_SH_4Pin_USB',
    description: 'JST-SH 1.0mm 4-pin SMD internal USB connector for SBC link',
    defaultSide: 'B.Cu',
    lcsc: 'C160404',
    mpn: 'SM04B-SRSS-TB',
    courtyard: { minX: -3.8, minY: -2.5, maxX: 3.8, maxY: 2.5 },
    pads: [
      {
        number: '1',
        type: 'smd',
        shape: 'roundrect',
        x: -1.5,
        y: -1.55,
        width: 0.6,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '2',
        type: 'smd',
        shape: 'roundrect',
        x: -0.5,
        y: -1.55,
        width: 0.6,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '3',
        type: 'smd',
        shape: 'roundrect',
        x: 0.5,
        y: -1.55,
        width: 0.6,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
      {
        number: '4',
        type: 'smd',
        shape: 'roundrect',
        x: 1.5,
        y: -1.55,
        width: 0.6,
        height: 1.2,
        roundrectRratio: 0.25,
        layers: ['F.Cu', 'F.Paste', 'F.Mask'],
      },
    ],
    lines: [
      ...rectLines({ minX: -3.1, minY: -1.7, maxX: 3.1, maxY: 1.9 }, 'F.SilkS', 0.12),
      ...rectLines({ minX: -3.8, minY: -2.5, maxX: 3.8, maxY: 2.5 }, 'F.CrtYd', 0.05),
    ],
  },
  makeHeaderFootprint(
    'KeyForge:Header_USB_Select_3Pin',
    '3-pin 2.54mm USB source selector header (EXT, COM, SBC)',
    3,
    2.54,
    'HDR-1X3-2.54',
  ),
  makeHeaderFootprint(
    'KeyForge:Header_UART_4Pin',
    '4-pin 2.54mm SBC UART link header (3V3, TX, RX, GND)',
    4,
    2.54,
    'HDR-1X4-2.54',
  ),

  // Mechanical Mounting Holes
  makeMountingHoleFootprint('KeyForge:MountingHole_M2', 2.2, 4.0),
  makeMountingHoleFootprint('KeyForge:MountingHole_M2.5', 2.7, 5.0),
  makeMountingHoleFootprint('KeyForge:MountingHole_M3', 3.2, 6.0),
];

const FOOTPRINT_MAP = new Map<string, FootprintDef>(FOOTPRINT_LIBRARY.map((fp) => [fp.name, fp]));

export function getFootprintDef(name: string): FootprintDef {
  const fp = FOOTPRINT_MAP.get(name);
  if (!fp) {
    throw new Error(`Unknown KeyForge footprint name: "${name}"`);
  }
  return fp;
}

export function hasFootprintDef(name: string): boolean {
  return FOOTPRINT_MAP.has(name);
}

/**
 * Resolves the exact footprint library name for a mounting hole diameter.
 */
export function selectMountingHoleFootprint(diameterMm: number): string {
  if (diameterMm >= 2.95) {
    return 'KeyForge:MountingHole_M3';
  }
  if (diameterMm >= 2.45) {
    return 'KeyForge:MountingHole_M2.5';
  }
  return 'KeyForge:MountingHole_M2';
}

/**
 * Returns the closest Cherry PCB stabilizer footprint name for a key stabilizer width (in U).
 */
export function selectStabilizerFootprint(sizeU: number): string {
  if (sizeU >= 6.8) {
    return 'KeyForge:Stabilizer_Cherry_PCB_7u';
  }
  if (sizeU >= 6.1) {
    return 'KeyForge:Stabilizer_Cherry_PCB_6.25u';
  }
  if (sizeU >= 5.5) {
    return 'KeyForge:Stabilizer_Cherry_PCB_6u';
  }
  return 'KeyForge:Stabilizer_Cherry_PCB_2u';
}
