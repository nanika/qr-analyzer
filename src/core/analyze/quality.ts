import type {
  DetectedCorners,
  ModuleRole,
  ModuleSample,
  QualityMetric,
  QualityReport,
  QuietZoneInfo,
} from '../types';
import { getExpectedFunctionBit } from '../qr/matrix';
import { getCoreT, type Locale } from '../../i18n';

function scoreToGrade(score: number): 'A' | 'B' | 'C' | 'D' | 'F' {
  if (score >= 3.5) return 'A';
  if (score >= 2.5) return 'B';
  if (score >= 1.5) return 'C';
  if (score >= 0.5) return 'D';
  return 'F';
}

export function buildQualityReport(
  modules: ModuleSample[][],
  version: number | undefined,
  dimension: number,
  globalThreshold: number,
  quietZone: QuietZoneInfo,
  imageSharpness: number,
  detection: DetectedCorners | undefined,
  totalCorrectedCodewords: number,
  totalErrorCapacity: number,
  decodeSuccess: boolean,
  locale?: Locale
): QualityReport {
  const t = getCoreT(locale);
  const histogram = new Array<number>(256).fill(0);
  const roleCounts: Record<ModuleRole, { total: number; ambiguous: number; corrected: number }> = {
    finder: { total: 0, ambiguous: 0, corrected: 0 },
    separator: { total: 0, ambiguous: 0, corrected: 0 },
    timing: { total: 0, ambiguous: 0, corrected: 0 },
    alignment: { total: 0, ambiguous: 0, corrected: 0 },
    darkModule: { total: 0, ambiguous: 0, corrected: 0 },
    format: { total: 0, ambiguous: 0, corrected: 0 },
    version: { total: 0, ambiguous: 0, corrected: 0 },
    data: { total: 0, ambiguous: 0, corrected: 0 },
    ec: { total: 0, ambiguous: 0, corrected: 0 },
    remainder: { total: 0, ambiguous: 0, corrected: 0 },
  };

  let whiteCount = 0;
  let blackCount = 0;
  let ambiguousCount = 0;
  const whiteLums: number[] = [];
  const blackLums: number[] = [];
  let minMod = 1;
  let fixedTotal = 0;
  let fixedMismatch = 0;

  for (let r = 0; r < dimension; r++) {
    for (let c = 0; c < dimension; c++) {
      const m = modules[r][c];
      const bin = Math.max(0, Math.min(255, Math.round(m.luminance)));
      histogram[bin]++;

      if (m.dotClass === 'white') whiteCount++;
      else if (m.dotClass === 'black') blackCount++;
      else ambiguousCount++;

      if (m.observedBit === 0) whiteLums.push(m.luminance);
      else blackLums.push(m.luminance);

      if (m.role) {
        roleCounts[m.role].total++;
        if (m.dotClass === 'ambiguous') roleCounts[m.role].ambiguous++;
        if (m.wasCorrected) roleCounts[m.role].corrected++;
      }

      if (version !== undefined) {
        const expected = getExpectedFunctionBit(version, dimension, r, c);
        if (expected !== null) {
          fixedTotal++;
          if (m.observedBit !== expected) fixedMismatch++;
        }
      }
    }
  }

  const mean = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const std = (arr: number[], avg: number) =>
    arr.length ? Math.sqrt(arr.reduce((a, b) => a + (b - avg) ** 2, 0) / arr.length) : 0;

  const whiteMean = mean(whiteLums);
  const blackMean = mean(blackLums);
  const whiteStd = std(whiteLums, whiteMean);
  const blackStd = std(blackLums, blackMean);
  const symbolContrast = Math.max(0, (whiteMean - blackMean) / 255);

  const range = Math.max(1, whiteMean - blackMean);
  for (let r = 0; r < dimension; r++) {
    for (let c = 0; c < dimension; c++) {
      const mod = (2 * Math.abs(modules[r][c].luminance - globalThreshold)) / range;
      if (mod < minMod) minMod = mod;
    }
  }
  minMod = Math.max(0, Math.min(1, minMod));

  // Axial nonuniformity from corner lengths
  let axialNonuniformity = 0;
  let gridNonuniformity = 0;
  if (detection) {
    const wTop = Math.hypot(detection.topRight.x - detection.topLeft.x, detection.topRight.y - detection.topLeft.y);
    const wBot = Math.hypot(detection.bottomRight.x - detection.bottomLeft.x, detection.bottomRight.y - detection.bottomLeft.y);
    const hLeft = Math.hypot(detection.bottomLeft.x - detection.topLeft.x, detection.bottomLeft.y - detection.topLeft.y);
    const hRight = Math.hypot(detection.bottomRight.x - detection.topRight.x, detection.bottomRight.y - detection.topRight.y);
    const avgW = (wTop + wBot) / 2;
    const avgH = (hLeft + hRight) / 2;
    axialNonuniformity = Math.abs(avgW - avgH) / Math.max(1, (avgW + avgH) / 2);
    const perspDiff = Math.max(Math.abs(wTop - wBot) / Math.max(1, avgW), Math.abs(hLeft - hRight) / Math.max(1, avgH));
    gridNonuniformity = Math.min(1, perspDiff);
  }

  // Fixed pattern damage score (0..4)
  const fixedDamageRatio = fixedTotal > 0 ? fixedMismatch / fixedTotal : 0;
  const fixedScore =
    fixedDamageRatio === 0 ? 4 : fixedDamageRatio < 0.01 ? 3 : fixedDamageRatio < 0.03 ? 2 : fixedDamageRatio < 0.07 ? 1 : 0;

  // Symbol contrast score (ISO 15415 thresholds)
  const contrastScore =
    symbolContrast >= 0.7 ? 4 : symbolContrast >= 0.55 ? 3 : symbolContrast >= 0.4 ? 2 : symbolContrast >= 0.2 ? 1 : 0;

  // Ambiguity rate score
  const total = dimension * dimension;
  const ambRatio = ambiguousCount / Math.max(1, total);
  const ambScore =
    ambRatio <= 0.005 ? 4 : ambRatio <= 0.02 ? 3 : ambRatio <= 0.06 ? 2 : ambRatio <= 0.12 ? 1 : 0;

  // Unused Error Correction (UEC) score
  const uecRatio = !decodeSuccess
    ? 0
    : totalErrorCapacity > 0
      ? Math.max(0, 1 - totalCorrectedCodewords / totalErrorCapacity)
      : 1;
  const uecScore =
    !decodeSuccess ? 0 : uecRatio >= 0.62 ? 4 : uecRatio >= 0.5 ? 3 : uecRatio >= 0.37 ? 2 : uecRatio >= 0.25 ? 1 : 0;

  // Axial nonuniformity score (ISO 15415)
  const axialScore =
    axialNonuniformity <= 0.06 ? 4 : axialNonuniformity <= 0.08 ? 3 : axialNonuniformity <= 0.1 ? 2 : axialNonuniformity <= 0.12 ? 1 : 0;

  // Quiet zone score
  const qzScore =
    quietZone.minModules >= 4 ? 4 : quietZone.minModules === 3 ? 2 : quietZone.minModules === 2 ? 1 : 0;

  const metrics: QualityMetric[] = [
    {
      key: 'contrast',
      label: t('core.quality.contrastLabel'),
      value: `${(symbolContrast * 100).toFixed(1)}%`,
      numericValue: symbolContrast,
      grade: scoreToGrade(contrastScore),
      score: contrastScore,
      description: t('core.quality.contrastDesc'),
    },
    {
      key: 'ambiguity',
      label: t('core.quality.ambiguityLabel'),
      value: `${((1 - ambRatio) * 100).toFixed(1)}%`,
      numericValue: 1 - ambRatio,
      grade: scoreToGrade(ambScore),
      score: ambScore,
      description: t('core.quality.ambiguityDesc', { ambiguous: ambiguousCount, total }),
    },
    {
      key: 'uec',
      label: t('core.quality.uecLabel'),
      value: decodeSuccess ? `${(uecRatio * 100).toFixed(0)}%` : t('core.quality.uecUncorrectable'),
      numericValue: uecRatio,
      grade: scoreToGrade(uecScore),
      score: uecScore,
      description: t('core.quality.uecDesc', {
        corrected: totalCorrectedCodewords,
        capacity: totalErrorCapacity,
      }),
    },
    {
      key: 'fixedPattern',
      label: t('core.quality.fixedLabel'),
      value:
        fixedTotal > 0
          ? t('core.quality.fixedMatched', { matched: fixedTotal - fixedMismatch, total: fixedTotal })
          : 'N/A',
      numericValue: 1 - fixedDamageRatio,
      grade: scoreToGrade(fixedScore),
      score: fixedScore,
      description: t('core.quality.fixedDesc'),
    },
    {
      key: 'axial',
      label: t('core.quality.axialLabel'),
      value: `${(axialNonuniformity * 100).toFixed(1)}%`,
      numericValue: axialNonuniformity,
      grade: scoreToGrade(axialScore),
      score: axialScore,
      description: t('core.quality.axialDesc'),
    },
    {
      key: 'quietZone',
      label: t('core.quality.quietZoneLabel'),
      value: t('core.quality.quietZoneValue', { min: quietZone.minModules }),
      numericValue: quietZone.minModules,
      grade: scoreToGrade(qzScore),
      score: qzScore,
      description: t('core.quality.quietZoneDesc', {
        top: quietZone.topModules,
        bottom: quietZone.bottomModules,
        left: quietZone.leftModules,
        right: quietZone.rightModules,
      }),
    },
  ];

  // Overall ISO-style grade = minimum metric grade (excluding quiet zone soft warning if image tightly cropped)
  const overallScore = Math.min(...metrics.filter((m) => m.key !== 'quietZone').map((m) => m.score));

  return {
    overallGrade: scoreToGrade(overallScore),
    overallScore,
    metrics,
    symbolContrast,
    minModulation: minMod,
    globalThreshold,
    whiteMean,
    blackMean,
    whiteStd,
    blackStd,
    dotCounts: {
      white: whiteCount,
      black: blackCount,
      ambiguous: ambiguousCount,
      total,
      whiteRatio: total > 0 ? whiteCount / total : 0,
      blackRatio: total > 0 ? blackCount / total : 0,
      ambiguousRatio: ambRatio,
    },
    roleCounts,
    histogram,
    imageSharpness,
    axialNonuniformity,
    gridNonuniformity,
    fixedPatternDamageScore: fixedScore,
    quietZone,
  };
}
