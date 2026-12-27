import jsQR from 'jsqr';
import type { DetectedCorners } from '../types';
import { versionToDimension } from '../qr/tables';
import type { GrayImage } from './preprocess';
import { computeHomography, dist } from './homography';

export interface JsQRFallbackMatch {
  corners: DetectedCorners;
  dimension: number;
  homography: number[];
  score: number;
}

/**
 * Cross-check / fallback QR localization using jsQR.
 */
export function detectViaJsQR(
  rgba: Uint8ClampedArray,
  gray: GrayImage
): JsQRFallbackMatch | null {
  const { width, height } = gray;
  try {
    const jsqrRes = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
    if (!jsqrRes?.location) return null;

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

    const homography = computeHomography(
      [
        { x: 0, y: 0 },
        { x: estDim, y: 0 },
        { x: estDim, y: estDim },
        { x: 0, y: estDim },
      ],
      [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
    );
    if (!homography) return null;

    return {
      corners,
      dimension: estDim,
      homography,
      score: 200,
    };
  } catch {
    return null;
  }
}
