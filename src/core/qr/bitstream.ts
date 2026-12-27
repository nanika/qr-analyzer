import type { BitstreamResult, DecodedSegment, SegmentMode } from '../types';
import { ALPHANUMERIC_CHARS, ECI_NAMES, getCharCountBits } from './tables';
import { getCoreT, type Locale } from '../../i18n';

class BitReader {
  private bitPos = 0;
  private readonly bytes: number[];
  private readonly t: ReturnType<typeof getCoreT>;

  constructor(bytes: number[], t: ReturnType<typeof getCoreT>) {
    this.bytes = bytes;
    this.t = t;
  }

  get offset(): number {
    return this.bitPos;
  }

  get remaining(): number {
    return this.bytes.length * 8 - this.bitPos;
  }

  readBits(count: number): number {
    if (count === 0) return 0;
    if (count > this.remaining) {
      throw new Error(this.t('core.bitstream.insufficientBits', { need: count, remaining: this.remaining }));
    }
    let val = 0;
    for (let i = 0; i < count; i++) {
      const byteIdx = this.bitPos >> 3;
      const bitIdx = 7 - (this.bitPos & 7);
      const bit = (this.bytes[byteIdx] >> bitIdx) & 1;
      val = (val << 1) | bit;
      this.bitPos++;
    }
    return val;
  }

  sliceBitsString(start: number, length: number): string {
    const end = Math.min(start + length, this.bytes.length * 8);
    let s = '';
    for (let p = start; p < end; p++) {
      const byteIdx = p >> 3;
      const bitIdx = 7 - (p & 7);
      s += ((this.bytes[byteIdx] >> bitIdx) & 1).toString();
    }
    return s;
  }
}

function decodeTextWithEncoding(bytes: number[], encoding: string): { text: string; replacements: number } {
  const arr = new Uint8Array(bytes);
  try {
    const decoder = new TextDecoder(encoding, { fatal: false });
    const text = decoder.decode(arr);
    let replacements = 0;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 0xfffd) replacements++;
    }
    return { text, replacements };
  } catch {
    return { text: bytes.map((b) => String.fromCharCode(b)).join(''), replacements: 0 };
  }
}

/** Detect best text encoding when no ECI is explicitly set */
function detectEncoding(bytes: number[]): string {
  if (bytes.length === 0) return 'utf-8';
  // Check UTF-8 strict validity first
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    return 'utf-8';
  } catch {
    // Check Shift_JIS strict validity
    try {
      new TextDecoder('shift_jis', { fatal: true }).decode(new Uint8Array(bytes));
      return 'shift_jis';
    } catch {
      return 'iso-8859-1';
    }
  }
}

function eciToDecoderLabel(eci: number): string {
  switch (eci) {
    case 3: return 'iso-8859-1';
    case 20: return 'shift_jis';
    case 23: return 'windows-1252';
    case 25: return 'utf-16be';
    case 26: return 'utf-8';
    case 27: return 'utf-8';
    case 28: return 'big5';
    case 29: return 'gb18030';
    case 30: return 'euc-kr';
    default: return 'utf-8';
  }
}

function modeBitsToInfo(
  bits: number,
  t: ReturnType<typeof getCoreT>
): { mode: SegmentMode; label: string } {
  switch (bits) {
    case 0b0001: return { mode: 'numeric', label: t('core.bitstream.modes.numeric') };
    case 0b0010: return { mode: 'alphanumeric', label: t('core.bitstream.modes.alphanumeric') };
    case 0b0100: return { mode: 'byte', label: t('core.bitstream.modes.byte') };
    case 0b1000: return { mode: 'kanji', label: t('core.bitstream.modes.kanji') };
    case 0b0111: return { mode: 'eci', label: t('core.bitstream.modes.eci') };
    case 0b0011: return { mode: 'structuredAppend', label: t('core.bitstream.modes.structuredAppend') };
    case 0b0101: return { mode: 'fnc1First', label: t('core.bitstream.modes.fnc1First') };
    case 0b1001: return { mode: 'fnc1Second', label: t('core.bitstream.modes.fnc1Second') };
    case 0b0000: return { mode: 'terminator', label: t('core.bitstream.modes.terminator') };
    default:
      return {
        mode: 'unknown',
        label: t('core.bitstream.modes.unknown', { bits: bits.toString(2).padStart(4, '0') }),
      };
  }
}

/** Decode QR 13-bit Kanji segment bytes into UTF-8 text via Shift_JIS */
function decodeKanjiValue(val13: number): number[] {
  const high = Math.floor(val13 / 0xc0);
  const low = val13 % 0xc0;
  let sjis = (high << 8) | low;
  if (sjis + 0x8140 <= 0x9ffc) {
    sjis += 0x8140;
  } else {
    sjis += 0xc140;
  }
  return [(sjis >> 8) & 0xff, sjis & 0xff];
}

export function decodeBitstream(
  dataCodewords: number[],
  version: number,
  remainderBits: number[],
  locale?: Locale
): BitstreamResult {
  const t = getCoreT(locale);
  const reader = new BitReader(dataCodewords, t);
  const segments: DecodedSegment[] = [];
  const errors: string[] = [];
  let terminatorPresent = false;
  let activeEci: number | undefined;
  let activeEncoding: string | undefined;
  const collectedByteChunks: number[] = [];

  while (reader.remaining >= 4) {
    const startOffset = reader.offset;
    const modeVal = reader.readBits(4);
    const { mode, label } = modeBitsToInfo(modeVal, t);
    const modeBits = modeVal.toString(2).padStart(4, '0');

    if (mode === 'terminator') {
      terminatorPresent = true;
      segments.push({
        index: segments.length,
        mode,
        modeBits,
        modeLabel: label,
        bitOffset: startOffset,
        bitLength: 4,
        countBitsLength: 0,
        charCount: 0,
        rawBytes: [],
        rawBitsPreview: '0000',
        text: '',
      });
      break;
    }

    try {
      if (mode === 'eci') {
        const firstByte = reader.readBits(8);
        let eciVal = 0;
        if ((firstByte & 0x80) === 0) {
          eciVal = firstByte & 0x7f;
        } else if ((firstByte & 0xc0) === 0x80) {
          const second = reader.readBits(8);
          eciVal = ((firstByte & 0x3f) << 8) | second;
        } else if ((firstByte & 0xe0) === 0xc0) {
          const second = reader.readBits(16);
          eciVal = ((firstByte & 0x1f) << 16) | second;
        } else {
          throw new Error(t('core.bitstream.invalidEci', { hex: firstByte.toString(16) }));
        }
        activeEci = eciVal;
        activeEncoding = eciToDecoderLabel(eciVal);
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength: 0,
          charCount: 0,
          rawBytes: [],
          rawBitsPreview: reader.sliceBitsString(startOffset, Math.min(len, 64)),
          text: '',
          eciAssignment: eciVal,
          eciName: ECI_NAMES[eciVal] ?? `ECI #${eciVal}`,
        });
      } else if (mode === 'structuredAppend') {
        const seq = reader.readBits(4);
        const total = reader.readBits(4);
        const parity = reader.readBits(8);
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength: 0,
          charCount: 0,
          rawBytes: [parity],
          rawBitsPreview: reader.sliceBitsString(startOffset, len),
          text: '',
          structuredAppend: {
            sequenceIndex: seq + 1,
            totalCount: total + 1,
            parity,
          },
        });
      } else if (mode === 'fnc1First') {
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: 4,
          countBitsLength: 0,
          charCount: 0,
          rawBytes: [],
          rawBitsPreview: modeBits,
          text: '',
        });
      } else if (mode === 'fnc1Second') {
        const appId = reader.readBits(8);
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength: 0,
          charCount: 0,
          rawBytes: [appId],
          rawBitsPreview: reader.sliceBitsString(startOffset, len),
          text: `[AI: ${appId}]`,
        });
      } else if (mode === 'numeric') {
        const countBitsLength = getCharCountBits('numeric', version);
        const charCount = reader.readBits(countBitsLength);
        let text = '';
        let rem = charCount;
        while (rem >= 3) {
          const val = reader.readBits(10);
          text += val.toString(10).padStart(3, '0');
          rem -= 3;
        }
        if (rem === 2) {
          const val = reader.readBits(7);
          text += val.toString(10).padStart(2, '0');
        } else if (rem === 1) {
          const val = reader.readBits(4);
          text += val.toString(10);
        }
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength,
          charCount,
          rawBytes: Array.from(new TextEncoder().encode(text)),
          rawBitsPreview: reader.sliceBitsString(startOffset, Math.min(len, 64)),
          text,
        });
      } else if (mode === 'alphanumeric') {
        const countBitsLength = getCharCountBits('alphanumeric', version);
        const charCount = reader.readBits(countBitsLength);
        let text = '';
        let rem = charCount;
        while (rem >= 2) {
          const val = reader.readBits(11);
          text += ALPHANUMERIC_CHARS[Math.floor(val / 45)] ?? '?';
          text += ALPHANUMERIC_CHARS[val % 45] ?? '?';
          rem -= 2;
        }
        if (rem === 1) {
          const val = reader.readBits(6);
          text += ALPHANUMERIC_CHARS[val] ?? '?';
        }
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength,
          charCount,
          rawBytes: Array.from(new TextEncoder().encode(text)),
          rawBitsPreview: reader.sliceBitsString(startOffset, Math.min(len, 64)),
          text,
        });
      } else if (mode === 'byte') {
        const countBitsLength = getCharCountBits('byte', version);
        const charCount = reader.readBits(countBitsLength);
        const rawBytes: number[] = [];
        for (let i = 0; i < charCount; i++) {
          rawBytes.push(reader.readBits(8));
        }
        collectedByteChunks.push(...rawBytes);
        const enc = activeEncoding ?? detectEncoding(rawBytes);
        const decoded = decodeTextWithEncoding(rawBytes, enc);
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength,
          charCount,
          rawBytes,
          rawBitsPreview: reader.sliceBitsString(startOffset, Math.min(len, 64)),
          text: decoded.text,
          eciAssignment: activeEci,
          eciName: activeEci !== undefined ? (ECI_NAMES[activeEci] ?? `ECI #${activeEci}`) : enc.toUpperCase(),
        });
      } else if (mode === 'kanji') {
        const countBitsLength = getCharCountBits('kanji', version);
        const charCount = reader.readBits(countBitsLength);
        const sjisBytes: number[] = [];
        for (let i = 0; i < charCount; i++) {
          const val13 = reader.readBits(13);
          sjisBytes.push(...decodeKanjiValue(val13));
        }
        const decoded = decodeTextWithEncoding(sjisBytes, 'shift_jis');
        const len = reader.offset - startOffset;
        segments.push({
          index: segments.length,
          mode,
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: len,
          countBitsLength,
          charCount,
          rawBytes: sjisBytes,
          rawBitsPreview: reader.sliceBitsString(startOffset, Math.min(len, 64)),
          text: decoded.text,
          eciName: t('core.bitstream.kanjiCharset'),
        });
      } else {
        errors.push(t('core.bitstream.unknownModeError', { bits: modeBits, offset: startOffset }));
        segments.push({
          index: segments.length,
          mode: 'unknown',
          modeBits,
          modeLabel: label,
          bitOffset: startOffset,
          bitLength: 4,
          countBitsLength: 0,
          charCount: 0,
          rawBytes: [],
          rawBitsPreview: modeBits,
          text: '',
          warning: t('core.bitstream.unknownModeWarning'),
        });
        break;
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : t('core.bitstream.genericError'));
      break;
    }
  }

  const usedBits = reader.offset;
  // Advance to byte boundary and inspect padding codewords (expected 0xEC, 0x11 alternating)
  const padStartByte = Math.ceil(usedBits / 8);
  const paddingBytes = dataCodewords.slice(padStartByte);
  let paddingValid = true;
  for (let i = 0; i < paddingBytes.length; i++) {
    const expected = i % 2 === 0 ? 0xec : 0x11;
    if (paddingBytes[i] !== expected) {
      paddingValid = false;
      break;
    }
  }

  const totalDataBitsCapacity = dataCodewords.length * 8;
  const primaryText = segments
    .filter((s) => s.mode !== 'terminator' && s.mode !== 'eci' && s.mode !== 'structuredAppend' && s.mode !== 'fnc1First')
    .map((s) => s.text)
    .join('');

  // Encoding variants for Byte segments comparison
  const encodingSourceBytes = collectedByteChunks.length > 0 ? collectedByteChunks : Array.from(new TextEncoder().encode(primaryText));
  const bestEnc = activeEncoding ?? detectEncoding(encodingSourceBytes);
  const candidates = [
    { encoding: 'utf-8', label: 'UTF-8' },
    { encoding: 'shift_jis', label: 'Shift_JIS (CP932)' },
    { encoding: 'iso-8859-1', label: 'ISO-8859-1 (Latin-1)' },
    { encoding: 'windows-1252', label: 'Windows-1252' },
    { encoding: 'euc-jp', label: 'EUC-JP' },
  ];
  const encodingVariants = candidates.map((c) => {
    const r = decodeTextWithEncoding(encodingSourceBytes, c.encoding);
    return {
      encoding: c.encoding,
      label: c.label,
      text: r.text,
      replacementCount: r.replacements,
      recommended: c.encoding === bestEnc,
    };
  });

  return {
    segments,
    totalDataBitsCapacity,
    usedBits,
    terminatorPresent,
    paddingBytes,
    paddingValid,
    remainderBits,
    remainderBitCount: remainderBits.length,
    utilizationRatio: totalDataBitsCapacity > 0 ? Math.min(1, usedBits / totalDataBitsCapacity) : 0,
    primaryText,
    allRawDataBytes: dataCodewords.slice(),
    encodingVariants,
    errors,
  };
}
