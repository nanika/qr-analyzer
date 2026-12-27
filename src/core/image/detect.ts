import jsQR from 'jsqr';
import type { DetectedCandidate, DetectedCorners, Point2D } from '../types';
import { ALIGNMENT_PATTERN_COORDS, dimensionToVersion, versionToDimension } from '../qr/tables';
import { adaptiveBinarize, type GrayImage } from './preprocess';

/**
 * Solve an 8x8 linear system using Gaussian elimination with partial pivoting.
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

function checkFinderRatio(counts: number[]): boolean {
  let total = 0;
  for (let i = 0; i < 5; i++) {
    if (counts[i] === 0) return false;
    total += counts[i];
  }
  if (total < 7) return false;
  const moduleSize = total / 7;
  const maxVar = moduleSize * 0.55;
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

function crossCheckVertical(
  bin: Uint8Array,
  w: number,
  h: number,
  startY: number,
  cx: number,
  maxCenterCount: number,
  totalExpected: number
): number | null {
  const ix = Math.round(cx);
  if (ix < 0 || ix >= w) return null;
  const counts = [0, 0, 0, 0, 0];
  let y = Math.round(startY);
  if (y < 0 || y >= h || bin[y * w + ix] !== 1) return null;

  while (y >= 0 && bin[y * w + ix] === 1) { counts[2]++; y--; }
  if (y < 0) return null;
  while (y >= 0 && bin[y * w + ix] === 0 && counts[1] <= maxCenterCount) { counts[1]++; y--; }
  if (y < 0 || counts[1] > maxCenterCount) return null;
  while (y >= 0 && bin[y * w + ix] === 1 && counts[0] <= maxCenterCount) { counts[0]++; y--; }
  if (counts[0] > maxCenterCount) return null;

  y = Math.round(startY) + 1;
  while (y < h && bin[y * w + ix] === 1) { counts[2]++; y++; }
  if (y >= h) return null;
  while (y < h && bin[y * w + ix] === 0 && counts[3] <= maxCenterCount) { counts[3]++; y++; }
  if (y >= h || counts[3] > maxCenterCount) return null;
  while (y < h && bin[y * w + ix] === 1 && counts[4] <= maxCenterCount) { counts[4]++; y++; }
  if (counts[4] > maxCenterCount) return null;

  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (Math.abs(total - totalExpected) * 5 >= totalExpected * 2) return null;
  if (!checkFinderRatio(counts)) return null;

  return y - counts[4] - counts[3] - counts[2] / 2;
}

function crossCheckHorizontal(
  bin: Uint8Array,
  w: number,
  h: number,
  startX: number,
  cy: number,
  maxCenterCount: number,
  totalExpected: number
): number | null {
  const iy = Math.round(cy);
  if (iy < 0 || iy >= h) return null;
  const counts = [0, 0, 0, 0, 0];
  let x = Math.round(startX);
  if (x < 0 || x >= w || bin[iy * w + x] !== 1) return null;

  while (x >= 0 && bin[iy * w + x] === 1) { counts[2]++; x--; }
  if (x < 0) return null;
  while (x >= 0 && bin[iy * w + x] === 0 && counts[1] <= maxCenterCount) { counts[1]++; x--; }
  if (x < 0 || counts[1] > maxCenterCount) return null;
  while (x >= 0 && bin[iy * w + x] === 1 && counts[0] <= maxCenterCount) { counts[0]++; x--; }
  if (counts[0] > maxCenterCount) return null;

  x = Math.round(startX) + 1;
  while (x < w && bin[iy * w + x] === 1) { counts[2]++; x++; }
  if (x >= w) return null;
  while (x < w && bin[iy * w + x] === 0 && counts[3] <= maxCenterCount) { counts[3]++; x++; }
  if (x >= w || counts[3] > maxCenterCount) return null;
  while (x < w && bin[iy * w + x] === 1 && counts[4] <= maxCenterCount) { counts[4]++; x++; }
  if (counts[4] > maxCenterCount) return null;

  const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
  if (Math.abs(total - totalExpected) * 5 >= totalExpected * 2) return null;
  if (!checkFinderRatio(counts)) return null;

  return x - counts[4] - counts[3] - counts[2] / 2;
}

function findFinderCenters(bin: Uint8Array, w: number, h: number): FinderCenter[] {
  const centers: FinderCenter[] = [];
  const skip = Math.max(1, Math.min(3, Math.floor(Math.min(w, h) / 220)));

  for (let y = 0; y < h; y += skip) {
    const counts = [0, 0, 0, 0, 0];
    let state = 0;
    const rowOff = y * w;

    for (let x = 0; x < w; x++) {
      const dark = bin[rowOff + x] === 1;
      if (dark) {
        if ((state & 1) === 1) state++;
        counts[state]++;
      } else {
        if ((state & 1) === 0) {
          if (state === 4) {
            if (checkFinderRatio(counts)) {
              const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
              const cx = x - counts[4] - counts[3] - counts[2] / 2;
              const cy = crossCheckVertical(bin, w, h, y, cx, counts[2], total);
              if (cy !== null) {
                const rcx = crossCheckHorizontal(bin, w, h, cx, cy, counts[2], total);
                if (rcx !== null) {
                  const modSize = total / 7;
                  let merged = false;
                  for (const c of centers) {
                    if (Math.hypot(c.x - rcx, c.y - cy) < Math.max(4, modSize * 2.5)) {
                      const n = c.count + 1;
                      c.x = (c.x * c.count + rcx) / n;
                      c.y = (c.y * c.count + cy) / n;
                      c.moduleSize = (c.moduleSize * c.count + modSize) / n;
                      c.count = n;
                      merged = true;
                      break;
                    }
                  }
                  if (!merged) {
                    centers.push({ x: rcx, y: cy, moduleSize: modSize, count: 1 });
                  }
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
    }
  }

  return centers.sort((a, b) => b.count - a.count);
}

/** Order 3 finder centers into [topLeft, topRight, bottomLeft] using cross product */
function orderFinderPatterns(p0: FinderCenter, p1: FinderCenter, p2: FinderCenter): {
  tl: FinderCenter;
  tr: FinderCenter;
  bl: FinderCenter;
} {
  const d01 = dist(p0, p1);
  const d12 = dist(p1, p2);
  const d02 = dist(p0, p2);

  let tl: FinderCenter;
  let a: FinderCenter;
  let b: FinderCenter;

  if (d12 >= d01 && d12 >= d02) {
    tl = p0; a = p1; b = p2;
  } else if (d02 >= d01 && d02 >= d12) {
    tl = p1; a = p0; b = p2;
  } else {
    tl = p2; a = p0; b = p1;
  }

  // Cross product (a - tl) x (b - tl) determines clockwise order
  const cross = (a.x - tl.x) * (b.y - tl.y) - (a.y - tl.y) * (b.x - tl.x);
  if (cross > 0) {
    return { tl, tr: a, bl: b };
  }
  return { tl, tr: b, bl: a };
}

/** Search around predicted point for a 1:1:1 alignment pattern center */
function findAlignmentNear(
  bin: Uint8Array,
  w: number,
  h: number,
  px: number,
  py: number,
  moduleSize: number
): Point2D | null {
  const searchRadius = Math.max(6, Math.round(moduleSize * 4.5));
  const x0 = Math.max(0, Math.round(px - searchRadius));
  const x1 = Math.min(w - 1, Math.round(px + searchRadius));
  const y0 = Math.max(0, Math.round(py - searchRadius));
  const y1 = Math.min(h - 1, Math.round(py + searchRadius));

  let bestScore = Infinity;
  let bestPt: Point2D | null = null;

  for (let y = y0; y <= y1; y++) {
    const counts = [0, 0, 0];
    let state = 0;
    for (let x = x0; x <= x1; x++) {
      const dark = bin[y * w + x] === 1;
      if (state === 0) {
        if (dark) { state = 0; counts[0]++; }
        else if (counts[0] > 0) { state = 1; counts[1] = 1; }
      } else if (state === 1) {
        if (!dark) counts[1]++;
        else { state = 2; counts[2] = 1; }
      } else {
        if (dark) counts[2]++;
        else {
          const total = counts[0] + counts[1] + counts[2];
          const avg = total / 3;
          if (
            Math.abs(avg - moduleSize) < moduleSize * 0.6 &&
            Math.abs(counts[0] - avg) < avg * 0.6 &&
            Math.abs(counts[1] - avg) < avg * 0.6 &&
            Math.abs(counts[2] - avg) < avg * 0.6
          ) {
            const cx = x - counts[2] - counts[1] / 2;
            const d = Math.hypot(cx - px, y - py);
            if (d < bestScore) {
              bestScore = d;
              bestPt = { x: cx, y };
            }
          }
          counts[0] = counts[2];
          counts[1] = 1;
          counts[2] = 0;
          state = 1;
        }
      }
    }
  }

  return bestPt;
}

/** Build outer corner estimates from 3 finder centers (+ optional alignment center) */
function cornersFromFinders(
  tl: FinderCenter,
  tr: FinderCenter,
  bl: FinderCenter,
  bin: Uint8Array,
  w: number,
  h: number,
  inverted: boolean,
  confidence: number
): { corners: DetectedCorners; dimension: number } {
  const avgMod = (tl.moduleSize + tr.moduleSize + bl.moduleSize) / 3;
  const distTR = dist(tl, tr);
  const distBL = dist(tl, bl);
  const span = (distTR + distBL) / 2;
  const estModulesBetweenCenters = span / avgMod;
  let estDim = Math.round(estModulesBetweenCenters) + 7;
  // Snap dimension to valid 17 + 4*V
  let mod4 = (estDim - 17) % 4;
  if (mod4 < 0) mod4 += 4;
  if (mod4 === 1) estDim -= 1;
  else if (mod4 === 2) estDim += 2;
  else if (mod4 === 3) estDim += 1;
  const version = Math.max(1, Math.min(40, dimensionToVersion(estDim)));
  const dimension = versionToDimension(version);

  const expectedBR = {
    x: tr.x + bl.x - tl.x,
    y: tr.y + bl.y - tl.y,
  };

  let alignmentPt: Point2D | undefined;
  let bottomRight: Point2D = expectedBR;

  if (version >= 2) {
    const coords = ALIGNMENT_PATTERN_COORDS[version - 1];
    const alignCoord = coords[coords.length - 1]; // dimension - 7
    const scale = (alignCoord - 3.5) / (dimension - 7);
    const predAlign = {
      x: tl.x + (tr.x - tl.x) * scale + (bl.x - tl.x) * scale,
      y: tl.y + (tr.y - tl.y) * scale + (bl.y - tl.y) * scale,
    };
    const found = findAlignmentNear(bin, w, h, predAlign.x, predAlign.y, avgMod);
    if (found) {
      alignmentPt = found;
    }
  }

  // Solve center-to-corner homography using finder centers and alignment (if found)
  const srcPts: Point2D[] = [
    { x: 3.5, y: 3.5 },
    { x: dimension - 3.5, y: 3.5 },
    { x: 3.5, y: dimension - 3.5 },
  ];
  const dstPts: Point2D[] = [tl, tr, bl];

  if (alignmentPt && version >= 2) {
    srcPts.push({ x: dimension - 6.5, y: dimension - 6.5 });
    dstPts.push(alignmentPt);
  } else {
    srcPts.push({ x: dimension - 3.5, y: dimension - 3.5 });
    dstPts.push(bottomRight);
  }

  const H = computeHomography(srcPts, dstPts);
  const topLeft = H ? applyHomography(H, 0, 0) : { x: tl.x - avgMod * 3.5, y: tl.y - avgMod * 3.5 };
  const topRight = H ? applyHomography(H, dimension, 0) : { x: tr.x + avgMod * 3.5, y: tr.y - avgMod * 3.5 };
  const bottomLeft = H ? applyHomography(H, 0, dimension) : { x: bl.x - avgMod * 3.5, y: bl.y + avgMod * 3.5 };
  bottomRight = H ? applyHomography(H, dimension, dimension) : expectedBR;

  return {
    dimension,
    corners: {
      topLeft,
      topRight,
      bottomRight,
      bottomLeft,
      finderTopLeft: { x: tl.x, y: tl.y },
      finderTopRight: { x: tr.x, y: tr.y },
      finderBottomLeft: { x: bl.x, y: bl.y },
      alignmentHint: alignmentPt,
      method: 'custom-finder',
      inverted,
      mirrored: false,
      estimatedModuleSizePx: avgMod,
      confidence,
    },
  };
}

/**
 * Detect QR candidates in an RGBA image using custom Finder detection
 * and also provide a fallback localization via jsQR (for extreme skew/blur/inverted).
 */
export function detectQRCandidates(
  rgba: Uint8ClampedArray,
  gray: GrayImage
): Array<{ candidate: DetectedCandidate; dimension: number; homography: number[] }> {
  const results: Array<{ candidate: DetectedCandidate; dimension: number; homography: number[] }> = [];
  const { width, height } = gray;

  // 1. Custom Finder Pattern scan (normal + inverted)
  for (const inverted of [false, true]) {
    const bin = adaptiveBinarize(gray, inverted, 0.08);
    const centers = findFinderCenters(bin, width, height);
    if (centers.length < 3) continue;

    // Group strong triples (allows finding multiple QRs in one photo)
    const used = new Set<number>();
    const maxCandidates = Math.min(4, Math.floor(centers.length / 3));

    for (let g = 0; g < maxCandidates; g++) {
      let bestTriple: [number, number, number] | null = null;
      let bestScore = -1;

      for (let i = 0; i < centers.length && i < 12; i++) {
        if (used.has(i)) continue;
        for (let j = i + 1; j < centers.length && j < 12; j++) {
          if (used.has(j)) continue;
          for (let k = j + 1; k < centers.length && k < 12; k++) {
            if (used.has(k)) continue;
            const c0 = centers[i];
            const c1 = centers[j];
            const c2 = centers[k];
            const modAvg = (c0.moduleSize + c1.moduleSize + c2.moduleSize) / 3;
            const modSpread = Math.max(
              Math.abs(c0.moduleSize - modAvg),
              Math.abs(c1.moduleSize - modAvg),
              Math.abs(c2.moduleSize - modAvg)
            ) / modAvg;
            if (modSpread > 0.45) continue;

            const { tl, tr, bl } = orderFinderPatterns(c0, c1, c2);
            const dTR = dist(tl, tr);
            const dBL = dist(tl, bl);
            if (dTR < modAvg * 10 || dBL < modAvg * 10) continue;
            const ratio = Math.min(dTR, dBL) / Math.max(dTR, dBL);
            if (ratio < 0.6) continue;

            const v1x = tr.x - tl.x, v1y = tr.y - tl.y;
            const v2x = bl.x - tl.x, v2y = bl.y - tl.y;
            const cos = Math.abs((v1x * v2x + v1y * v2y) / (dTR * dBL));
            if (cos > 0.45) continue;

            const score = (c0.count + c1.count + c2.count) * ratio * (1 - cos);
            if (score > bestScore) {
              bestScore = score;
              bestTriple = [i, j, k];
            }
          }
        }
      }

      if (!bestTriple) break;
      const [i, j, k] = bestTriple;
      used.add(i); used.add(j); used.add(k);
      const { tl, tr, bl } = orderFinderPatterns(centers[i], centers[j], centers[k]);
      const conf = Math.min(1, (tl.count + tr.count + bl.count) / 18);
      const { corners, dimension } = cornersFromFinders(tl, tr, bl, bin, width, height, inverted, conf);
      const H = computeHomography(
        [
          { x: 0, y: 0 },
          { x: dimension, y: 0 },
          { x: dimension, y: dimension },
          { x: 0, y: dimension },
        ],
        [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
      );
      if (H) {
        results.push({
          candidate: {
            id: results.length,
            label: `QR #${results.length + 1} (${dimension}×${dimension}${inverted ? ', 反転' : ''})`,
            corners,
          },
          dimension,
          homography: H,
        });
      }
    }
    if (results.length > 0 && !inverted) break;
  }

  // 2. Cross-check / fallback via jsQR localization (great for heavily blurred, skewed, or inverted photos)
  try {
    const jsqrRes = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
    if (jsqrRes?.location) {
      const loc = jsqrRes.location;
      const estDim = jsqrRes.version >= 1 && jsqrRes.version <= 40
        ? versionToDimension(jsqrRes.version)
        : 21;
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
      // Check if luminance at finder center is brighter than outer white -> inverted!
      const fCenterIdx = Math.round(loc.topLeftFinderPattern.y) * width + Math.round(loc.topLeftFinderPattern.x);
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
        // Put jsQR-refined exact corners first when no duplicate exists, or replace duplicate if higher precision
        const dupIdx = results.findIndex(
          (r) => dist(r.candidate.corners.finderTopLeft, corners.finderTopLeft) < corners.estimatedModuleSizePx * 4
        );
        const entry = {
          candidate: {
            id: dupIdx >= 0 ? dupIdx : results.length,
            label: `QR #${(dupIdx >= 0 ? dupIdx : results.length) + 1} (V${jsqrRes.version}, ${estDim}×${estDim}${corners.inverted ? ', 反転' : ''})`,
            corners,
          },
          dimension: estDim,
          homography: H,
        };
        if (dupIdx >= 0) {
          // Keep jsQR-refined corners as primary for accurate sampling of arbitrary perspective photos
          results[dupIdx] = entry;
        } else {
          results.unshift(entry);
        }
      }
    }
  } catch {
    // Ignore fallback error
  }

  return results;
}
