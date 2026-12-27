import type { ECLevel, FormatInfoResult, VersionInfoResult } from '../types';

/** ISO/IEC 18004 Table C.1: Format Info XOR mask pattern */
export const FORMAT_INFO_MASK = 0b101010000010010; // 0x5412

/**
 * Valid BCH(15,5) format information codewords [maskedBits, unmaskedData5Bits]
 * Generator polynomial: x^10 + x^8 + x^5 + x^4 + x^2 + x + 1 (0x537)
 */
const VALID_FORMAT_INFOS: Array<{ data5: number; masked15: number; ecLevel: ECLevel; mask: number }> = (() => {
  const list: Array<{ data5: number; masked15: number; ecLevel: ECLevel; mask: number }> = [];
  const ecMap: Record<number, ECLevel> = {
    0b01: 'L',
    0b00: 'M',
    0b11: 'Q',
    0b10: 'H',
  };
  for (let data5 = 0; data5 < 32; data5++) {
    let rem = data5 << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) {
        rem ^= 0x537 << (i - 10);
      }
    }
    const raw15 = (data5 << 10) | rem;
    const masked15 = raw15 ^ FORMAT_INFO_MASK;
    list.push({
      data5,
      masked15,
      ecLevel: ecMap[(data5 >> 3) & 0b11],
      mask: data5 & 0b111,
    });
  }
  return list;
})();

/**
 * Valid BCH(18,6) version information codewords for versions 7..40.
 * Generator polynomial: x^12 + x^11 + x^10 + x^9 + x^8 + x^5 + x^2 + 1 (0x1F25)
 */
const VALID_VERSION_INFOS: Array<{ version: number; bits18: number }> = (() => {
  const list: Array<{ version: number; bits18: number }> = [];
  for (let version = 7; version <= 40; version++) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) {
        rem ^= 0x1f25 << (i - 12);
      }
    }
    const bits18 = (version << 12) | rem;
    list.push({ version, bits18 });
  }
  return list;
})();

export function popcount(n: number): number {
  let c = 0;
  let x = n >>> 0;
  while (x !== 0) {
    x &= x - 1;
    c++;
  }
  return c;
}

export function encodeFormatInfo(ecLevel: ECLevel, maskPattern: number): number {
  const ecBits: Record<ECLevel, number> = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };
  const data5 = (ecBits[ecLevel] << 3) | (maskPattern & 0b111);
  const found = VALID_FORMAT_INFOS.find((f) => f.data5 === data5);
  if (!found) throw new Error('Invalid format info parameters');
  return found.masked15;
}

export function encodeVersionInfo(version: number): number {
  const found = VALID_VERSION_INFOS.find((v) => v.version === version);
  if (!found) throw new Error(`No version info for version ${version}`);
  return found.bits18;
}

/**
 * Read Format Info Copy A and Copy B from an observed binary matrix [row][col] (1=dark, 0=light).
 * Per ISO/IEC 18004 Fig 25: bit 14 is MSB (first), bit 0 is LSB (last).
 */
export function extractFormatBits(getBit: (r: number, c: number) => 0 | 1, dimension: number): {
  rawBitsA: number;
  rawBitsB: number;
} {
  // Copy A (around top-left finder):
  // bits 0..5 -> (8,0)..(8,5); bit 6 -> (8,7); bit 7 -> (8,8); bit 8 -> (7,8); bits 9..14 -> (5,8)..(0,8)
  // Wait: in ISO/IEC 18004 Fig 25, bit 14 (MSB) is at (8,0) and bit 0 (LSB) is at (0,8)!
  let rawBitsA = 0;
  for (let c = 0; c <= 5; c++) rawBitsA = (rawBitsA << 1) | getBit(8, c);
  rawBitsA = (rawBitsA << 1) | getBit(8, 7);
  rawBitsA = (rawBitsA << 1) | getBit(8, 8);
  rawBitsA = (rawBitsA << 1) | getBit(7, 8);
  for (let r = 5; r >= 0; r--) rawBitsA = (rawBitsA << 1) | getBit(r, 8);

  // Copy B (bottom-left vertical + top-right horizontal):
  // bit 14 (MSB) at (dim-1, 8) .. bit 8 at (dim-7, 8), bit 7 at (8, dim-8) .. bit 0 (LSB) at (8, dim-1)
  let rawBitsB = 0;
  for (let r = dimension - 1; r >= dimension - 7; r--) {
    rawBitsB = (rawBitsB << 1) | getBit(r, 8);
  }
  for (let c = dimension - 8; c <= dimension - 1; c++) {
    rawBitsB = (rawBitsB << 1) | getBit(8, c);
  }

  return { rawBitsA, rawBitsB };
}

export function decodeFormatInfo(
  getBit: (r: number, c: number) => 0 | 1,
  dimension: number
): FormatInfoResult {
  const { rawBitsA, rawBitsB } = extractFormatBits(getBit, dimension);

  let best = VALID_FORMAT_INFOS[0];
  let bestDistA = 99;
  let bestDistB = 99;
  let bestOverall = 99;
  let selectedSource: 'A' | 'B' | 'best-match' = 'A';

  for (const cand of VALID_FORMAT_INFOS) {
    const dA = popcount(rawBitsA ^ cand.masked15);
    const dB = popcount(rawBitsB ^ cand.masked15);
    const minD = Math.min(dA, dB);
    if (minD < bestOverall) {
      bestOverall = minD;
      best = cand;
      bestDistA = dA;
      bestDistB = dB;
      selectedSource = dA < dB ? 'A' : dB < dA ? 'B' : dA === 0 ? 'A' : 'best-match';
    }
  }

  // Also accept when exact distance <= 3 (BCH(15,5) guarantees correcting up to 3 bit errors)
  const valid = bestOverall <= 3;

  return {
    valid,
    ecLevel: best.ecLevel,
    maskPattern: best.mask,
    rawBitsA,
    rawBitsB,
    unmaskedBitsA: rawBitsA ^ FORMAT_INFO_MASK,
    unmaskedBitsB: rawBitsB ^ FORMAT_INFO_MASK,
    correctedBits: best.masked15,
    hammingDistanceA: bestDistA,
    hammingDistanceB: bestDistB,
    copiesMatch: rawBitsA === rawBitsB,
    selectedSource,
    rawBinaryA: rawBitsA.toString(2).padStart(15, '0'),
    rawBinaryB: rawBitsB.toString(2).padStart(15, '0'),
    correctedBinary: best.masked15.toString(2).padStart(15, '0'),
  };
}

/**
 * Extract Version Info Copy A (top-right 6x3) and Copy B (bottom-left 3x6) for V7..V40.
 * Bit 0 (LSB) is top-left-most inside each block per ISO/IEC 18004 Fig 26.
 */
export function extractVersionBits(getBit: (r: number, c: number) => 0 | 1, dimension: number): {
  rawBitsA: number;
  rawBitsB: number;
} {
  // Top-right block: rows 0..5, cols dim-11 .. dim-9
  let rawBitsA = 0;
  let bitIdx = 0;
  for (let r = 0; r <= 5; r++) {
    for (let c = dimension - 11; c <= dimension - 9; c++) {
      rawBitsA |= getBit(r, c) << bitIdx;
      bitIdx++;
    }
  }

  // Bottom-left block: rows dim-11..dim-9, cols 0..5
  let rawBitsB = 0;
  bitIdx = 0;
  for (let c = 0; c <= 5; c++) {
    for (let r = dimension - 11; r <= dimension - 9; r++) {
      rawBitsB |= getBit(r, c) << bitIdx;
      bitIdx++;
    }
  }

  return { rawBitsA, rawBitsB };
}

export function decodeVersionInfo(
  getBit: (r: number, c: number) => 0 | 1,
  dimension: number,
  expectedVersion: number
): VersionInfoResult {
  if (expectedVersion < 7) {
    return {
      applicable: false,
      version: expectedVersion,
      valid: true,
      rawBitsA: 0,
      rawBitsB: 0,
      correctedBits: 0,
      hammingDistanceA: 0,
      hammingDistanceB: 0,
      copiesMatch: true,
      rawBinaryA: '',
      rawBinaryB: '',
      correctedBinary: '',
    };
  }

  const { rawBitsA, rawBitsB } = extractVersionBits(getBit, dimension);
  let best = VALID_VERSION_INFOS[0];
  let bestDistA = 99;
  let bestDistB = 99;
  let bestOverall = 99;

  for (const cand of VALID_VERSION_INFOS) {
    const dA = popcount(rawBitsA ^ cand.bits18);
    const dB = popcount(rawBitsB ^ cand.bits18);
    const minD = Math.min(dA, dB);
    if (minD < bestOverall) {
      bestOverall = minD;
      best = cand;
      bestDistA = dA;
      bestDistB = dB;
    }
  }

  return {
    applicable: true,
    version: bestOverall <= 3 ? best.version : expectedVersion,
    valid: bestOverall <= 3,
    rawBitsA,
    rawBitsB,
    correctedBits: best.bits18,
    hammingDistanceA: bestDistA,
    hammingDistanceB: bestDistB,
    copiesMatch: rawBitsA === rawBitsB,
    rawBinaryA: rawBitsA.toString(2).padStart(18, '0'),
    rawBinaryB: rawBitsB.toString(2).padStart(18, '0'),
    correctedBinary: best.bits18.toString(2).padStart(18, '0'),
  };
}
