/**
 * Standard Keyboard Layout Editor (`kle-serial`) mapping from serialized `\n`-delimited
 * legend index (0..11) to canonical keycap grid slot (0..11) for each alignment flag (0..7).
 *
 * Canonical slot layout:
 * - Top row:    0 (TL), 1 (TC), 2 (TR)
 * - Middle row: 3 (ML), 4 (MC), 5 (MR)
 * - Bottom row: 6 (BL), 7 (BC), 8 (BR)
 * - Front row:  9 (FL), 10 (FC), 11 (FR)
 *
 * Alignment bitmask:
 * - bit 0 (1): center horizontally (x)
 * - bit 1 (2): center vertically (y)
 * - bit 2 (4): center front legends (default align is 4)
 */
export const KLE_LABEL_MAP: readonly (readonly number[])[] = [
  // 0: no centering
  [0, 6, 2, 8, 9, 11, 3, 5, 1, 4, 7, 10],
  // 1: center x
  [1, 7, -1, -1, 9, 11, 4, -1, -1, -1, -1, 10],
  // 2: center y
  [3, -1, 5, -1, 9, 11, -1, -1, 4, -1, -1, 10],
  // 3: center x & y
  [4, -1, -1, -1, 9, 11, -1, -1, -1, -1, -1, 10],
  // 4: center front (KLE default)
  [0, 6, 2, 8, 10, -1, 3, 5, 1, 4, 7, -1],
  // 5: center front & x
  [1, 7, -1, -1, 10, -1, 4, -1, -1, -1, -1, -1],
  // 6: center front & y
  [3, -1, 5, -1, 10, -1, -1, -1, 4, -1, -1, -1],
  // 7: center front & x & y
  [4, -1, -1, -1, 10, -1, -1, -1, -1, -1, -1, -1],
] as const;

export function getLabelMapForAlign(align: number): readonly number[] {
  const row = KLE_LABEL_MAP[align];
  if (!row) {
    throw new RangeError(`Invalid KLE alignment value: ${align}. Expected integer 0..7.`);
  }
  return row;
}
