import type {
  CodewordMeta,
  DetectedCorners,
  ECLevel,
  ErasureSimulationResult,
  FormatInfoResult,
  MaskPenaltyBreakdown,
  ModuleSample,
  QRAnalysisResult,
  RSBlockResult,
  SamplingParams,
  VersionInfoResult,
} from './types';
import { DEFAULT_SAMPLING_PARAMS } from './types';
import { decodeBitstream } from './qr/bitstream';
import { decodeFormatInfo, decodeVersionInfo, encodeFormatInfo } from './qr/formatVersion';
import {
  buildFunctionRoleMap,
  buildInterleaveMapping,
  evaluateAllMasks,
  getDataBitCoords,
} from './qr/matrix';
import { rsDecodeBlock } from './qr/reedSolomon';
import { dimensionToVersion, evaluateMask, versionToDimension } from './qr/tables';
import { detectQRCandidates } from './image/detect';
import { estimateSharpness, rgbaToGray } from './image/preprocess';
import { buildModulesFromRaw, renderRectifiedDataUrl, sampleModuleGrid, type RawSampleGrid } from './image/sample';
import { buildQualityReport } from './analyze/quality';
import { analyzePayload } from './analyze/payload';
import { getCoreT, type Locale } from '../i18n';

function generateId(): string {
  return `qr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Core structural decoding stage: takes a classified ModuleSample grid and extracts
 * Format Info, Version Info, masks, codewords, RS error correction, bitstream, quality, and payload.
 * Used both for initial analysis and for instant re-analysis when user adjusts dot thresholds.
 */
function runStructuralDecode(
  baseModules: ModuleSample[][],
  dimension: number,
  raw: RawSampleGrid,
  imageSharpness: number,
  detection: DetectedCorners | undefined,
  forceMirrored = false,
  locale?: Locale
): {
  stage: QRAnalysisResult['stage'];
  stageMessage: string;
  version: number;
  modules: ModuleSample[][];
  formatInfo: FormatInfoResult;
  versionInfo: VersionInfoResult;
  ecLevel?: ECLevel;
  maskPattern?: number;
  maskPenalties: MaskPenaltyBreakdown[];
  codewords: CodewordMeta[];
  rsBlocks: RSBlockResult[];
  totalCorrectedCodewords: number;
  totalErrorCapacity: number;
  totalCorrectedBits: number;
  bitstream?: QRAnalysisResult['bitstream'];
  quality: QRAnalysisResult['quality'];
  payload?: QRAnalysisResult['payload'];
  warnings: string[];
} {
  const t = getCoreT(locale);
  const warnings: string[] = [];
  const version = Math.max(1, Math.min(40, dimensionToVersion(dimension)));
  const effDim = versionToDimension(version);

  // Clone modules (transposed if mirrored test)
  const modules: ModuleSample[][] = Array.from({ length: effDim }, (_, r) =>
    Array.from({ length: effDim }, (_, c) => {
      const sr = forceMirrored ? c : r;
      const sc = forceMirrored ? r : c;
      return { ...baseModules[sr][sc], row: r, col: c };
    })
  );

  const getObsBit = (r: number, c: number): 0 | 1 => modules[r][c].observedBit;

  // 1. Assign function pattern roles
  const roles = buildFunctionRoleMap(version, effDim);
  for (let r = 0; r < effDim; r++) {
    for (let c = 0; c < effDim; c++) {
      modules[r][c].role = roles[r][c];
    }
  }

  // 2. Decode Format Info (BCH 15,5)
  const formatInfo = decodeFormatInfo(getObsBit, effDim);
  // 3. Decode Version Info (BCH 18,6 for V7+)
  const versionInfo = decodeVersionInfo(getObsBit, effDim, version);

  if (!formatInfo.valid) {
    warnings.push(
      t('core.analyze.formatExceeded', {
        dA: formatInfo.hammingDistanceA,
        dB: formatInfo.hammingDistanceB,
      })
    );
  } else if (!formatInfo.copiesMatch) {
    warnings.push(t('core.analyze.formatRepaired'));
  }
  if (versionInfo.applicable && !versionInfo.valid) {
    warnings.push(t('core.analyze.versionInvalid'));
  }

  const ecLevel = formatInfo.ecLevel;
  const maskPattern = formatInfo.maskPattern;

  // 4. Mark mask bits & unmasked observed bits on data area
  const unmaskedMatrix: (0 | 1)[][] = Array.from({ length: effDim }, (_, r) =>
    Array.from({ length: effDim }, (_, c) => {
      const m = modules[r][c];
      if (roles[r][c] === 'data') {
        const mb: 0 | 1 = evaluateMask(maskPattern, r, c) ? 1 : 0;
        m.maskBit = mb;
        m.unmaskedBit = ((m.observedBit ^ mb) & 1) as 0 | 1;
        return m.unmaskedBit;
      }
      return m.observedBit;
    })
  );

  // 5. Evaluate all 8 mask penalty scores (ISO Rule 1-4)
  const maskPenalties = evaluateAllMasks(version, effDim, unmaskedMatrix, maskPattern, (m) =>
    encodeFormatInfo(ecLevel, m)
  );

  // 6. Map data bits in exact zigzag order to interleaved codewords & RS blocks
  const dataCoords = getDataBitCoords(version, effDim);
  const mapping = buildInterleaveMapping(version, ecLevel);
  const totalCw = mapping.totalDataCodewords + mapping.totalECCodewords;
  const interleavedObs = new Array<number>(totalCw).fill(0);
  const codewords: CodewordMeta[] = [];

  for (let cwIdx = 0; cwIdx < totalCw; cwIdx++) {
    const info = mapping.toBlock[cwIdx];
    const cells: Array<{ row: number; col: number }> = [];
    let val = 0;
    let ambBits = 0;
    let minConf = 1;

    for (let bit = 0; bit < 8; bit++) {
      const coord = dataCoords[cwIdx * 8 + bit];
      if (!coord) continue;
      cells.push(coord);
      const cell = modules[coord.row][coord.col];
      cell.role = info.isEC ? 'ec' : 'data';
      cell.interleavedCodewordIndex = cwIdx;
      cell.blockIndex = info.blockIndex;
      cell.blockCodewordIndex = info.blockCodewordIndex;
      cell.bitInCodeword = bit;

      const uBit = cell.unmaskedBit ?? cell.observedBit;
      val = (val << 1) | uBit;
      if (cell.dotClass === 'ambiguous') ambBits++;
      if (cell.confidence < minConf) minConf = cell.confidence;
    }

    interleavedObs[cwIdx] = val;
    codewords.push({
      interleavedIndex: cwIdx,
      blockIndex: info.blockIndex,
      blockCodewordIndex: info.blockCodewordIndex,
      isEC: info.isEC,
      observedValue: val,
      correctedValue: val,
      wasCorrected: false,
      ambiguousBits: ambBits,
      minConfidence: minConf,
      cells,
    });
  }

  // Mark remainder bits
  const remainderBits: number[] = [];
  for (let i = totalCw * 8; i < dataCoords.length; i++) {
    const coord = dataCoords[i];
    if (!coord) continue;
    const cell = modules[coord.row][coord.col];
    cell.role = 'remainder';
    remainderBits.push(cell.unmaskedBit ?? cell.observedBit);
  }

  // 7. De-interleave & Reed-Solomon decode each block
  const rsBlocks: RSBlockResult[] = [];
  const correctedDataStream: number[] = [];
  let totalCorrectedCodewords = 0;
  let totalErrorCapacity = 0;
  let allBlocksOk = true;

  for (const blk of mapping.blocks) {
    const obsBytes = blk.interleavedIndices.map((idx) => interleavedObs[idx]);
    const res = rsDecodeBlock(
      obsBytes,
      blk.dataCodewords,
      blk.ecCodewords,
      blk.blockIndex,
      blk.group,
      [],
      locale
    );
    rsBlocks.push(res);
    totalErrorCapacity += res.maxCorrectableErrors;
    if (res.success) {
      totalCorrectedCodewords += res.errorCount;
      correctedDataStream.push(...res.correctedBytes.slice(0, blk.dataCodewords));
      for (let i = 0; i < res.correctedBytes.length; i++) {
        const cwIdx = blk.interleavedIndices[i];
        codewords[cwIdx].correctedValue = res.correctedBytes[i];
        codewords[cwIdx].wasCorrected = res.correctedBytes[i] !== res.observedBytes[i];
      }
    } else {
      allBlocksOk = false;
      correctedDataStream.push(...res.observedBytes.slice(0, blk.dataCodewords));
    }
  }

  // 8. Propagate corrected bit values back onto ModuleSample matrix for diff overlay!
  let totalCorrectedBits = 0;
  for (const cw of codewords) {
    for (let bit = 0; bit < 8; bit++) {
      const coord = cw.cells[bit];
      if (!coord) continue;
      const cell = modules[coord.row][coord.col];
      const corrUnmaskedBit = ((cw.correctedValue >> (7 - bit)) & 1) as 0 | 1;
      const corrMaskedBit = ((corrUnmaskedBit ^ (cell.maskBit ?? 0)) & 1) as 0 | 1;
      cell.correctedBit = corrMaskedBit;
      cell.wasCorrected = corrMaskedBit !== cell.observedBit;
      if (cell.wasCorrected) totalCorrectedBits++;
    }
  }

  // Also mark BCH-corrected Format Info bits on Copy A & Copy B
  const markFormatCorrected = (bits: number) => {
    const coordsA: Array<[number, number]> = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i++) {
      const b = ((bits >> (14 - i)) & 1) as 0 | 1;
      const [r, c] = coordsA[i];
      modules[r][c].correctedBit = b;
      modules[r][c].wasCorrected = b !== modules[r][c].observedBit;
      if (modules[r][c].wasCorrected) totalCorrectedBits++;
    }
    for (let i = 0; i < 7; i++) {
      const b = ((bits >> (14 - i)) & 1) as 0 | 1;
      const cell = modules[effDim - 1 - i][8];
      cell.correctedBit = b;
      cell.wasCorrected = b !== cell.observedBit;
      if (cell.wasCorrected) totalCorrectedBits++;
    }
    for (let i = 0; i < 8; i++) {
      const b = ((bits >> (7 - i)) & 1) as 0 | 1;
      const cell = modules[8][effDim - 8 + i];
      cell.correctedBit = b;
      cell.wasCorrected = b !== cell.observedBit;
      if (cell.wasCorrected) totalCorrectedBits++;
    }
  };
  if (formatInfo.valid) markFormatCorrected(formatInfo.correctedBits);

  // 9. Decode bitstream & payload
  const bitstream = decodeBitstream(correctedDataStream, version, remainderBits, locale);
  const payload = allBlocksOk && bitstream.primaryText
    ? analyzePayload(bitstream.primaryText, bitstream.segments, locale)
    : undefined;

  // 10. Quality report
  const quality = buildQualityReport(
    modules,
    version,
    effDim,
    raw.globalThreshold,
    raw.quietZone,
    imageSharpness,
    detection,
    totalCorrectedCodewords,
    totalErrorCapacity,
    allBlocksOk,
    locale
  );

  let stage: QRAnalysisResult['stage'] = 'decoded';
  let stageMessage: string = t('core.analyze.stageDecoded', { version, ecLevel, mask: maskPattern });
  if (!formatInfo.valid) {
    stage = 'sampled-only';
    stageMessage = t('core.analyze.stageFormatFailed');
  } else if (!allBlocksOk) {
    stage = 'rs-failed';
    stageMessage = t('core.analyze.stageRsFailed');
  } else if (totalCorrectedCodewords > 0) {
    stageMessage = t('core.analyze.stageDecodedRepaired', {
      codewords: totalCorrectedCodewords,
      bits: totalCorrectedBits,
    });
  }

  return {
    stage,
    stageMessage,
    version,
    modules,
    formatInfo,
    versionInfo,
    ecLevel,
    maskPattern,
    maskPenalties,
    codewords,
    rsBlocks,
    totalCorrectedCodewords,
    totalErrorCapacity,
    totalCorrectedBits,
    bitstream,
    quality,
    payload,
    warnings,
  };
}

export interface CandidateSummary {
  id: number;
  label: string;
  version: number;
  dimension: number;
  inverted: boolean;
}

/**
 * Full image analysis entry point.
 */
export function analyzeImageData(
  imageData: ImageData,
  sourceName: string,
  sourceType: QRAnalysisResult['sourceType'],
  originalImageUrl: string,
  samplingParams: SamplingParams = DEFAULT_SAMPLING_PARAMS,
  candidateIndex = 0,
  locale?: Locale
): { result: QRAnalysisResult; candidateCount: number; candidates: CandidateSummary[] } {
  const t = getCoreT(locale);
  const t0 = performance.now();
  const { width, height, data } = imageData;
  const gray = rgbaToGray(data, width, height);
  const sharpness = estimateSharpness(gray);

  const decodeCandidate = (
    item: ReturnType<typeof detectQRCandidates>[number]
  ) => {
    const { dimension, homography, candidate } = item;
    const corners: DetectedCorners = { ...candidate.corners };
    const raw = sampleModuleGrid(gray, homography, dimension, corners.inverted, samplingParams);
    const baseModules = buildModulesFromRaw(raw, samplingParams);

    let decoded = runStructuralDecode(baseModules, dimension, raw, sharpness, corners, false, locale);

    // If normal decode failed, try mirrored (transposed) QR automatically
    if (decoded.stage !== 'decoded') {
      const mirroredTry = runStructuralDecode(
        baseModules,
        dimension,
        raw,
        sharpness,
        { ...corners, mirrored: true },
        true,
        locale
      );
      if (mirroredTry.stage === 'decoded' || (mirroredTry.formatInfo.valid && !decoded.formatInfo.valid)) {
        decoded = mirroredTry;
        corners.mirrored = true;
        decoded.warnings.unshift(t('core.analyze.mirroredAuto'));
      }
    }

    if (corners.inverted) {
      decoded.warnings.unshift(t('core.analyze.invertedAuto'));
    }

    return { item, corners, raw, decoded };
  };

  let detected = detectQRCandidates(data, gray, { thorough: false, locale });

  const pickBestIndex = (list: typeof detected) => {
    if (list.length === 0) return null;
    if (candidateIndex > 0) {
      const idx = Math.min(candidateIndex, list.length - 1);
      return { idx, evaluated: decodeCandidate(list[idx]) };
    }
    let bestIdx = 0;
    let bestEval = decodeCandidate(list[0]);
    if (bestEval.decoded.stage === 'decoded') {
      return { idx: 0, evaluated: bestEval };
    }
    for (let i = 1; i < list.length; i++) {
      const ev = decodeCandidate(list[i]);
      const evDecoded = ev.decoded.stage === 'decoded';
      const bestDecoded = bestEval.decoded.stage === 'decoded';
      if (
        (evDecoded && !bestDecoded) ||
        (!bestDecoded && ev.decoded.formatInfo.valid && !bestEval.decoded.formatInfo.valid)
      ) {
        bestIdx = i;
        bestEval = ev;
        if (evDecoded) break;
      }
    }
    return { idx: bestIdx, evaluated: bestEval };
  };

  let picked = pickBestIndex(detected);

  // If fast pass failed to decode, run thorough multi-angle/perspective search for still images
  if ((!picked || picked.evaluated.decoded.stage !== 'decoded') && sourceType !== 'camera') {
    const thoroughDetected = detectQRCandidates(data, gray, { thorough: true, locale });
    const thoroughPicked = pickBestIndex(thoroughDetected);
    if (
      thoroughPicked &&
      (!picked ||
        thoroughPicked.evaluated.decoded.stage === 'decoded' ||
        (thoroughPicked.evaluated.decoded.formatInfo.valid && !picked.evaluated.decoded.formatInfo.valid))
    ) {
      detected = thoroughDetected;
      picked = thoroughPicked;
    }
  }

  if (!picked || detected.length === 0) {
    return {
      candidateCount: 0,
      candidates: [],
      result: {
        id: generateId(),
        timestamp: Date.now(),
        sourceName,
        sourceType,
        stage: 'failed-detection',
        stageMessage: t('core.analyze.failedDetection'),
        imageWidth: width,
        imageHeight: height,
        originalImageUrl,
        rectifiedMarginModules: 2,
        samplingParams: { ...samplingParams },
        dimension: 0,
        modules: [],
        maskPenalties: [],
        codewords: [],
        rsBlocks: [],
        totalCorrectedCodewords: 0,
        totalErrorCapacity: 0,
        totalCorrectedBits: 0,
        warnings: [
          t('core.analyze.failedHintFinder'),
          t('core.analyze.failedHintGlare'),
        ],
        elapsedMs: performance.now() - t0,
      },
    };
  }

  // Reorder so the auto-selected best candidate is at index 0 when candidateIndex === 0
  if (candidateIndex === 0 && picked.idx > 0) {
    const [winner] = detected.splice(picked.idx, 1);
    detected.unshift(winner);
  }

  const candidates: CandidateSummary[] = detected.map((d, idx) => ({
    id: idx,
    label: d.candidate.label,
    version: dimensionToVersion(d.dimension),
    dimension: d.dimension,
    inverted: d.candidate.corners.inverted,
  }));
  const { item: chosen, corners, raw, decoded } = picked.evaluated;
  const { dimension, homography } = chosen;

  const marginModules = 2;
  const rectifiedImageUrl = renderRectifiedDataUrl(data, width, height, homography, dimension, marginModules);

  return {
    candidateCount: detected.length,
    candidates,
    result: {
      id: generateId(),
      timestamp: Date.now(),
      sourceName,
      sourceType,
      ...decoded,
      imageWidth: width,
      imageHeight: height,
      originalImageUrl,
      rectifiedImageUrl,
      rectifiedMarginModules: marginModules,
      detection: corners,
      homography,
      samplingParams: { ...samplingParams },
      dimension,
      elapsedMs: performance.now() - t0,
      _rawSamples: {
        luminance: raw.luminance,
        rawLuminance: raw.rawLuminance,
        stdDev: raw.stdDev,
        localThreshold: raw.localThreshold,
        edgeBleed: raw.edgeBleed,
        globalThreshold: raw.globalThreshold,
        quietZone: raw.quietZone,
        imageSharpness: sharpness,
      },
    },
  };
}

/**
 * Re-run dot classification and structural decode with updated thresholds or locale
 * using cached raw luminance samples (ultra-fast for real-time sliders & language switching).
 */
export function reclassifyAnalysis(
  prev: QRAnalysisResult,
  newParams: SamplingParams,
  locale?: Locale
): QRAnalysisResult {
  const t = getCoreT(locale);
  if (!prev._rawSamples || prev.dimension === 0) {
    if (prev.stage === 'failed-detection') {
      return {
        ...prev,
        stageMessage: t('core.analyze.failedDetection'),
        warnings: [t('core.analyze.failedHintFinder'), t('core.analyze.failedHintGlare')],
        samplingParams: { ...newParams },
      };
    }
    return prev;
  }
  const t0 = performance.now();
  const raw: RawSampleGrid = {
    dimension: prev.dimension,
    ...prev._rawSamples,
  };
  const baseModules = buildModulesFromRaw(raw, newParams);
  const decoded = runStructuralDecode(
    baseModules,
    prev.dimension,
    raw,
    prev._rawSamples.imageSharpness,
    prev.detection,
    prev.detection?.mirrored ?? false,
    locale
  );
  if (prev.detection?.mirrored) {
    decoded.warnings.unshift(t('core.analyze.mirroredAuto'));
  }
  if (prev.detection?.inverted) {
    decoded.warnings.unshift(t('core.analyze.invertedAuto'));
  }
  return {
    ...prev,
    ...decoded,
    samplingParams: { ...newParams },
    elapsedMs: performance.now() - t0,
  };
}

/**
 * Analyze an exact synthetic binary QR matrix (1=dark, 0=light) directly.
 * Useful for unit testing and sample inspection.
 */
export function analyzeBinaryMatrix(
  matrix: (0 | 1)[][],
  sourceName = 'synthetic-qr',
  locale?: Locale
): QRAnalysisResult {
  const dimension = matrix.length;
  const total = dimension * dimension;
  const luminance = new Float32Array(total);
  const rawLuminance = new Float32Array(total);
  const stdDev = new Float32Array(total);
  const localThreshold = new Float32Array(total);
  const edgeBleed = new Float32Array(total);

  for (let r = 0; r < dimension; r++) {
    for (let c = 0; c < dimension; c++) {
      const idx = r * dimension + c;
      const lum = matrix[r][c] === 1 ? 12 : 248;
      luminance[idx] = lum;
      rawLuminance[idx] = lum;
      stdDev[idx] = 0;
      localThreshold[idx] = 128;
      edgeBleed[idx] = 0;
    }
  }

  const quietZone = {
    topModules: 4,
    bottomModules: 4,
    leftModules: 4,
    rightModules: 4,
    minModules: 4,
    compliant: true,
    avgLuminance: 248,
  };

  const raw: RawSampleGrid = {
    dimension,
    luminance,
    rawLuminance,
    stdDev,
    localThreshold,
    edgeBleed,
    globalThreshold: 128,
    quietZone,
  };

  const params: SamplingParams = { ...DEFAULT_SAMPLING_PARAMS };
  const baseModules = buildModulesFromRaw(raw, params);
  const decoded = runStructuralDecode(baseModules, dimension, raw, 5000, undefined, false, locale);

  return {
    id: generateId(),
    timestamp: Date.now(),
    sourceName,
    sourceType: 'sample',
    ...decoded,
    imageWidth: dimension,
    imageHeight: dimension,
    originalImageUrl: '',
    rectifiedMarginModules: 2,
    samplingParams: params,
    dimension,
    elapsedMs: 1,
    _rawSamples: {
      luminance,
      rawLuminance,
      stdDev,
      localThreshold,
      edgeBleed,
      globalThreshold: 128,
      quietZone,
      imageSharpness: 5000,
    },
  };
}

/**
 * Erasure decoding simulation: flags codewords that contain at least
 * `minAmbiguousBits` ambiguous modules as known Erasures and runs Forney RS decoding.
 */
export function runErasureSimulation(
  result: QRAnalysisResult,
  minAmbiguousBits: number,
  locale?: Locale
): ErasureSimulationResult {
  if (!result.version || !result.ecLevel || result.rsBlocks.length === 0) {
    return {
      triggered: false,
      maxAmbiguousThreshold: minAmbiguousBits,
      erasedCodewordsPerBlock: [],
      totalErasedCodewords: 0,
      allBlocksDecoded: false,
      blocks: [],
    };
  }

  const mapping = buildInterleaveMapping(result.version, result.ecLevel);
  const blocks: RSBlockResult[] = [];
  const erasedCodewordsPerBlock: number[] = [];
  const dataStream: number[] = [];
  let totalErased = 0;
  let allOk = true;

  for (const blk of mapping.blocks) {
    const obsBytes = blk.interleavedIndices.map((idx) => result.codewords[idx].observedValue);
    const erasures: number[] = [];
    for (let i = 0; i < blk.interleavedIndices.length; i++) {
      const cw = result.codewords[blk.interleavedIndices[i]];
      if (cw.ambiguousBits >= minAmbiguousBits) {
        erasures.push(i);
      }
    }
    erasedCodewordsPerBlock.push(erasures.length);
    totalErased += erasures.length;

    const decoded = rsDecodeBlock(
      obsBytes,
      blk.dataCodewords,
      blk.ecCodewords,
      blk.blockIndex,
      blk.group,
      erasures,
      locale
    );
    blocks.push(decoded);
    if (!decoded.success) allOk = false;
    dataStream.push(
      ...(decoded.success ? decoded.correctedBytes : decoded.observedBytes).slice(0, blk.dataCodewords)
    );
  }

  let decodedTextPreview: string | undefined;
  if (allOk) {
    const bs = decodeBitstream(dataStream, result.version, result.bitstream?.remainderBits ?? [], locale);
    decodedTextPreview = bs.primaryText;
  }

  return {
    triggered: true,
    maxAmbiguousThreshold: minAmbiguousBits,
    erasedCodewordsPerBlock,
    totalErasedCodewords: totalErased,
    allBlocksDecoded: allOk,
    blocks,
    decodedTextPreview,
  };
}
