import type { DetectedCandidate } from '../types';
import { dimensionToVersion } from '../qr/tables';
import { adaptiveBinarize, type GrayImage } from './preprocess';
import { getCoreT, type Locale } from '../../i18n';
import { applyHomography, computeHomography, dist } from './homography';
import {
  buildBestCandidateFromFinders,
  defaultOrderFinderPatterns,
  findFinderCenters,
  mergeFinderCenter,
  orderWithTL,
  type FinderCenter,
} from './finder';
import { detectViaJsQR } from './jsqrFallback';

export { applyHomography, computeHomography };

export interface DetectOptions {
  /** Enable thorough multi-angle / multi-threshold search for skewed, rotated, or stylized QRs */
  thorough?: boolean;
  /** Locale for candidate labels */
  locale?: Locale;
}

/**
 * Detect QR candidates in an RGBA image using custom Finder detection
 * and also provide a fallback localization via jsQR.
 */
export function detectQRCandidates(
  rgba: Uint8ClampedArray,
  gray: GrayImage,
  options: DetectOptions = {}
): Array<{ candidate: DetectedCandidate; dimension: number; homography: number[] }> {
  const thorough = options.thorough ?? false;
  const t = getCoreT(options.locale);
  const results: Array<{ candidate: DetectedCandidate; dimension: number; homography: number[]; _score: number }> = [];
  const { width, height } = gray;

  const biases = thorough ? [0.08, 0.03, 0.14] : [0.08];

  // 1. Custom Finder Pattern scan (normal + inverted)
  for (const inverted of [false, true]) {
    const mergedCenters: FinderCenter[] = [];
    for (const bias of biases) {
      const bin = adaptiveBinarize(gray, inverted, bias);
      const found = findFinderCenters(bin, width, height, thorough);
      for (const fc of found) {
        mergeFinderCenter(mergedCenters, fc.x, fc.y, fc.moduleSize);
      }
      if (!thorough) break;
    }
    mergedCenters.sort((a, b) => b.count - a.count);
    if (mergedCenters.length < 3) continue;

    // Limit candidate centers to top strong ones
    const pool = mergedCenters.slice(0, thorough ? 18 : 12);
    const used = new Set<number>();
    const maxCandidates = Math.min(4, Math.floor(pool.length / 3));

    for (let g = 0; g < maxCandidates; g++) {
      let bestBuilt: {
        triple: [number, number, number];
        built: NonNullable<ReturnType<typeof buildBestCandidateFromFinders>>;
      } | null = null;

      for (let i = 0; i < pool.length; i++) {
        if (used.has(i)) continue;
        for (let j = i + 1; j < pool.length; j++) {
          if (used.has(j)) continue;
          for (let k = j + 1; k < pool.length; k++) {
            if (used.has(k)) continue;
            const c0 = pool[i];
            const c1 = pool[j];
            const c2 = pool[k];
            const modAvg = (c0.moduleSize + c1.moduleSize + c2.moduleSize) / 3;
            const modSpread =
              Math.max(
                Math.abs(c0.moduleSize - modAvg),
                Math.abs(c1.moduleSize - modAvg),
                Math.abs(c2.moduleSize - modAvg)
              ) / modAvg;
            // Relaxed spread for trapezoid perspective foreshortening
            if (modSpread > (thorough ? 0.68 : 0.55)) continue;

            const defOrder = defaultOrderFinderPatterns(c0, c1, c2);
            const dTR = dist(defOrder.tl, defOrder.tr);
            const dBL = dist(defOrder.tl, defOrder.bl);
            if (dTR < modAvg * 8 || dBL < modAvg * 8) continue;
            const ratio = Math.min(dTR, dBL) / Math.max(dTR, dBL);
            if (ratio < (thorough ? 0.42 : 0.5)) continue;

            const v1x = defOrder.tr.x - defOrder.tl.x;
            const v1y = defOrder.tr.y - defOrder.tl.y;
            const v2x = defOrder.bl.x - defOrder.tl.x;
            const v2y = defOrder.bl.y - defOrder.tl.y;
            const cos = Math.abs((v1x * v2x + v1y * v2y) / (dTR * dBL));
            // Relaxed angle filter (allows ~42°..138° for diamond shear / trapezoid)
            if (cos > (thorough ? 0.74 : 0.62)) continue;

            const conf = Math.min(1, (c0.count + c1.count + c2.count) / 18);

            // For strong diamond/trapezoid distortion, also test alternative TL hypotheses
            const hypotheses =
              cos > 0.28 || ratio < 0.78
                ? [orderWithTL(c0, c1, c2), orderWithTL(c1, c0, c2), orderWithTL(c2, c0, c1)]
                : [defOrder];

            for (const hyp of hypotheses) {
              const built = buildBestCandidateFromFinders(
                hyp.tl,
                hyp.tr,
                hyp.bl,
                gray,
                inverted,
                conf,
                thorough
              );
              if (built && (!bestBuilt || built.structScore > bestBuilt.built.structScore)) {
                bestBuilt = { triple: [i, j, k], built };
              }
            }
          }
        }
      }

      if (!bestBuilt) break;
      const [i, j, k] = bestBuilt.triple;
      used.add(i);
      used.add(j);
      used.add(k);

      const { corners, dimension, homography, structScore } = bestBuilt.built;
      const isDup = results.some(
        (r) => dist(r.candidate.corners.finderTopLeft, corners.finderTopLeft) < corners.estimatedModuleSizePx * 4
      );
      if (!isDup) {
        const versionNum = dimensionToVersion(dimension);
        results.push({
          candidate: {
            id: results.length,
            label: t(inverted ? 'candidates.labelInverted' : 'candidates.label', {
              index: results.length + 1,
              version: versionNum,
              dimension,
            }),
            corners,
          },
          dimension,
          homography,
          _score: structScore,
        });
      }
    }

    if (results.length > 0 && !inverted && !thorough) break;
  }

  // 2. Cross-check / fallback via jsQR localization
  const jsqrMatch = detectViaJsQR(rgba, gray);
  if (jsqrMatch) {
    const { corners, dimension, homography, score } = jsqrMatch;
    const dupIdx = results.findIndex(
      (r) =>
        dist(r.candidate.corners.finderTopLeft, corners.finderTopLeft) <
        corners.estimatedModuleSizePx * 4
    );
    const idxNum = (dupIdx >= 0 ? dupIdx : results.length) + 1;
    const entry = {
      candidate: {
        id: dupIdx >= 0 ? dupIdx : results.length,
        label: t(corners.inverted ? 'candidates.labelInverted' : 'candidates.label', {
          index: idxNum,
          version: dimensionToVersion(dimension),
          dimension,
        }),
        corners,
      },
      dimension,
      homography,
      _score: score,
    };
    if (dupIdx >= 0) {
      results[dupIdx] = entry;
    } else {
      results.unshift(entry);
    }
  }

  results.sort((a, b) => b._score - a._score);
  return results.map((r, idx) => ({
    candidate: {
      ...r.candidate,
      id: idx,
      label: t(r.candidate.corners.inverted ? 'candidates.labelInverted' : 'candidates.label', {
        index: idx + 1,
        version: dimensionToVersion(r.dimension),
        dimension: r.dimension,
      }),
    },
    dimension: r.dimension,
    homography: r.homography,
  }));
}
