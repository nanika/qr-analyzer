import type { ECLevel } from '../types';

export interface ECBlockSpec {
  ecCodewordsPerBlock: number;
  group1Blocks: number;
  group1DataCodewords: number;
  group2Blocks: number;
  group2DataCodewords: number;
}

/**
 * ISO/IEC 18004 Table 7: Error correction characteristics for all QR Code versions (1..40).
 * Tuple format: [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
 */
type BlockTuple = [number, number, number, number, number];

const EC_TABLE_RAW: Record<ECLevel, BlockTuple[]> = {
  L: [
    [7, 1, 19, 0, 0],     // V1
    [10, 1, 34, 0, 0],    // V2
    [15, 1, 55, 0, 0],    // V3
    [20, 1, 80, 0, 0],    // V4
    [26, 1, 108, 0, 0],   // V5
    [18, 2, 68, 0, 0],    // V6
    [20, 2, 78, 0, 0],    // V7
    [24, 2, 97, 0, 0],    // V8
    [30, 2, 116, 0, 0],   // V9
    [18, 2, 68, 2, 69],   // V10
    [20, 4, 81, 0, 0],    // V11
    [24, 2, 92, 2, 93],   // V12
    [26, 4, 107, 0, 0],   // V13
    [30, 3, 115, 1, 116], // V14
    [22, 5, 87, 1, 88],   // V15
    [24, 5, 98, 1, 99],   // V16
    [28, 1, 107, 5, 108], // V17
    [30, 5, 120, 1, 121], // V18
    [28, 3, 113, 4, 114], // V19
    [28, 3, 107, 5, 108], // V20
    [28, 4, 116, 4, 117], // V21
    [28, 2, 111, 7, 112], // V22
    [30, 4, 121, 5, 122], // V23
    [30, 6, 117, 4, 118], // V24
    [26, 8, 106, 4, 107], // V25
    [28, 10, 114, 2, 115],// V26
    [30, 8, 122, 4, 123], // V27
    [30, 3, 117, 10, 118],// V28
    [30, 7, 116, 7, 117], // V29
    [30, 5, 115, 10, 116],// V30
    [30, 13, 115, 3, 116],// V31
    [30, 17, 115, 0, 0],  // V32
    [30, 17, 115, 1, 116],// V33
    [30, 13, 115, 6, 116],// V34
    [30, 12, 121, 7, 122],// V35
    [30, 6, 121, 14, 122],// V36
    [30, 17, 122, 4, 123],// V37
    [30, 4, 122, 18, 123],// V38
    [30, 20, 117, 4, 118],// V39
    [30, 19, 118, 6, 119],// V40
  ],
  M: [
    [10, 1, 16, 0, 0],    // V1
    [16, 1, 28, 0, 0],    // V2
    [26, 1, 44, 0, 0],    // V3
    [18, 2, 32, 0, 0],    // V4
    [24, 2, 43, 0, 0],    // V5
    [16, 4, 27, 0, 0],    // V6
    [18, 4, 31, 0, 0],    // V7
    [22, 2, 38, 2, 39],   // V8
    [22, 3, 36, 2, 37],   // V9
    [26, 4, 43, 1, 44],   // V10
    [30, 1, 50, 4, 51],   // V11
    [22, 6, 36, 2, 37],   // V12
    [22, 8, 37, 1, 38],   // V13
    [24, 4, 40, 5, 41],   // V14
    [24, 5, 41, 5, 42],   // V15
    [28, 7, 45, 3, 46],   // V16
    [28, 10, 46, 1, 47],  // V17
    [26, 9, 43, 4, 44],   // V18
    [26, 3, 44, 11, 45],  // V19
    [26, 3, 41, 13, 42],  // V20
    [26, 17, 42, 0, 0],   // V21
    [28, 17, 46, 0, 0],   // V22
    [28, 4, 47, 14, 48],  // V23
    [28, 6, 45, 14, 46],  // V24
    [28, 8, 47, 13, 48],  // V25
    [28, 19, 46, 4, 47],  // V26
    [28, 22, 45, 3, 46],  // V27
    [28, 3, 45, 23, 46],  // V28
    [28, 21, 45, 7, 46],  // V29
    [28, 19, 47, 10, 48], // V30
    [28, 2, 46, 29, 47],  // V31
    [28, 10, 46, 23, 47], // V32
    [28, 14, 46, 21, 47], // V33
    [28, 14, 46, 23, 47], // V34
    [28, 12, 47, 26, 48], // V35
    [28, 6, 47, 34, 48],  // V36
    [28, 29, 46, 14, 47], // V37
    [28, 13, 46, 32, 47], // V38
    [28, 40, 47, 7, 48],  // V39
    [28, 18, 47, 31, 48], // V40
  ],
  Q: [
    [13, 1, 13, 0, 0],    // V1
    [22, 1, 22, 0, 0],    // V2
    [18, 2, 17, 0, 0],    // V3
    [26, 2, 24, 0, 0],    // V4
    [18, 2, 15, 2, 16],   // V5
    [24, 4, 19, 0, 0],    // V6
    [18, 2, 14, 4, 15],   // V7
    [22, 4, 18, 2, 19],   // V8
    [20, 4, 16, 4, 17],   // V9
    [24, 6, 19, 2, 20],   // V10
    [28, 4, 22, 4, 23],   // V11
    [26, 4, 20, 6, 21],   // V12
    [24, 8, 20, 4, 21],   // V13
    [20, 11, 16, 5, 17],  // V14
    [30, 5, 24, 7, 25],   // V15
    [24, 15, 19, 2, 20],  // V16
    [28, 1, 22, 15, 23],  // V17
    [28, 17, 22, 1, 23],  // V18
    [26, 17, 21, 4, 22],  // V19
    [30, 15, 24, 5, 25],  // V20
    [28, 17, 22, 6, 23],  // V21
    [30, 7, 24, 16, 25],  // V22
    [30, 11, 24, 14, 25], // V23
    [30, 11, 24, 16, 25], // V24
    [30, 7, 24, 22, 25],  // V25
    [28, 28, 22, 6, 23],  // V26
    [30, 8, 23, 26, 24],  // V27
    [30, 4, 24, 31, 25],  // V28
    [30, 1, 23, 37, 24],  // V29
    [30, 15, 24, 25, 25], // V30
    [30, 42, 24, 1, 25],  // V31
    [30, 10, 24, 35, 25], // V32
    [30, 29, 24, 19, 25], // V33
    [30, 44, 24, 7, 25],  // V34
    [30, 39, 24, 14, 25], // V35
    [30, 46, 24, 10, 25], // V36
    [30, 49, 24, 10, 25], // V37
    [30, 48, 24, 14, 25], // V38
    [30, 43, 24, 22, 25], // V39
    [30, 34, 24, 34, 25], // V40
  ],
  H: [
    [17, 1, 9, 0, 0],     // V1
    [28, 1, 16, 0, 0],    // V2
    [22, 2, 13, 0, 0],    // V3
    [16, 4, 9, 0, 0],     // V4
    [22, 2, 11, 2, 12],   // V5
    [28, 4, 15, 0, 0],    // V6
    [26, 4, 13, 1, 14],   // V7
    [26, 4, 14, 2, 15],   // V8
    [24, 4, 12, 4, 13],   // V9
    [28, 6, 15, 2, 16],   // V10
    [24, 3, 12, 8, 13],   // V11
    [28, 7, 14, 4, 15],   // V12
    [22, 12, 11, 4, 12],  // V13
    [24, 11, 12, 5, 13],  // V14
    [24, 11, 12, 7, 13],  // V15
    [30, 3, 15, 13, 16],  // V16
    [28, 2, 14, 17, 15],  // V17
    [28, 2, 14, 19, 15],  // V18
    [26, 9, 13, 16, 14],  // V19
    [28, 15, 15, 10, 16], // V20
    [30, 19, 16, 6, 17],  // V21
    [24, 34, 13, 0, 0],   // V22
    [30, 16, 15, 14, 16], // V23
    [30, 30, 16, 2, 17],  // V24
    [30, 22, 15, 13, 16], // V25
    [30, 33, 16, 4, 17],  // V26
    [30, 12, 15, 28, 16], // V27
    [30, 11, 15, 31, 16], // V28
    [30, 19, 15, 26, 16], // V29
    [30, 23, 15, 25, 16], // V30
    [30, 23, 15, 28, 16], // V31
    [30, 19, 15, 35, 16], // V32
    [30, 11, 15, 46, 16], // V33
    [30, 59, 16, 1, 17],  // V34
    [30, 22, 15, 41, 16], // V35
    [30, 2, 15, 64, 16],  // V36
    [30, 24, 15, 46, 16], // V37
    [30, 42, 15, 32, 16], // V38
    [30, 10, 15, 67, 16], // V39
    [30, 20, 15, 61, 16], // V40
  ],
};

/** ISO/IEC 18004 Annex E: Alignment pattern center coordinates for versions 1..40 */
export const ALIGNMENT_PATTERN_COORDS: number[][] = [
  [],                           // V1
  [6, 18],                      // V2
  [6, 22],                      // V3
  [6, 26],                      // V4
  [6, 30],                      // V5
  [6, 34],                      // V6
  [6, 22, 38],                  // V7
  [6, 24, 42],                  // V8
  [6, 26, 46],                  // V9
  [6, 28, 50],                  // V10
  [6, 30, 54],                  // V11
  [6, 32, 58],                  // V12
  [6, 34, 62],                  // V13
  [6, 26, 46, 66],              // V14
  [6, 26, 48, 70],              // V15
  [6, 26, 50, 74],              // V16
  [6, 30, 54, 78],              // V17
  [6, 30, 56, 82],              // V18
  [6, 30, 58, 86],              // V19
  [6, 34, 62, 90],              // V20
  [6, 28, 50, 72, 94],          // V21
  [6, 26, 50, 74, 98],          // V22
  [6, 30, 54, 78, 102],         // V23
  [6, 28, 54, 80, 106],         // V24
  [6, 32, 58, 84, 110],         // V25
  [6, 30, 58, 86, 114],         // V26
  [6, 34, 62, 90, 118],         // V27
  [6, 26, 50, 74, 98, 122],     // V28
  [6, 30, 54, 78, 102, 126],    // V29
  [6, 26, 52, 78, 104, 130],    // V30
  [6, 30, 56, 82, 108, 134],    // V31
  [6, 34, 60, 86, 112, 138],    // V32
  [6, 30, 58, 86, 114, 142],    // V33
  [6, 34, 62, 90, 118, 146],    // V34
  [6, 30, 54, 78, 102, 126, 150], // V35
  [6, 24, 50, 76, 102, 128, 154], // V36
  [6, 28, 54, 80, 106, 132, 158], // V37
  [6, 32, 58, 84, 110, 136, 162], // V38
  [6, 26, 54, 82, 110, 138, 166], // V39
  [6, 30, 58, 86, 114, 142, 170], // V40
];

/** Remainder bits count for versions 1..40 (ISO/IEC 18004 Table 1) */
export const REMAINDER_BITS: number[] = [
  0, 7, 7, 7, 7, 7, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 3,
  4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3, 3, 3, 3, 0, 0, 0, 0, 0, 0,
];

export const EC_LEVEL_INFO: Record<ECLevel, { label: string; approxRecovery: string; bits: number }> = {
  L: { label: 'L (Low)', approxRecovery: '約 7%', bits: 0b01 },
  M: { label: 'M (Medium)', approxRecovery: '約 15%', bits: 0b00 },
  Q: { label: 'Q (Quartile)', approxRecovery: '約 25%', bits: 0b11 },
  H: { label: 'H (High)', approxRecovery: '約 30%', bits: 0b10 },
};

export const MASK_FORMULAS: string[] = [
  '(row + col) mod 2 == 0',
  'row mod 2 == 0',
  'col mod 3 == 0',
  '(row + col) mod 3 == 0',
  '(floor(row / 2) + floor(col / 3)) mod 2 == 0',
  '(row * col) mod 2 + (row * col) mod 3 == 0',
  '((row * col) mod 2 + (row * col) mod 3) mod 2 == 0',
  '((row + col) mod 2 + (row * col) mod 3) mod 2 == 0',
];

export function evaluateMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return false;
  }
}

export function getECBlockSpec(version: number, ecLevel: ECLevel): ECBlockSpec {
  const tuple = EC_TABLE_RAW[ecLevel][version - 1];
  if (!tuple) throw new Error(`Invalid version ${version} or EC level ${ecLevel}`);
  const [ecCodewordsPerBlock, group1Blocks, group1DataCodewords, group2Blocks, group2DataCodewords] = tuple;
  return {
    ecCodewordsPerBlock,
    group1Blocks,
    group1DataCodewords,
    group2Blocks,
    group2DataCodewords,
  };
}

export function getTotalDataCodewords(version: number, ecLevel: ECLevel): number {
  const s = getECBlockSpec(version, ecLevel);
  return s.group1Blocks * s.group1DataCodewords + s.group2Blocks * s.group2DataCodewords;
}

export function getTotalECCodewords(version: number, ecLevel: ECLevel): number {
  const s = getECBlockSpec(version, ecLevel);
  return (s.group1Blocks + s.group2Blocks) * s.ecCodewordsPerBlock;
}

export function versionToDimension(version: number): number {
  return 17 + 4 * version;
}

export function dimensionToVersion(dimension: number): number {
  return Math.round((dimension - 17) / 4);
}

/** Alphanumeric character table (ISO/IEC 18004 Table 5) */
export const ALPHANUMERIC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** Common ECI assignments (ISO/IEC 18004 Table 4) */
export const ECI_NAMES: Record<number, string> = {
  0: 'CP437 (deprecated)',
  1: 'ISO-8859-1 (deprecated)',
  2: 'CP437',
  3: 'ISO-8859-1',
  4: 'ISO-8859-2',
  5: 'ISO-8859-3',
  6: 'ISO-8859-4',
  7: 'ISO-8859-5',
  8: 'ISO-8859-6',
  9: 'ISO-8859-7',
  10: 'ISO-8859-8',
  11: 'ISO-8859-9',
  13: 'ISO-8859-11',
  15: 'ISO-8859-13',
  16: 'ISO-8859-14',
  17: 'ISO-8859-15',
  18: 'ISO-8859-16',
  20: 'Shift_JIS',
  21: 'Windows-1250',
  22: 'Windows-1251',
  23: 'Windows-1252',
  24: 'Windows-1256',
  25: 'UTF-16BE',
  26: 'UTF-8',
  27: 'US-ASCII',
  28: 'Big5',
  29: 'GB18030',
  30: 'EUC-KR',
};

/** Character count indicator bit length per mode and version */
export function getCharCountBits(
  mode: 'numeric' | 'alphanumeric' | 'byte' | 'kanji',
  version: number
): number {
  const tier = version <= 9 ? 0 : version <= 26 ? 1 : 2;
  const table: Record<typeof mode, [number, number, number]> = {
    numeric: [10, 12, 14],
    alphanumeric: [9, 11, 13],
    byte: [8, 16, 16],
    kanji: [8, 10, 12],
  };
  return table[mode][tier];
}
