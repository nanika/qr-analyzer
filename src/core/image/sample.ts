import type { DotClass, ModuleSample, QuietZoneInfo, SamplingParams } from '../types';
import { applyHomography } from './homography';
import { computeOtsuThreshold, getLocalMean, sampleGrayBilinear, type GrayImage } from './preprocess';

export interface RawSampleGrid {
  dimension: number;
  luminance: Float32Array;
  rawLuminance: Float32Array;
  stdDev: Float32Array;
  localThreshold: Float32Array;
  edgeBleed: Float32Array;
  globalThreshold: number;
  quietZone: QuietZoneInfo;
}

/**
 * Sample every QR module (row, col) using the homography mapping.
 * Computes center-weighted luminance, intra-cell std-dev, edge bleed, and quiet zone compliance.
 */
export function sampleModuleGrid(
  gray: GrayImage,
  homography: number[],
  dimension: number,
  inverted: boolean,
  params: SamplingParams
): RawSampleGrid {
  const total = dimension * dimension;
  const rawLuminance = new Float32Array(total);
  const luminance = new Float32Array(total);
  const stdDev = new Float32Array(total);
  const edgeBleed = new Float32Array(total);
  const localThreshold = new Float32Array(total);

  // Estimate module pixel size for local adaptive mean radius
  const p0 = applyHomography(homography, 0, 0);
  const p1 = applyHomography(homography, dimension, 0);
  const modPx = Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y) / dimension);
  const localRadius = Math.max(8, Math.round(modPx * 4.5));

  const half = Math.max(0.1, Math.min(0.42, params.sampleRatio / 2));
  const subGrid = [-half, -half * 0.45, 0, half * 0.45, half];
  const centerIdx = 2;

  for (let r = 0; r < dimension; r++) {
    for (let c = 0; c < dimension; c++) {
      const idx = r * dimension + c;
      let wSum = 0;
      let valSum = 0;
      let sqSum = 0;
      let rawSum = 0;
      let count = 0;
      let borderDiffSum = 0;
      let borderCount = 0;

      for (let sy = 0; sy < subGrid.length; sy++) {
        for (let sx = 0; sx < subGrid.length; sx++) {
          const u = c + 0.5 + subGrid[sx];
          const v = r + 0.5 + subGrid[sy];
          const pt = applyHomography(homography, u, v);
          const lumRaw = sampleGrayBilinear(gray, pt.x, pt.y);
          const lum = inverted ? 255 - lumRaw : lumRaw;
          // Gaussian-like center weight
          const isCenter = sx === centerIdx && sy === centerIdx;
          const isInner = Math.abs(sx - centerIdx) <= 1 && Math.abs(sy - centerIdx) <= 1;
          const w = isCenter ? 3.0 : isInner ? 1.5 : 0.7;

          wSum += w;
          valSum += lum * w;
          sqSum += lum * lum * w;
          rawSum += lumRaw * w;
          count++;
        }
      }

      const mean = valSum / wSum;
      const variance = Math.max(0, sqSum / wSum - mean * mean);
      const sd = Math.sqrt(variance);
      luminance[idx] = mean;
      rawLuminance[idx] = rawSum / wSum;
      stdDev[idx] = sd;

      // Sample near module edges vs center to estimate blur/bleed
      const centerPt = applyHomography(homography, c + 0.5, r + 0.5);
      for (const [ox, oy] of [[-0.44, 0], [0.44, 0], [0, -0.44], [0, 0.44]]) {
        const ep = applyHomography(homography, c + 0.5 + ox, r + 0.5 + oy);
        const eLum = inverted ? 255 - sampleGrayBilinear(gray, ep.x, ep.y) : sampleGrayBilinear(gray, ep.x, ep.y);
        borderDiffSum += Math.abs(eLum - mean);
        borderCount++;
      }
      edgeBleed[idx] = Math.min(1, (borderDiffSum / Math.max(1, borderCount)) / 128);

      const lmRaw = getLocalMean(gray, centerPt.x, centerPt.y, localRadius);
      localThreshold[idx] = inverted ? 255 - lmRaw : lmRaw;
      void count;
    }
  }

  const globalThreshold = computeOtsuThreshold(luminance);
  const quietZone = measureQuietZone(gray, homography, dimension, inverted, globalThreshold);

  return {
    dimension,
    luminance,
    rawLuminance,
    stdDev,
    localThreshold,
    edgeBleed,
    globalThreshold,
    quietZone,
  };
}

/** Measure quiet zone width (in modules, capped at 6) on all 4 sides */
function measureQuietZone(
  gray: GrayImage,
  homography: number[],
  dimension: number,
  inverted: boolean,
  threshold: number
): QuietZoneInfo {
  const maxCheck = 6;
  const lightThresh = Math.max(threshold + 10, 120);
  let lumSum = 0;
  let lumCount = 0;

  const isLightAt = (col: number, row: number): boolean => {
    const pt = applyHomography(homography, col + 0.5, row + 0.5);
    if (pt.x < 0 || pt.y < 0 || pt.x >= gray.width || pt.y >= gray.height) {
      return false; // Out of frame: cannot confirm quiet zone
    }
    const raw = sampleGrayBilinear(gray, pt.x, pt.y);
    const lum = inverted ? 255 - raw : raw;
    lumSum += lum;
    lumCount++;
    return lum >= lightThresh;
  };

  const checkSide = (side: 'top' | 'bottom' | 'left' | 'right'): number => {
    let clear = 0;
    for (let ring = 1; ring <= maxCheck; ring++) {
      let ok = 0;
      let total = 0;
      const step = Math.max(1, Math.floor(dimension / 21));
      for (let i = 0; i < dimension; i += step) {
        total++;
        const isLight =
          side === 'top'
            ? isLightAt(i, -ring)
            : side === 'bottom'
              ? isLightAt(i, dimension - 1 + ring)
              : side === 'left'
                ? isLightAt(-ring, i)
                : isLightAt(dimension - 1 + ring, i);
        if (isLight) ok++;
      }
      if (ok / total >= 0.92) {
        clear = ring;
      } else {
        break;
      }
    }
    return clear;
  };

  const topModules = checkSide('top');
  const bottomModules = checkSide('bottom');
  const leftModules = checkSide('left');
  const rightModules = checkSide('right');
  const minModules = Math.min(topModules, bottomModules, leftModules, rightModules);

  return {
    topModules,
    bottomModules,
    leftModules,
    rightModules,
    minModules,
    compliant: minModules >= 4,
    avgLuminance: lumCount > 0 ? lumSum / lumCount : 255,
  };
}

/**
 * Classify raw module samples into white / black / ambiguous with confidence score.
 * Fast enough (<1ms for V40) to run interactively as the user drags threshold sliders.
 */
export function buildModulesFromRaw(
  raw: RawSampleGrid,
  params: SamplingParams
): ModuleSample[][] {
  const { dimension, luminance, rawLuminance, stdDev, localThreshold, edgeBleed, globalThreshold } = raw;
  const modules: ModuleSample[][] = [];

  for (let r = 0; r < dimension; r++) {
    const rowArr: ModuleSample[] = [];
    for (let c = 0; c < dimension; c++) {
      const idx = r * dimension + c;
      const lum = luminance[idx];
      const sd = stdDev[idx];
      // Blend global Otsu and local adaptive threshold
      const thr = globalThreshold * (1 - params.localAdaptivity) + localThreshold[idx] * params.localAdaptivity;
      const signedMargin = lum - thr; // >0 = white, <0 = black
      const absMargin = Math.abs(signedMargin);
      const observedBit: 0 | 1 = lum < thr ? 1 : 0;

      const lowMargin = absMargin <= params.ambiguityMargin;
      const highVar = sd > params.maxStdDev;
      let dotClass: DotClass;
      let ambiguityReason: ModuleSample['ambiguityReason'];

      if (lowMargin || highVar) {
        dotClass = 'ambiguous';
        ambiguityReason = lowMargin && highVar ? 'both' : lowMargin ? 'low-margin' : 'high-variance';
      } else {
        dotClass = observedBit === 1 ? 'black' : 'white';
      }

      // Confidence combines normalized margin distance and intra-cell homogeneity
      const marginConf = Math.min(1, absMargin / Math.max(25, params.ambiguityMargin * 2.5));
      const varPenalty = Math.max(0, (sd - 10) / Math.max(40, params.maxStdDev * 1.8));
      const confidence = Math.max(0, Math.min(1, marginConf * (1 - Math.min(0.85, varPenalty))));

      rowArr.push({
        row: r,
        col: c,
        luminance: lum,
        rawLuminance: rawLuminance[idx],
        stdDev: sd,
        localThreshold: thr,
        signedMargin,
        edgeBleed: edgeBleed[idx],
        confidence,
        dotClass,
        observedBit,
        ambiguityReason,
      });
    }
    modules.push(rowArr);
  }

  return modules;
}

/** Render a perspective-rectified square image data URL including quiet zone margin */
export function renderRectifiedDataUrl(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  homography: number[],
  dimension: number,
  marginModules: number
): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const totalMod = dimension + marginModules * 2;
  const pxPerMod = Math.max(4, Math.min(16, Math.floor(420 / totalMod)));
  const outSize = totalMod * pxPerMod;
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  const outImg = ctx.createImageData(outSize, outSize);
  const out = outImg.data;

  for (let y = 0; y < outSize; y++) {
    const v = y / pxPerMod - marginModules;
    for (let x = 0; x < outSize; x++) {
      const u = x / pxPerMod - marginModules;
      const pt = applyHomography(homography, u, v);
      const ix = Math.round(pt.x);
      const iy = Math.round(pt.y);
      const dst = (y * outSize + x) * 4;
      if (ix >= 0 && iy >= 0 && ix < srcW && iy < srcH) {
        const src = (iy * srcW + ix) * 4;
        out[dst] = rgba[src];
        out[dst + 1] = rgba[src + 1];
        out[dst + 2] = rgba[src + 2];
        out[dst + 3] = 255;
      } else {
        out[dst] = 240;
        out[dst + 1] = 242;
        out[dst + 2] = 245;
        out[dst + 3] = 255;
      }
    }
  }

  ctx.putImageData(outImg, 0, 0);
  return canvas.toDataURL('image/png');
}
