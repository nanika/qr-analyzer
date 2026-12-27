import type { ECLevel, MaskPenaltyBreakdown, ModuleRole } from '../types';
import {
  ALIGNMENT_PATTERN_COORDS,
  MASK_FORMULAS,
  REMAINDER_BITS,
  evaluateMask,
  getECBlockSpec,
  getTotalDataCodewords,
} from './tables';

/**
 * Determine if (row, col) is a function pattern (not masked, not data/ec/remainder).
 * Also assigns the exact ModuleRole for non-data modules.
 */
export function buildFunctionRoleMap(version: number, dimension: number): ModuleRole[][] {
  const roles: ModuleRole[][] = Array.from({ length: dimension }, () =>
    Array<ModuleRole>(dimension).fill('data')
  );

  // 1. Finder patterns (7x7) and Separators (1px white border)
  const setFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= dimension || c < 0 || c >= dimension) continue;
        if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
          roles[r][c] = 'finder';
        } else {
          roles[r][c] = 'separator';
        }
      }
    }
  };
  setFinder(0, 0);
  setFinder(0, dimension - 7);
  setFinder(dimension - 7, 0);

  // 2. Timing patterns (row 6 and col 6 between separators)
  for (let i = 8; i < dimension - 8; i++) {
    roles[6][i] = 'timing';
    roles[i][6] = 'timing';
  }

  // 3. Alignment patterns (5x5), skipping overlaps with Finder patterns
  const centers = ALIGNMENT_PATTERN_COORDS[version - 1] ?? [];
  for (const cr of centers) {
    for (const cc of centers) {
      if (
        (cr <= 8 && cc <= 8) ||
        (cr <= 8 && cc >= dimension - 9) ||
        (cr >= dimension - 9 && cc <= 8)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          roles[cr + dr][cc + dc] = 'alignment';
        }
      }
    }
  }

  // 4. Format info areas (Copy A + Copy B)
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      roles[8][i] = 'format';
      roles[i][8] = 'format';
    }
  }
  for (let i = dimension - 8; i < dimension; i++) {
    roles[8][i] = 'format';
  }
  for (let i = dimension - 7; i < dimension; i++) {
    roles[i][8] = 'format';
  }

  // 5. Dark module (always at (4*V + 9, 8) = (dim - 8, 8))
  roles[dimension - 8][8] = 'darkModule';

  // 6. Version info areas (V7+)
  if (version >= 7) {
    for (let r = 0; r < 6; r++) {
      for (let c = dimension - 11; c < dimension - 8; c++) {
        roles[r][c] = 'version';
      }
    }
    for (let c = 0; c < 6; c++) {
      for (let r = dimension - 11; r < dimension - 8; r++) {
        roles[r][c] = 'version';
      }
    }
  }

  return roles;
}

/** Expected binary value for fixed function patterns (for Fixed Pattern Damage grading) */
export function getExpectedFunctionBit(
  version: number,
  dimension: number,
  row: number,
  col: number
): 0 | 1 | null {
  // Finder + Separator
  const checkFinder = (r0: number, c0: number): 0 | 1 | null => {
    const dr = row - r0;
    const dc = col - c0;
    if (dr < -1 || dr > 7 || dc < -1 || dc > 7) return null;
    if (dr === -1 || dr === 7 || dc === -1 || dc === 7) return 0; // Separator
    if (dr === 0 || dr === 6 || dc === 0 || dc === 6) return 1;
    if (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) return 1;
    return 0;
  };
  const f1 = checkFinder(0, 0);
  if (f1 !== null) return f1;
  const f2 = checkFinder(0, dimension - 7);
  if (f2 !== null) return f2;
  const f3 = checkFinder(dimension - 7, 0);
  if (f3 !== null) return f3;

  // Dark module
  if (row === dimension - 8 && col === 8) return 1;

  // Timing
  if (row === 6 && col >= 8 && col < dimension - 8) return (col % 2 === 0 ? 1 : 0);
  if (col === 6 && row >= 8 && row < dimension - 8) return (row % 2 === 0 ? 1 : 0);

  // Alignment
  const centers = ALIGNMENT_PATTERN_COORDS[version - 1] ?? [];
  for (const cr of centers) {
    for (const cc of centers) {
      if (
        (cr <= 8 && cc <= 8) ||
        (cr <= 8 && cc >= dimension - 9) ||
        (cr >= dimension - 9 && cc <= 8)
      ) {
        continue;
      }
      const dr = Math.abs(row - cr);
      const dc = Math.abs(col - cc);
      if (dr <= 2 && dc <= 2) {
        if (dr === 2 || dc === 2 || (dr === 0 && dc === 0)) return 1;
        return 0;
      }
    }
  }

  return null;
}

/**
 * Exact ISO/IEC 18004 data module reading order (zigzag from bottom-right, skipping col 6).
 * Returns array of {row, col} in bit order.
 */
export function getDataBitCoords(
  version: number,
  dimension: number
): Array<{ row: number; col: number }> {
  const roles = buildFunctionRoleMap(version, dimension);
  const coords: Array<{ row: number; col: number }> = [];
  let upward = true;

  for (let col = dimension - 1; col >= 1; col -= 2) {
    if (col === 6) col--; // Skip vertical timing pattern
    for (let step = 0; step < dimension; step++) {
      const row = upward ? dimension - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (roles[row][c] === 'data') {
          coords.push({ row, col: c });
        }
      }
    }
    upward = !upward;
  }

  return coords;
}

export interface InterleaveMapping {
  /** For each interleaved codeword index -> { blockIndex, blockCodewordIndex, isEC } */
  toBlock: Array<{ blockIndex: number; blockCodewordIndex: number; isEC: boolean }>;
  /** For each block -> data/ec lengths and interleaved index list */
  blocks: Array<{
    blockIndex: number;
    group: 1 | 2;
    dataCodewords: number;
    ecCodewords: number;
    interleavedIndices: number[];
  }>;
  totalDataCodewords: number;
  totalECCodewords: number;
  remainderBitCount: number;
}

/**
 * Build the exact ISO/IEC 18004 block interleaving table for (version, ecLevel).
 */
export function buildInterleaveMapping(version: number, ecLevel: ECLevel): InterleaveMapping {
  const spec = getECBlockSpec(version, ecLevel);
  const blocks: InterleaveMapping['blocks'] = [];
  let bIdx = 0;
  for (let i = 0; i < spec.group1Blocks; i++) {
    blocks.push({
      blockIndex: bIdx++,
      group: 1,
      dataCodewords: spec.group1DataCodewords,
      ecCodewords: spec.ecCodewordsPerBlock,
      interleavedIndices: [],
    });
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    blocks.push({
      blockIndex: bIdx++,
      group: 2,
      dataCodewords: spec.group2DataCodewords,
      ecCodewords: spec.ecCodewordsPerBlock,
      interleavedIndices: [],
    });
  }

  const maxData = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
  const toBlock: InterleaveMapping['toBlock'] = [];

  // Interleave data codewords
  for (let cw = 0; cw < maxData; cw++) {
    for (const blk of blocks) {
      if (cw < blk.dataCodewords) {
        const interleavedIndex = toBlock.length;
        toBlock.push({ blockIndex: blk.blockIndex, blockCodewordIndex: cw, isEC: false });
        blk.interleavedIndices[cw] = interleavedIndex;
      }
    }
  }

  // Interleave EC codewords
  for (let ec = 0; ec < spec.ecCodewordsPerBlock; ec++) {
    for (const blk of blocks) {
      const cw = blk.dataCodewords + ec;
      const interleavedIndex = toBlock.length;
      toBlock.push({ blockIndex: blk.blockIndex, blockCodewordIndex: cw, isEC: true });
      blk.interleavedIndices[cw] = interleavedIndex;
    }
  }

  const totalDataCodewords = getTotalDataCodewords(version, ecLevel);
  const totalECCodewords = blocks.length * spec.ecCodewordsPerBlock;
  const remainderBitCount = REMAINDER_BITS[version - 1] ?? 0;

  return {
    toBlock,
    blocks,
    totalDataCodewords,
    totalECCodewords,
    remainderBitCount,
  };
}

/**
 * Evaluate ISO/IEC 18004 Section 7.8.3 penalty rules (1..4) on a full binary matrix.
 */
export function evaluateMaskPenalty(
  matrix: (0 | 1)[][],
  mask: number,
  isActual: boolean
): MaskPenaltyBreakdown {
  const n = matrix.length;

  // Rule 1: 5+ consecutive same-color modules in row or col
  let rule1 = 0;
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (matrix[r][c] === matrix[r][c - 1]) {
        run++;
      } else {
        if (run >= 5) rule1 += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) rule1 += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (matrix[r][c] === matrix[r - 1][c]) {
        run++;
      } else {
        if (run >= 5) rule1 += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) rule1 += 3 + (run - 5);
  }

  // Rule 2: 2x2 blocks of same color
  let rule2 = 0;
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = matrix[r][c];
      if (v === matrix[r][c + 1] && v === matrix[r + 1][c] && v === matrix[r + 1][c + 1]) {
        rule2 += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 with 4 light modules on either side
  let rule3 = 0;
  const checkSeq = (seq: number[]): number => {
    let hits = 0;
    for (let i = 0; i <= seq.length - 11; i++) {
      const a =
        seq[i] === 1 &&
        seq[i + 1] === 0 &&
        seq[i + 2] === 1 &&
        seq[i + 3] === 1 &&
        seq[i + 4] === 1 &&
        seq[i + 5] === 0 &&
        seq[i + 6] === 1 &&
        seq[i + 7] === 0 &&
        seq[i + 8] === 0 &&
        seq[i + 9] === 0 &&
        seq[i + 10] === 0;
      const b =
        seq[i] === 0 &&
        seq[i + 1] === 0 &&
        seq[i + 2] === 0 &&
        seq[i + 3] === 0 &&
        seq[i + 4] === 1 &&
        seq[i + 5] === 0 &&
        seq[i + 6] === 1 &&
        seq[i + 7] === 1 &&
        seq[i + 8] === 1 &&
        seq[i + 9] === 0 &&
        seq[i + 10] === 1;
      if (a || b) hits++;
    }
    return hits * 40;
  };
  for (let r = 0; r < n; r++) {
    rule3 += checkSeq(matrix[r]);
  }
  const colArr = new Array<number>(n);
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) colArr[r] = matrix[r][c];
    rule3 += checkSeq(colArr);
  }

  // Rule 4: Proportion of dark modules deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      darkCount += matrix[r][c];
    }
  }
  const total = n * n;
  const pct = (darkCount / total) * 100;
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = Math.ceil(pct / 5) * 5;
  const rule4 = Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) * 2;

  return {
    mask,
    formula: MASK_FORMULAS[mask] ?? '',
    rule1,
    rule2,
    rule3,
    rule4,
    darkRatio: darkCount / total,
    total: rule1 + rule2 + rule3 + rule4,
    isActual,
    isOptimal: false,
  };
}

/**
 * Evaluate all 8 mask patterns by un-applying the actual mask and re-applying candidate masks 0..7.
 * Also updates the format info bits per candidate mask for accurate Rule 1-4 comparison.
 */
export function evaluateAllMasks(
  version: number,
  dimension: number,
  unmaskedMatrix: (0 | 1)[][],
  actualMask: number,
  encodeFormatBits?: (mask: number) => number
): MaskPenaltyBreakdown[] {
  const roles = buildFunctionRoleMap(version, dimension);
  const results: MaskPenaltyBreakdown[] = [];

  for (let m = 0; m < 8; m++) {
    const candidate: (0 | 1)[][] = Array.from({ length: dimension }, (_, r) =>
      Array.from({ length: dimension }, (_, c) => {
        const role = roles[r][c];
        if (role === 'data') {
          return ((unmaskedMatrix[r][c] ^ (evaluateMask(m, r, c) ? 1 : 0)) & 1) as 0 | 1;
        }
        return unmaskedMatrix[r][c];
      })
    );

    if (encodeFormatBits) {
      const bits = encodeFormatBits(m);
      // Copy A
      for (let i = 0; i <= 5; i++) candidate[8][i] = ((bits >> (14 - i)) & 1) as 0 | 1;
      candidate[8][7] = ((bits >> 8) & 1) as 0 | 1;
      candidate[8][8] = ((bits >> 7) & 1) as 0 | 1;
      candidate[7][8] = ((bits >> 6) & 1) as 0 | 1;
      for (let i = 0; i <= 5; i++) candidate[5 - i][8] = ((bits >> (5 - i)) & 1) as 0 | 1;
      // Copy B
      for (let i = 0; i <= 6; i++) candidate[dimension - 1 - i][8] = ((bits >> (14 - i)) & 1) as 0 | 1;
      for (let i = 0; i <= 7; i++) candidate[8][dimension - 8 + i] = ((bits >> (7 - i)) & 1) as 0 | 1;
    }

    results.push(evaluateMaskPenalty(candidate, m, m === actualMask));
  }

  const minScore = Math.min(...results.map((r) => r.total));
  for (const r of results) {
    r.isOptimal = r.total === minScore;
  }

  return results;
}
