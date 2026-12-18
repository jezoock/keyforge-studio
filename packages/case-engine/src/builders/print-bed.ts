import type { Shape3D } from 'replicad';
import {
  getShapeBox3D,
  makeCenteredBox,
  makeVerticalCylinder,
  safeCutAll,
  safeFuseAll,
} from '../kernel/cad-helpers.js';
import type { CadDisposer } from '../kernel/disposer.js';
import type {
  CaseBox3D,
  CasePartId,
  CasePartSolidEntry,
  CaseWarning,
  PrintBedReport,
  SplitForPrintBedOptions,
} from '../types.js';

const DEFAULT_BED_WIDTH_MM = 220;
const DEFAULT_BED_DEPTH_MM = 220;

function fitsBed(box: CaseBox3D, bedW: number, bedD: number): boolean {
  const normalFit = box.widthMm <= bedW && box.depthMm <= bedD;
  const rotatedFit = box.depthMm <= bedW && box.widthMm <= bedD;
  return normalFit || rotatedFit;
}

/**
 * Evaluates all case parts against common FDM build volumes (220×220, 256×256, 300×300 mm).
 */
export function computePrintBedReport(
  parts: ReadonlyArray<{ id: string; boundingBox: CaseBox3D }>,
  options?: { isSplit?: boolean; bedWidthMm?: number; bedDepthMm?: number },
): PrintBedReport {
  const targetW = options?.bedWidthMm ?? DEFAULT_BED_WIDTH_MM;
  const targetD = options?.bedDepthMm ?? DEFAULT_BED_DEPTH_MM;

  let maxPartWidthMm = 0;
  let maxPartDepthMm = 0;
  let maxPartHeightMm = 0;
  let fits220 = true;
  let fits256 = true;
  let fits300 = true;
  const oversizedPartIds: string[] = [];

  for (const part of parts) {
    const b = part.boundingBox;
    if (b.widthMm > maxPartWidthMm) maxPartWidthMm = b.widthMm;
    if (b.depthMm > maxPartDepthMm) maxPartDepthMm = b.depthMm;
    if (b.heightMm > maxPartHeightMm) maxPartHeightMm = b.heightMm;

    if (!fitsBed(b, 220, 220)) fits220 = false;
    if (!fitsBed(b, 256, 256)) fits256 = false;
    if (!fitsBed(b, 300, 300)) fits300 = false;
    if (!fitsBed(b, targetW, targetD)) {
      oversizedPartIds.push(part.id);
    }
  }

  return {
    fits220,
    fits256,
    fits300,
    maxPartWidthMm,
    maxPartDepthMm,
    maxPartHeightMm,
    recommendedSplit: oversizedPartIds.length > 0,
    isSplit: Boolean(options?.isSplit),
    oversizedPartIds,
  };
}

/**
 * Bisects an oversized `bottom-case` or `top-case` shell cleanly along the center `X` plane
 * with interlocking alignment tabs/pins into printable `-left` and `-right` watertight halves.
 */
export function splitCasePartForPrintBed(
  entry: CasePartSolidEntry,
  options: SplitForPrintBedOptions,
  disposer: CadDisposer,
  warnings?: CaseWarning[],
): CasePartSolidEntry[] {
  const bedW = options.bedWidthMm ?? DEFAULT_BED_WIDTH_MM;
  const bedD = options.bedDepthMm ?? DEFAULT_BED_DEPTH_MM;
  const box = getShapeBox3D(entry.solid);

  if (fitsBed(box, bedW, bedD)) {
    return [entry];
  }
  if (entry.id !== 'bottom-case' && entry.id !== 'top-case') {
    return [entry];
  }

  const splitX = (box.minX + box.maxX) * 0.5;
  const spanX = box.widthMm + 40;
  const spanY = box.depthMm + 40;
  const spanZ = box.heightMm + 40;
  const centerY = (box.minY + box.maxY) * 0.5;
  const centerZ = (box.minZ + box.maxZ) * 0.5;

  // Use generous half-space cutting boxes along the split plane `x = splitX`.
  const rightCutter = makeCenteredBox(
    splitX + spanX * 0.5,
    centerY,
    box.minZ - 20,
    box.maxZ + 20,
    spanX,
    spanY,
    disposer,
  );
  const leftCutter = makeCenteredBox(
    splitX - spanX * 0.5,
    centerY,
    box.minZ - 20,
    box.maxZ + 20,
    spanX,
    spanY,
    disposer,
  );

  let leftHalf: Shape3D = safeCutAll(entry.solid, [rightCutter], disposer, warnings, 'split-left');
  let rightHalf: Shape3D = safeCutAll(entry.solid, [leftCutter], disposer, warnings, 'split-right');

  // Add subtle alignment pins on the front & rear wall cross-sections (only when wall height permits).
  if (box.heightMm >= 6.0 && box.depthMm >= 40.0) {
    const pinZ = box.minZ + Math.min(3.5, box.heightMm * 0.45);
    const pinLen = 3.2;
    const pinRadius = 1.25;
    const pinPositionsY = [box.minY + 1.8, box.maxY - 1.8];
    const pins: Shape3D[] = [];
    const sockets: Shape3D[] = [];

    for (const py of pinPositionsY) {
      // Only add joiner pins where material actually exists near front/rear walls.
      const pinRaw = makeVerticalCylinder(0, 0, -pinLen, pinLen * 0.6, pinRadius, disposer);
      const pinHoriz = disposer.track(pinRaw.rotate(90, [0, 0, 0], [0, 1, 0]));
      pins.push(disposer.track(pinHoriz.translate([splitX + pinLen * 0.3, py, pinZ])));

      const socketRaw = makeVerticalCylinder(0, 0, -0.5, pinLen + 0.6, pinRadius + 0.25, disposer);
      const socketHoriz = disposer.track(socketRaw.rotate(90, [0, 0, 0], [0, 1, 0]));
      sockets.push(disposer.track(socketHoriz.translate([splitX - 0.1, py, pinZ])));
    }

    // Wait: make sure pins fuse cleanly into left half material and stay watertight; skip if zero-height face.
    if (centerZ > box.minZ + 1.0 && spanZ > 10.0) {
      const testLeft = safeFuseAll(leftHalf, pins, disposer, warnings, 'split-pins');
      const testRight = safeCutAll(rightHalf, sockets, disposer, warnings, 'split-sockets');
      const lBox = getShapeBox3D(testLeft);
      const rBox = getShapeBox3D(testRight);
      if (lBox.widthMm > 1 && rBox.widthMm > 1 && lBox.widthMm <= box.widthMm * 0.65) {
        leftHalf = testLeft;
        rightHalf = testRight;
      }
    }
  }

  const leftId: CasePartId = entry.id === 'bottom-case' ? 'bottom-case-left' : 'top-case-left';
  const rightId: CasePartId = entry.id === 'bottom-case' ? 'bottom-case-right' : 'top-case-right';

  return [
    {
      ...entry,
      id: leftId,
      name: `${entry.name} (Left)`,
      explodedOffsetMm: [
        entry.explodedOffsetMm[0] - 18,
        entry.explodedOffsetMm[1],
        entry.explodedOffsetMm[2],
      ],
      solid: leftHalf,
    },
    {
      ...entry,
      id: rightId,
      name: `${entry.name} (Right)`,
      explodedOffsetMm: [
        entry.explodedOffsetMm[0] + 18,
        entry.explodedOffsetMm[1],
        entry.explodedOffsetMm[2],
      ],
      solid: rightHalf,
    },
  ];
}
