import type { DetectedCorners, QRAnalysisResult, SamplingParams } from './types';
import { DEFAULT_SAMPLING_PARAMS } from './types';
import { dimensionToVersion } from './qr/tables';
import { detectQRCandidates } from './image/detect';
import { estimateSharpness, rgbaToGray } from './image/preprocess';
import { buildModulesFromRaw, renderRectifiedDataUrl, sampleModuleGrid } from './image/sample';
import { getCoreT, type Locale } from '../i18n';
import {
  analyzeBinaryMatrix,
  generateAnalysisId,
  reclassifyAnalysis,
  runErasureSimulation,
  runStructuralDecode,
  type CandidateSummary,
} from './structural';

export { analyzeBinaryMatrix, reclassifyAnalysis, runErasureSimulation, type CandidateSummary };

/**
 * Full image analysis entry point.
 * Set `renderRectified = false` when running inside a Web Worker (DOM-free);
 * the caller can then generate `rectifiedImageUrl` on the main thread using `result.homography`.
 */
export function analyzeImageData(
  imageData: ImageData,
  sourceName: string,
  sourceType: QRAnalysisResult['sourceType'],
  originalImageUrl: string,
  samplingParams: SamplingParams = DEFAULT_SAMPLING_PARAMS,
  candidateIndex = 0,
  locale?: Locale,
  renderRectified = true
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
        id: generateAnalysisId(),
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
  const rectifiedImageUrl = renderRectified
    ? renderRectifiedDataUrl(data, width, height, homography, dimension, marginModules)
    : undefined;

  return {
    candidateCount: detected.length,
    candidates,
    result: {
      id: generateAnalysisId(),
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
