import jsQR from 'jsqr';
import type { DetectedCandidate, DetectedCorners, Point2D } from '../types';
import { decodeFormatInfo, decodeVersionInfo } from '../qr/formatVersion';
import { ALIGNMENT_PATTERN_COORDS, dimensionToVersion, versionToDimension } from '../qr/tables';
import { adaptiveBinarize, sampleGrayBilinear, type GrayImage } from './preprocess';
import { getCoreT, type Locale } from '../../i18n';

export interface DetectOptions {
  /** Enable thorough multi-angle / multi-threshold search for skewed, rotated, or stylized QRs */
  thorough?: boolean;
  /** Locale for candidate labels */
  locale?: Locale;
}

/**
 * Solve an NxN linear system using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-10) return null;
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot], M[col]];

    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Compute 3x3 homography H mapping source 4 points -> destination 4 points.
 * Returned as flat 9-element array [h0..h7, 1].
 */
export function computeHomography(src: Point2D[], dst: Point2D[]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;
  return [...h, 1];
}

export function applyHomography(H: number[], x: number, y: number): Point2D {
  const w = H[6] * x + H[7] * y + H[8];
  const invW = Math.abs(w) < 1e-9 ? 1 : 1 / w;
  return {
    x: (H[0] * x + H[1] * y + H[2]) * invW,
    y: (H[3] * x + H[4] * y + H[5]) * invW,
  };
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function checkFinderRatio(counts: number[], tolerance = 0.55): boolean {
  let total = 0;
  for (let i = 0; i < 5; i++) {
    if (counts[i] === 0) return false;
    total += counts[i];
  }
  if (total < 7) return false;
  const moduleSize = total / 7;
  const maxVar = moduleSize * tolerance;
  return (
    Math.abs(moduleSize - counts[0]) < maxVar &&
    Math.abs(moduleSize - counts[1]) < maxVar &&
    Math.abs(3 * moduleSize - counts[2]) < 3 * maxVar &&
    Math.abs(moduleSize - counts[3]) < maxVar &&
    Math.abs(moduleSize - counts[4]) < maxVar
  );
}

interface FinderCenter {
  x: number;
  y: number;
  moduleSize: number;
  count: number;
}

function crossCheckRay(
  bin: Uint8Array,
  w: number,
  h: number,
  startX: number,
  startY: number,
  dx: number,
  dy: number,
  maxCenterCount: number,
  totalExpected: number,
  tolerance = 0.55
): { x: number; y: number; total: number } | null {
  const stepLen = Math.hypot(dx, dy);
  const counts = [0, 0, 0, 0, 0];

  const sampleAt = (t: number): number => {
    const ix = Math.round(startX + dx * t);
    const iy = Math.round(startY + dy * t);
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return -1;
    return bin[iy * w + ix];
  };

  if (sampleAt(0) !== 1) return null;

  let tNeg = 0;
  while (sampleAt(tNeg) === 1 && counts[2] <= maxCenterCount * 2) {
    counts[2]++;
    tNeg--;
  }
  if (sampleAt(tNeg) === -1) return null;
  while (sampleAt(tNeg) === 0 && counts[1] <= maxCenterCount) {
    counts[1]++;
    tNeg--;
  }
  if (sampleAt(tNeg) === -1 || counts[1] > maxCenterCount) return null;
  while (sampleAt(tNeg) === 1 && counts[0] <= maxCenterCount) {
    counts[0]++;
    tNeg--;
  }
  if (counts[0] > maxCenterCount) return null;

  let tPos = 1;
  while (sampleAt(tPos) === 1 && counts[2] <= maxCenterCount * 2.5) {
    counts[2]++;
    tPos++;
  }
  if (sampleAt(tPos) === -1) return null;
  while (sampleAt(tPos) === 0 && counts[3] <= maxCenterCount) {
    counts[3]++;
    tPos++;
  }
  if (sampleAt(tPos) === -1 || counts[3] > maxCenterCount) return null;
  while (sampleAt(tPos) === 1 && counts[4] <= maxCenterCount) {
    counts[4]++;
    tPos++;
  }
  if (counts[4] > maxCenterCount) return null;

  const totalSteps = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  const totalPx = totalSteps * stepLen;
  if (Math.abs(totalPx - totalExpected) > totalExpected * 0.45) return null;
  if (!checkFinderRatio(counts, tolerance)) return null;

  const centerOffset = tPos - counts[4] - counts[3] - counts[2] / 2;
  return {
    x: startX + dx * centerOffset,
    y: startY + dy * centerOffset,
    total: totalPx,
  };
}

function mergeFinderCenter(centers: FinderCenter[], x: number, y: number, modSize: number): void {
  for (const c of centers) {
    if (Math.hypot(c.x - x, c.y - y) < Math.max(4, Math.min(c.moduleSize, modSize) * 2.5)) {
      const n = c.count + 1;
      c.x = (c.x * c.count + x) / n;
      c.y = (c.y * c.count + y) / n;
      c.moduleSize = (c.moduleSize * c.count + modSize) / n;
      c.count = n;
      return;
    }
  }
  centers.push({ x, y, moduleSize: modSize, count: 1 });
}

function scanFinderAlongLines(
  bin: Uint8Array,
  w: number,
  h: number,
  dx: number,
  dy: number,
  perpX: number,
  perpY: number,
  centers: FinderCenter[],
  skip: number,
  tolerance: number
): void {
  const stepLen = Math.hypot(dx, dy);

  const scanLine = (x0: number, y0: number) => {
    const counts = [0, 0, 0, 0, 0];
    let state = 0;
    let x = x0;
    let y = y0;

    while (x >= 0 && x < w && y >= 0 && y < h) {
      const dark = bin[y * w + x] === 1;
      if (dark) {
        if ((state & 1) === 1) state++;
        counts[state]++;
      } else {
        if ((state & 1) === 0) {
          if (state === 4) {
            if (checkFinderRatio(counts, tolerance)) {
              const totalSteps = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
              const totalPx = totalSteps * stepLen;
              const back = counts[4] + counts[3] + counts[2] / 2;
              const cx = x - dx * back;
              const cy = y - dy * back;
              const c1 = crossCheckRay(bin, w, h, cx, cy, perpX, perpY, counts[2] * 1.4, totalPx, tolerance);
              if (c1) {
                const c2 = crossCheckRay(bin, w, h, c1.x, c1.y, dx, dy, counts[2] * 1.4, totalPx, tolerance);
                if (c2) {
                  const modSize = (totalPx + c1.total + c2.total) / 21;
                  mergeFinderCenter(centers, c2.x, c2.y, modSize);
                }
              }
              state = 0;
              counts[0] = counts[1] = counts[2] = counts[3] = counts[4] = 0;
            } else {
              counts[0] = counts[2];
              counts[1] = counts[3];
              counts[2] = counts[4];
              counts[3] = 1;
              counts[4] = 0;
              state = 3;
            }
          } else {
            state++;
            counts[state]++;
          }
        } else {
          counts[state]++;
        }
      }
      x += dx;
      y += dy;
    }
  };

  if (dx === 1 && dy === 0) {
    for (let y = 0; y < h; y += skip) scanLine(0, y);
  } else if (dx === 1 && dy === 1) {
    for (let y = 0; y < h; y += skip) scanLine(0, y);
    for (let x = skip; x < w; x += skip) scanLine(x, 0);
  } else if (dx === 1 && dy === -1) {
    for (let y = 0; y < h; y += skip) scanLine(0, y);
    for (let x = skip; x < w; x += skip) scanLine(x, h - 1);
  }
}

function findFinderCenters(bin: Uint8Array, w: number, h: number, thorough: boolean): FinderCenter[] {
  const centers: FinderCenter[] = [];
  const skip = thorough ? Math.max(1, Math.min(2, Math.floor(Math.min(w, h) / 260))) : Math.max(1, Math.min(3, Math.floor(Math.min(w, h) / 220)));
  const tol = thorough ? 0.65 : 0.55;

  // Horizontal scan + vertical/horizontal cross-check
  scanFinderAlongLines(bin, w, h, 1, 0, 0, 1, centers, skip, tol);

  // Diagonal scans (45° & 135°) in thorough mode for rotated/rounded finders
  if (thorough) {
    scanFinderAlongLines(bin, w, h, 1, 1, -1, 1, centers, skip, tol);
    scanFinderAlongLines(bin, w, h, 1, -1, 1, 1, centers, skip, tol);
  }

  return centers.sort((a, b) => b.count - a.count);
}

/**
 * Measure the true module size of a finder along a specific unit direction (ux, uy)
 * using grayscale bilinear sampling. Eliminates sqrt(2) inflation under rotation/shear.
 */
function measureFinderAxisModuleSize(
  gray: GrayImage,
  center: Point2D,
  ux: number,
  uy: number,
  estMod: number,
  inverted: boolean
): number | null {
  const halfSpan = Math.max(8, estMod * 5.2);
  const step = Math.max(0.35, estMod / 7);
  const nSteps = Math.floor(halfSpan / step);
  if (nSteps < 6) return null;

  const vals: number[] = [];
  let minV = 255;
  let maxV = 0;
  for (let i = -nSteps; i <= nSteps; i++) {
    const px = center.x + ux * (i * step);
    const py = center.y + uy * (i * step);
    const raw = sampleGrayBilinear(gray, px, py);
    const v = inverted ? 255 - raw : raw;
    vals.push(v);
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (maxV - minV < 25) return null;
  const thr = (minV + maxV) * 0.5;
  const mid = nSteps;
  if (vals[mid] >= thr) return null; // Center must be dark

  // Expand from center: dark(2) -> white(1,3) -> dark(0,4)
  let l = mid;
  while (l >= 0 && vals[l] < thr) l--;
  let r = mid;
  while (r < vals.length && vals[r] < thr) r++;
  const cDark = r - l - 1;
  if (cDark < 2) return null;

  let lW = l;
  while (lW >= 0 && vals[lW] >= thr) lW--;
  const leftWhite = l - lW;
  let lD = lW;
  while (lD >= 0 && vals[lD] < thr) lD--;
  const leftDark = lW - lD;

  let rW = r;
  while (rW < vals.length && vals[rW] >= thr) rW++;
  const rightWhite = rW - r;
  let rD = rW;
  while (rD < vals.length && vals[rD] < thr) rD++;
  const rightDark = rD - rW;

  const counts = [leftDark, leftWhite, cDark, rightWhite, rightDark];
  if (!checkFinderRatio(counts, 0.72)) return null;
  const totalPx = (leftDark + leftWhite + cDark + rightWhite + rightDark) * step;
  return totalPx / 7;
}

/**
 * Evaluate 7x7 Finder pattern structural match score in QR axis coordinates.
 * Down-weights outer 4 corners so rounded Finder patterns (e.g., Chrome QR) still score high,
 * while random data dots / false finders are rejected.
 */
function scoreFinder7x7(
  gray: GrayImage,
  center: Point2D,
  ux: number,
  uy: number,
  vx: number,
  vy: number,
  modU: number,
  modV: number,
  inverted: boolean
): number {
  let darkSum = 0;
  let darkW = 0;
  let lightSum = 0;
  let lightW = 0;
  const samples: Array<{ lum: number; expectDark: boolean; weight: number }> = [];

  for (let dv = -3; dv <= 3; dv++) {
    for (let du = -3; du <= 3; du++) {
      const px = center.x + ux * (du * modU) + vx * (dv * modV);
      const py = center.y + uy * (du * modU) + vy * (dv * modV);
      if (px < 0 || py < 0 || px >= gray.width || py >= gray.height) return 0;
      const raw = sampleGrayBilinear(gray, px, py);
      const lum = inverted ? 255 - raw : raw;
      const ring = Math.max(Math.abs(du), Math.abs(dv));
      const expectDark = ring <= 1 || ring === 3;
      // Outer 4 corners can be rounded off in stylized QRs
      const isOuterCorner = Math.abs(du) === 3 && Math.abs(dv) === 3;
      const weight = isOuterCorner ? 0.25 : 1.0;

      samples.push({ lum, expectDark, weight });
      if (expectDark) {
        darkSum += lum * weight;
        darkW += weight;
      } else {
        lightSum += lum * weight;
        lightW += weight;
      }
    }
  }

  const meanDark = darkSum / Math.max(1e-6, darkW);
  const meanLight = lightSum / Math.max(1e-6, lightW);
  const contrast = meanLight - meanDark;
  if (contrast < 22) return 0;
  const thr = (meanDark + meanLight) * 0.5;

  let matchW = 0;
  let totalW = 0;
  for (const s of samples) {
    const isDark = s.lum < thr;
    if (isDark === s.expectDark) matchW += s.weight;
    totalW += s.weight;
  }
  return (matchW / totalW) * Math.min(1, contrast / 70);
}

/**
 * Evaluate Timing pattern (row 6 and col 6 alternating dark/light) under a homography H.
 */
function scoreTimingPattern(gray: GrayImage, H: number[], dimension: number, inverted: boolean): number {
  const vals: number[] = [];
  const expectDark: boolean[] = [];

  for (let i = 8; i < dimension - 8; i++) {
    const pRow = applyHomography(H, i + 0.5, 6.5);
    const pCol = applyHomography(H, 6.5, i + 0.5);
    if (
      pRow.x < 0 || pRow.y < 0 || pRow.x >= gray.width || pRow.y >= gray.height ||
      pCol.x < 0 || pCol.y < 0 || pCol.x >= gray.width || pCol.y >= gray.height
    ) {
      continue;
    }
    const rLum = sampleGrayBilinear(gray, pRow.x, pRow.y);
    const cLum = sampleGrayBilinear(gray, pCol.x, pCol.y);
    vals.push(inverted ? 255 - rLum : rLum);
    expectDark.push(i % 2 === 0);
    vals.push(inverted ? 255 - cLum : cLum);
    expectDark.push(i % 2 === 0);
  }

  if (vals.length < 6) return 0.5;
  let minV = 255;
  let maxV = 0;
  for (const v of vals) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (maxV - minV < 20) return 0;
  const thr = (minV + maxV) * 0.5;
  let ok = 0;
  for (let i = 0; i < vals.length; i++) {
    if ((vals[i] < thr) === expectDark[i]) ok++;
  }
  return ok / vals.length;
}

/**
 * Evaluate Format Info (and Version Info for V7+) validity under a candidate homography H.
 */
function scoreStructureAtHomography(
  gray: GrayImage,
  H: number[],
  dimension: number,
  inverted: boolean
): { score: number; formatValid: boolean; minFormatHamming: number } {
  const version = dimensionToVersion(dimension);
  // Estimate local threshold from Finder centers + white rings
  let darkSum = 0;
  let lightSum = 0;
  const finderCoords: Array<[number, number]> = [
    [3.5, 3.5],
    [dimension - 3.5, 3.5],
    [3.5, dimension - 3.5],
  ];
  for (const [fx, fy] of finderCoords) {
    const pc = applyHomography(H, fx, fy);
    const pw = applyHomography(H, fx + 2, fy);
    const dc = sampleGrayBilinear(gray, pc.x, pc.y);
    const lc = sampleGrayBilinear(gray, pw.x, pw.y);
    darkSum += inverted ? 255 - dc : dc;
    lightSum += inverted ? 255 - lc : lc;
  }
  const thr = (darkSum / 3 + lightSum / 3) * 0.5;

  const getBit = (r: number, c: number): 0 | 1 => {
    const pt = applyHomography(H, c + 0.5, r + 0.5);
    const raw = sampleGrayBilinear(gray, pt.x, pt.y);
    const lum = inverted ? 255 - raw : raw;
    return lum < thr ? 1 : 0;
  };

  const fmt = decodeFormatInfo(getBit, dimension);
  const minHam = Math.min(fmt.hammingDistanceA, fmt.hammingDistanceB);
  const timing = scoreTimingPattern(gray, H, dimension, inverted);

  let score = timing * 30;
  if (fmt.valid) {
    score += 60 - minHam * 12;
    if (fmt.copiesMatch) score += 15;
  } else {
    score += Math.max(0, 20 - minHam * 4);
  }

  if (version >= 7) {
    const ver = decodeVersionInfo(getBit, dimension, version);
    if (ver.valid && ver.version === version) score += 25;
  }

  return { score, formatValid: fmt.valid, minFormatHamming: minHam };
}

/**
 * Search for the 5x5 Alignment Pattern (dark border, white ring, dark center) in QR perspective space.
 * Uses an initial perspective homography H0 so both position and 5x5 template scale remain accurate
 * under arbitrary rotation, diamond shear, and trapezoid perspective foreshortening.
 */
function findAlignment2D(
  gray: GrayImage,
  H0: number[],
  dimension: number,
  inverted: boolean,
  thorough: boolean
): { point: Point2D; score: number } | null {
  const version = dimensionToVersion(dimension);
  if (version < 2) return null;

  const alignCoord = ALIGNMENT_PATTERN_COORDS[version - 1][ALIGNMENT_PATTERN_COORDS[version - 1].length - 1];
  const baseU = alignCoord + 0.5;
  const baseV = alignCoord + 0.5;

  const evalAt = (cu: number, cv: number): number => {
    let darkSum = 0;
    let darkN = 0;
    let lightSum = 0;
    let lightN = 0;
    const vals: Array<{ lum: number; expectDark: boolean }> = [];

    for (let dv = -2; dv <= 2; dv++) {
      for (let du = -2; du <= 2; du++) {
        const pt = applyHomography(H0, cu + du, cv + dv);
        if (pt.x < 1 || pt.y < 1 || pt.x >= gray.width - 1 || pt.y >= gray.height - 1) return -1;
        const raw = sampleGrayBilinear(gray, pt.x, pt.y);
        const lum = inverted ? 255 - raw : raw;
        const ring = Math.max(Math.abs(du), Math.abs(dv));
        const expectDark = ring === 0 || ring === 2;
        vals.push({ lum, expectDark });
        if (expectDark) {
          darkSum += lum;
          darkN++;
        } else {
          lightSum += lum;
          lightN++;
        }
      }
    }

    const meanDark = darkSum / darkN;
    const meanLight = lightSum / lightN;
    const contrast = meanLight - meanDark;
    if (contrast < 22) return -1;
    const thr = (meanDark + meanLight) * 0.5;

    let match = 0;
    for (const item of vals) {
      if ((item.lum < thr) === item.expectDark) match++;
    }
    const matchRatio = match / vals.length;
    if (matchRatio < 0.72) return -1;
    return matchRatio * Math.min(1, contrast / 75);
  };

  const searchRadius = thorough ? 7.5 : 4.5;
  const coarseStep = 0.5;
  let bestScore = -1;
  let bestU = baseU;
  let bestV = baseV;

  for (let dv = -searchRadius; dv <= searchRadius; dv += coarseStep) {
    for (let du = -searchRadius; du <= searchRadius; du += coarseStep) {
      const s = evalAt(baseU + du, baseV + dv);
      if (s > bestScore) {
        bestScore = s;
        bestU = baseU + du;
        bestV = baseV + dv;
      }
    }
  }

  if (bestScore < 0) return null;

  // Fine sub-module refinement around best coarse match
  let fineU = bestU;
  let fineV = bestV;
  for (let dv = -0.45; dv <= 0.45; dv += 0.15) {
    for (let du = -0.45; du <= 0.45; du += 0.15) {
      const s = evalAt(bestU + du, bestV + dv);
      if (s > bestScore) {
        bestScore = s;
        fineU = bestU + du;
        fineV = bestV + dv;
      }
    }
  }

  return { point: applyHomography(H0, fineU, fineV), score: bestScore };
}

/** Order 3 finder centers into [topLeft, topRight, bottomLeft] using cross product */
function orderWithTL(tl: FinderCenter, a: FinderCenter, b: FinderCenter): {
  tl: FinderCenter;
  tr: FinderCenter;
  bl: FinderCenter;
} {
  const cross = (a.x - tl.x) * (b.y - tl.y) - (a.y - tl.y) * (b.x - tl.x);
  if (cross > 0) return { tl, tr: a, bl: b };
  return { tl, tr: b, bl: a };
}

function defaultOrderFinderPatterns(p0: FinderCenter, p1: FinderCenter, p2: FinderCenter): {
  tl: FinderCenter;
  tr: FinderCenter;
  bl: FinderCenter;
} {
  const d01 = dist(p0, p1);
  const d12 = dist(p1, p2);
  const d02 = dist(p0, p2);

  if (d12 >= d01 && d12 >= d02) return orderWithTL(p0, p1, p2);
  if (d02 >= d01 && d02 >= d12) return orderWithTL(p1, p0, p2);
  return orderWithTL(p2, p0, p1);
}

/**
 * Build candidate homographies for a triple of Finder centers.
 * Measures per-finder module sizes along QR axes, uses geometric-mean edge scale
 * (projectively invariant for trapezoids), tests neighbor versions (V ± 1),
 * and uses 2D alignment matching in perspective space.
 */
function buildBestCandidateFromFinders(
  tl: FinderCenter,
  tr: FinderCenter,
  bl: FinderCenter,
  gray: GrayImage,
  inverted: boolean,
  confidence: number,
  thorough: boolean
): { corners: DetectedCorners; dimension: number; homography: number[]; structScore: number } | null {
  const distTR = dist(tl, tr);
  const distBL = dist(tl, bl);
  if (distTR < 10 || distBL < 10) return null;

  const ux = (tr.x - tl.x) / distTR;
  const uy = (tr.y - tl.y) / distTR;
  const vx = (bl.x - tl.x) / distBL;
  const vy = (bl.y - tl.y) / distBL;

  // Measure per-finder local module sizes along QR U and V axes
  // (immune to rotation/shear inflation AND perspective foreshortening between near/far finders)
  const modTL_U = measureFinderAxisModuleSize(gray, tl, ux, uy, tl.moduleSize, inverted) ?? tl.moduleSize;
  const modTR_U = measureFinderAxisModuleSize(gray, tr, ux, uy, tr.moduleSize, inverted) ?? tr.moduleSize;
  const modBL_U = measureFinderAxisModuleSize(gray, bl, ux, uy, bl.moduleSize, inverted) ?? bl.moduleSize;

  const modTL_V = measureFinderAxisModuleSize(gray, tl, vx, vy, tl.moduleSize, inverted) ?? tl.moduleSize;
  const modTR_V = measureFinderAxisModuleSize(gray, tr, vx, vy, tr.moduleSize, inverted) ?? tr.moduleSize;
  const modBL_V = measureFinderAxisModuleSize(gray, bl, vx, vy, bl.moduleSize, inverted) ?? bl.moduleSize;

  // Reject false finder triples using each finder's own local scale in QR axis coordinates
  const fScoreTL = scoreFinder7x7(gray, tl, ux, uy, vx, vy, modTL_U, modTL_V, inverted);
  const fScoreTR = scoreFinder7x7(gray, tr, ux, uy, vx, vy, modTR_U, modTR_V, inverted);
  const fScoreBL = scoreFinder7x7(gray, bl, ux, uy, vx, vy, modBL_U, modBL_V, inverted);
  const minFinderScore = Math.min(fScoreTL, fScoreTR, fScoreBL);
  if (minFinderScore < 0.5 || (fScoreTL + fScoreTR + fScoreBL) / 3 < 0.6) {
    return null;
  }

  // Projectively invariant module count along each edge uses geometric mean of endpoint scales
  const edgeModU = Math.sqrt(modTL_U * modTR_U);
  const edgeModV = Math.sqrt(modTL_V * modBL_V);
  const avgMod = (edgeModU + edgeModV) / 2;

  const estModulesU = distTR / edgeModU;
  const estModulesV = distBL / edgeModV;
  const estDimRaw = (estModulesU + estModulesV) / 2 + 7;
  const estVersion = Math.max(1, Math.min(40, Math.round((estDimRaw - 17) / 4)));

  // Perspective-predicted BR finder position using local scale growth from TL->BL and TL->TR
  const scaleUAtBL = Math.max(0.45, Math.min(2.2, modBL_U / Math.max(1, modTL_U)));
  const scaleVAtTR = Math.max(0.45, Math.min(2.2, modTR_V / Math.max(1, modTL_V)));
  const brFromBL = {
    x: bl.x + (tr.x - tl.x) * scaleUAtBL,
    y: bl.y + (tr.y - tl.y) * scaleUAtBL,
  };
  const brFromTR = {
    x: tr.x + (bl.x - tl.x) * scaleVAtTR,
    y: tr.y + (bl.y - tl.y) * scaleVAtTR,
  };
  const perspectiveBR = {
    x: (brFromBL.x + brFromTR.x) * 0.5,
    y: (brFromBL.y + brFromTR.y) * 0.5,
  };

  // Evaluate estVersion and neighbors (V ± 1) to tolerate perspective/rounding drift
  const versionsToTry = new Set<number>([estVersion]);
  if (estVersion > 1) versionsToTry.add(estVersion - 1);
  if (estVersion < 40) versionsToTry.add(estVersion + 1);

  let bestResult: {
    corners: DetectedCorners;
    dimension: number;
    homography: number[];
    structScore: number;
  } | null = null;

  for (const v of versionsToTry) {
    const dimension = versionToDimension(v);
    const H0 = computeHomography(
      [
        { x: 3.5, y: 3.5 },
        { x: dimension - 3.5, y: 3.5 },
        { x: 3.5, y: dimension - 3.5 },
        { x: dimension - 3.5, y: dimension - 3.5 },
      ],
      [tl, tr, bl, perspectiveBR]
    );
    const alignMatch = H0 ? findAlignment2D(gray, H0, dimension, inverted, thorough) : null;

    const buildForFourth = (src4: Point2D, dst4: Point2D) => {
      const H = computeHomography(
        [
          { x: 3.5, y: 3.5 },
          { x: dimension - 3.5, y: 3.5 },
          { x: 3.5, y: dimension - 3.5 },
          src4,
        ],
        [tl, tr, bl, dst4]
      );
      if (!H) return null;
      const evalRes = scoreStructureAtHomography(gray, H, dimension, inverted);
      return { H, evalRes };
    };

    const expectedBR = { x: tr.x + bl.x - tl.x, y: tr.y + bl.y - tl.y };
    let chosenH: number[] | null = null;
    let chosenScore = -1;
    let alignmentHint: Point2D | undefined;

    if (alignMatch) {
      const alignCoord = ALIGNMENT_PATTERN_COORDS[v - 1][ALIGNMENT_PATTERN_COORDS[v - 1].length - 1];
      const built = buildForFourth({ x: alignCoord + 0.5, y: alignCoord + 0.5 }, alignMatch.point);
      if (built) {
        chosenH = built.H;
        chosenScore = built.evalRes.score + alignMatch.score * 20;
        alignmentHint = alignMatch.point;
      }
    }

    // Also evaluate affine fallback (crucial for V1 or logo-occluded alignment)
    const affineBuilt = buildForFourth({ x: dimension - 3.5, y: dimension - 3.5 }, expectedBR);
    if (affineBuilt && affineBuilt.evalRes.score > chosenScore) {
      chosenH = affineBuilt.H;
      chosenScore = affineBuilt.evalRes.score;
      alignmentHint = undefined;
    }

    // For V1 or missing alignment in thorough mode, do a small perspective search on BR corner
    if ((!alignmentHint || chosenScore < 75) && thorough && chosenH) {
      const baseBR = applyHomography(chosenH, dimension - 3.5, dimension - 3.5);
      const stepPx = Math.max(1, avgMod * 0.9);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          const candBR = { x: baseBR.x + dx * stepPx, y: baseBR.y + dy * stepPx };
          const built = buildForFourth({ x: dimension - 3.5, y: dimension - 3.5 }, candBR);
          if (built && built.evalRes.score > chosenScore + 2) {
            chosenH = built.H;
            chosenScore = built.evalRes.score;
          }
        }
      }
    }

    if (!chosenH) continue;

    // Slight bonus for version closer to raw axis estimate
    const distPenalty = Math.abs(v - estVersion) * 3;
    const totalScore = chosenScore - distPenalty + ((fScoreTL + fScoreTR + fScoreBL) / 3) * 15;

    if (!bestResult || totalScore > bestResult.structScore) {
      const topLeft = applyHomography(chosenH, 0, 0);
      const topRight = applyHomography(chosenH, dimension, 0);
      const bottomLeft = applyHomography(chosenH, 0, dimension);
      const bottomRight = applyHomography(chosenH, dimension, dimension);
      bestResult = {
        dimension,
        homography: chosenH,
        structScore: totalScore,
        corners: {
          topLeft,
          topRight,
          bottomRight,
          bottomLeft,
          finderTopLeft: { x: tl.x, y: tl.y },
          finderTopRight: { x: tr.x, y: tr.y },
          finderBottomLeft: { x: bl.x, y: bl.y },
          alignmentHint,
          method: 'custom-finder',
          inverted,
          mirrored: false,
          estimatedModuleSizePx: avgMod,
          confidence: Math.min(1, Math.max(confidence, (fScoreTL + fScoreTR + fScoreBL) / 3)),
        },
      };
    }
  }

  return bestResult;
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

      const t = getCoreT(options.locale);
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
  try {
    const jsqrRes = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
    if (jsqrRes?.location) {
      const loc = jsqrRes.location;
      const estDim =
        jsqrRes.version >= 1 && jsqrRes.version <= 40 ? versionToDimension(jsqrRes.version) : 21;
      const corners: DetectedCorners = {
        topLeft: loc.topLeftCorner,
        topRight: loc.topRightCorner,
        bottomRight: loc.bottomRightCorner,
        bottomLeft: loc.bottomLeftCorner,
        finderTopLeft: loc.topLeftFinderPattern,
        finderTopRight: loc.topRightFinderPattern,
        finderBottomLeft: loc.bottomLeftFinderPattern,
        alignmentHint: loc.bottomRightAlignmentPattern,
        method: 'jsqr-fallback',
        inverted: false,
        mirrored: false,
        estimatedModuleSizePx: dist(loc.topLeftCorner, loc.topRightCorner) / estDim,
        confidence: 0.96,
      };
      const fCenterIdx =
        Math.round(loc.topLeftFinderPattern.y) * width + Math.round(loc.topLeftFinderPattern.x);
      const qx = Math.max(0, Math.min(width - 1, Math.round(loc.topLeftCorner.x - corners.estimatedModuleSizePx)));
      const qy = Math.max(0, Math.min(height - 1, Math.round(loc.topLeftCorner.y - corners.estimatedModuleSizePx)));
      if (fCenterIdx >= 0 && fCenterIdx < gray.data.length) {
        if (gray.data[fCenterIdx] > gray.data[qy * width + qx] + 20) {
          corners.inverted = true;
        }
      }

      const H = computeHomography(
        [
          { x: 0, y: 0 },
          { x: estDim, y: 0 },
          { x: estDim, y: estDim },
          { x: 0, y: estDim },
        ],
        [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
      );
      if (H) {
        const t = getCoreT(options.locale);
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
              version: jsqrRes.version,
              dimension: estDim,
            }),
            corners,
          },
          dimension: estDim,
          homography: H,
          _score: 200,
        };
        if (dupIdx >= 0) {
          results[dupIdx] = entry;
        } else {
          results.unshift(entry);
        }
      }
    }
  } catch {
    // Ignore fallback error
  }

  const t = getCoreT(options.locale);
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
