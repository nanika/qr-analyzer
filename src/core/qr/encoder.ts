import type { ECLevel } from '../types';
import { encodeFormatInfo, encodeVersionInfo } from './formatVersion';
import {
  buildFunctionRoleMap,
  buildInterleaveMapping,
  evaluateAllMasks,
  getDataBitCoords,
  getExpectedFunctionBit,
} from './matrix';
import { rsEncode } from './reedSolomon';
import {
  ALPHANUMERIC_CHARS,
  evaluateMask,
  getCharCountBits,
  getTotalDataCodewords,
  versionToDimension,
} from './tables';

export type EncodeSegment =
  | { mode: 'numeric'; value: string }
  | { mode: 'alphanumeric'; value: string }
  | { mode: 'byte'; value: string | Uint8Array }
  | { mode: 'eci'; eci: number }
  | { mode: 'fnc1First' }
  | { mode: 'structuredAppend'; sequenceIndex: number; totalCount: number; parity: number };

class BitWriter {
  bits: number[] = [];

  write(val: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.bits.push((val >> i) & 1);
    }
  }
}

export interface EncodedQR {
  version: number;
  dimension: number;
  ecLevel: ECLevel;
  mask: number;
  matrix: (0 | 1)[][];
}

function estimateSegmentBits(seg: EncodeSegment, version: number): number {
  switch (seg.mode) {
    case 'numeric': {
      const len = seg.value.length;
      const g = Math.floor(len / 3) * 10 + (len % 3 === 2 ? 7 : len % 3 === 1 ? 4 : 0);
      return 4 + getCharCountBits('numeric', version) + g;
    }
    case 'alphanumeric': {
      const len = seg.value.length;
      const g = Math.floor(len / 2) * 11 + (len % 2 === 1 ? 6 : 0);
      return 4 + getCharCountBits('alphanumeric', version) + g;
    }
    case 'byte': {
      const bytes = typeof seg.value === 'string' ? new TextEncoder().encode(seg.value) : seg.value;
      return 4 + getCharCountBits('byte', version) + bytes.length * 8;
    }
    case 'eci':
      return 4 + (seg.eci < 128 ? 8 : seg.eci < 16384 ? 16 : 24);
    case 'fnc1First':
      return 4;
    case 'structuredAppend':
      return 20;
  }
}

export function chooseMinVersion(segments: EncodeSegment[], ecLevel: ECLevel): number {
  for (let v = 1; v <= 40; v++) {
    const capBits = getTotalDataCodewords(v, ecLevel) * 8;
    const needed = segments.reduce((acc, s) => acc + estimateSegmentBits(s, v), 0);
    if (needed <= capBits) return v;
  }
  throw new Error('Data exceeds maximum QR Version 40 capacity');
}

export function encodeQR(
  segments: EncodeSegment[],
  ecLevel: ECLevel = 'M',
  options?: { version?: number; mask?: number }
): EncodedQR {
  const version = options?.version ?? chooseMinVersion(segments, ecLevel);
  const dimension = versionToDimension(version);
  const totalDataCw = getTotalDataCodewords(version, ecLevel);
  const totalDataBits = totalDataCw * 8;
  const estimatedNeeded = segments.reduce((acc, s) => acc + estimateSegmentBits(s, version), 0);
  if (estimatedNeeded > totalDataBits) {
    throw new Error(`Data (${estimatedNeeded} bits) exceeds Version ${version}-${ecLevel} capacity (${totalDataBits} bits)`);
  }

  const writer = new BitWriter();
  for (const seg of segments) {
    if (seg.mode === 'numeric') {
      writer.write(0b0001, 4);
      writer.write(seg.value.length, getCharCountBits('numeric', version));
      for (let i = 0; i < seg.value.length; i += 3) {
        const chunk = seg.value.slice(i, i + 3);
        const val = parseInt(chunk, 10);
        writer.write(val, chunk.length === 3 ? 10 : chunk.length === 2 ? 7 : 4);
      }
    } else if (seg.mode === 'alphanumeric') {
      writer.write(0b0010, 4);
      writer.write(seg.value.length, getCharCountBits('alphanumeric', version));
      for (let i = 0; i < seg.value.length; i += 2) {
        const a = ALPHANUMERIC_CHARS.indexOf(seg.value[i]);
        if (a < 0) throw new Error(`Invalid alphanumeric char: ${seg.value[i]}`);
        if (i + 1 < seg.value.length) {
          const b = ALPHANUMERIC_CHARS.indexOf(seg.value[i + 1]);
          if (b < 0) throw new Error(`Invalid alphanumeric char: ${seg.value[i + 1]}`);
          writer.write(a * 45 + b, 11);
        } else {
          writer.write(a, 6);
        }
      }
    } else if (seg.mode === 'byte') {
      const bytes = typeof seg.value === 'string' ? new TextEncoder().encode(seg.value) : seg.value;
      writer.write(0b0100, 4);
      writer.write(bytes.length, getCharCountBits('byte', version));
      for (const b of bytes) writer.write(b, 8);
    } else if (seg.mode === 'eci') {
      writer.write(0b0111, 4);
      if (seg.eci < 128) {
        writer.write(seg.eci, 8);
      } else if (seg.eci < 16384) {
        writer.write(0x8000 | seg.eci, 16);
      } else {
        writer.write(0xc00000 | seg.eci, 24);
      }
    } else if (seg.mode === 'fnc1First') {
      writer.write(0b0101, 4);
    } else if (seg.mode === 'structuredAppend') {
      writer.write(0b0011, 4);
      writer.write(seg.sequenceIndex & 0x0f, 4);
      writer.write(seg.totalCount & 0x0f, 4);
      writer.write(seg.parity & 0xff, 8);
    }
  }

  // Terminator (up to 4 zeros)
  const termLen = Math.min(4, totalDataBits - writer.bits.length);
  writer.write(0, termLen);

  // Align to byte boundary
  while (writer.bits.length % 8 !== 0) writer.bits.push(0);

  // Pad codewords 0xEC, 0x11
  const dataCodewords: number[] = [];
  for (let i = 0; i < writer.bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | writer.bits[i + j];
    dataCodewords.push(b);
  }
  let padIdx = 0;
  while (dataCodewords.length < totalDataCw) {
    dataCodewords.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }

  // Build blocks & RS EC codewords
  const mapping = buildInterleaveMapping(version, ecLevel);
  const interleaved = new Array<number>(mapping.totalDataCodewords + mapping.totalECCodewords).fill(0);
  let cursor = 0;
  for (const blk of mapping.blocks) {
    const slice = dataCodewords.slice(cursor, cursor + blk.dataCodewords);
    cursor += blk.dataCodewords;
    const ec = rsEncode(slice, blk.ecCodewords);
    const full = slice.concat(ec);
    for (let i = 0; i < full.length; i++) {
      interleaved[blk.interleavedIndices[i]] = full[i];
    }
  }

  // Build bit stream with remainder 0s
  const streamBits: number[] = [];
  for (const byte of interleaved) {
    for (let i = 7; i >= 0; i--) streamBits.push((byte >> i) & 1);
  }
  for (let i = 0; i < mapping.remainderBitCount; i++) streamBits.push(0);

  // Construct unmasked matrix with function patterns
  const roles = buildFunctionRoleMap(version, dimension);
  const unmasked: (0 | 1)[][] = Array.from({ length: dimension }, (_, r) =>
    Array.from({ length: dimension }, (_, c) => {
      const fixed = getExpectedFunctionBit(version, dimension, r, c);
      return fixed ?? 0;
    })
  );

  // Place version info (V7+)
  if (version >= 7) {
    const vBits = encodeVersionInfo(version);
    let idx = 0;
    for (let r = 0; r <= 5; r++) {
      for (let c = dimension - 11; c <= dimension - 9; c++) {
        unmasked[r][c] = ((vBits >> idx) & 1) as 0 | 1;
        idx++;
      }
    }
    idx = 0;
    for (let c = 0; c <= 5; c++) {
      for (let r = dimension - 11; r <= dimension - 9; r++) {
        unmasked[r][c] = ((vBits >> idx) & 1) as 0 | 1;
        idx++;
      }
    }
  }

  // Place data bits (unmasked)
  const dataCoords = getDataBitCoords(version, dimension);
  for (let i = 0; i < dataCoords.length; i++) {
    const { row, col } = dataCoords[i];
    unmasked[row][col] = (streamBits[i] ?? 0) as 0 | 1;
  }

  // Choose optimal mask (or explicit override)
  const penalties = evaluateAllMasks(version, dimension, unmasked, 0, (m) =>
    encodeFormatInfo(ecLevel, m)
  );
  let chosenMask = options?.mask;
  if (chosenMask === undefined || chosenMask < 0 || chosenMask > 7) {
    let best = penalties[0];
    for (const p of penalties) {
      if (p.total < best.total) best = p;
    }
    chosenMask = best.mask;
  }

  // Apply mask and format info
  const matrix: (0 | 1)[][] = Array.from({ length: dimension }, (_, r) =>
    Array.from({ length: dimension }, (_, c) => {
      if (roles[r][c] === 'data') {
        return ((unmasked[r][c] ^ (evaluateMask(chosenMask!, r, c) ? 1 : 0)) & 1) as 0 | 1;
      }
      return unmasked[r][c];
    })
  );

  const fmt = encodeFormatInfo(ecLevel, chosenMask);
  // Copy A
  for (let i = 0; i <= 5; i++) matrix[8][i] = ((fmt >> (14 - i)) & 1) as 0 | 1;
  matrix[8][7] = ((fmt >> 8) & 1) as 0 | 1;
  matrix[8][8] = ((fmt >> 7) & 1) as 0 | 1;
  matrix[7][8] = ((fmt >> 6) & 1) as 0 | 1;
  for (let i = 0; i <= 5; i++) matrix[5 - i][8] = ((fmt >> (5 - i)) & 1) as 0 | 1;
  // Copy B
  for (let i = 0; i <= 6; i++) matrix[dimension - 1 - i][8] = ((fmt >> (14 - i)) & 1) as 0 | 1;
  for (let i = 0; i <= 7; i++) matrix[8][dimension - 8 + i] = ((fmt >> (7 - i)) & 1) as 0 | 1;

  return { version, dimension, ecLevel, mask: chosenMask, matrix };
}
