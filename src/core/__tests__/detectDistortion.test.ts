import { describe, expect, it } from 'vitest';
import { analyzeImageData } from '../analyze';
import { applyHomography, computeHomography } from '../image/detect';
import { encodeQR } from '../qr/encoder';
import { DEFAULT_SAMPLING_PARAMS, type Point2D } from '../types';

/**
 * Render a QR matrix into an RGBA ImageData warped by an arbitrary 4-corner perspective transform.
 * Optionally renders circular dots + center logo occlusion to mimic stylized QRs (e.g., Chrome QR).
 */
function renderWarpedQR(
  matrix: (0 | 1)[][],
  dstCorners: [Point2D, Point2D, Point2D, Point2D],
  width: number,
  height: number,
  options: { circularDots?: boolean; centerLogoRadiusMod?: number; bgGray?: number } = {}
): ImageData {
  const dim = matrix.length;
  const bgGray = options.bgGray ?? 248;
  // Map destination image pixel -> QR module coordinate [0..dim]
  const invH = computeHomography(dstCorners, [
    { x: 0, y: 0 },
    { x: dim, y: 0 },
    { x: dim, y: dim },
    { x: 0, y: dim },
  ]);
  if (!invH) throw new Error('Failed to compute inverse homography');

  const data = new Uint8ClampedArray(width * height * 4);
  const halfDim = dim / 2;
  const logoR = options.centerLogoRadiusMod ?? 0;

  const isFinderCell = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= dim - 7) || (r >= dim - 7 && c < 7);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = applyHomography(invH, x + 0.5, y + 0.5);
      let lum = bgGray;

      if (p.x >= -4 && p.x < dim + 4 && p.y >= -4 && p.y < dim + 4) {
        lum = 255; // Quiet zone white
      }

      if (p.x >= 0 && p.x < dim && p.y >= 0 && p.y < dim) {
        const c = Math.floor(p.x);
        const r = Math.floor(p.y);
        const fx = p.x - c - 0.5;
        const fy = p.y - r - 0.5;

        if (logoR > 0 && Math.hypot(p.x - halfDim, p.y - halfDim) < logoR) {
          // Stylized dark logo block in center with white border
          lum = Math.hypot(p.x - halfDim, p.y - halfDim) < logoR * 0.65 ? 18 : 255;
        } else if (matrix[r][c] === 1) {
          if (options.circularDots && !isFinderCell(r, c)) {
            lum = Math.hypot(fx, fy) <= 0.42 ? 12 : 255;
          } else {
            lum = 12;
          }
        } else {
          lum = 255;
        }
      }

      const idx = (y * width + x) * 4;
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = lum;
      data[idx + 3] = 255;
    }
  }

  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

function rotateCorners(cx: number, cy: number, halfSize: number, deg: number): [Point2D, Point2D, Point2D, Point2D] {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const base: [Point2D, Point2D, Point2D, Point2D] = [
    { x: -halfSize, y: -halfSize },
    { x: halfSize, y: -halfSize },
    { x: halfSize, y: halfSize },
    { x: -halfSize, y: halfSize },
  ];
  return base.map((p) => ({
    x: cx + p.x * cos - p.y * sin,
    y: cy + p.x * sin + p.y * cos,
  })) as [Point2D, Point2D, Point2D, Point2D];
}

describe('QR detection under arbitrary rotation, trapezoid, and diamond distortion', () => {
  const payload = 'https://example.com/?key1=value1&key2=value2#hash';
  const enc = encodeQR([{ mode: 'byte', value: payload }], 'M');

  it.each([15, 30, 45, 67, 125])('decodes QR rotated by %d degrees', (deg) => {
    const img = renderWarpedQR(enc.matrix, rotateCorners(200, 200, 115, deg), 400, 400);
    const { result } = analyzeImageData(img, `rot-${deg}.png`, 'upload', '', DEFAULT_SAMPLING_PARAMS, 0);
    expect(result.stage).toBe('decoded');
    expect(result.bitstream?.primaryText).toBe(payload);
  });

  it('decodes QR with trapezoid (perspective tilt) distortion', () => {
    const corners: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 115, y: 85 },
      { x: 285, y: 92 },
      { x: 325, y: 315 },
      { x: 75, y: 308 },
    ];
    const img = renderWarpedQR(enc.matrix, corners, 400, 400);
    const { result } = analyzeImageData(img, 'trapezoid.png', 'upload', '', DEFAULT_SAMPLING_PARAMS, 0);
    expect(result.stage).toBe('decoded');
    expect(result.bitstream?.primaryText).toBe(payload);
  });

  it('decodes QR with diamond (shear) distortion', () => {
    const corners: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 130, y: 95 },
      { x: 330, y: 120 },
      { x: 270, y: 310 },
      { x: 70, y: 285 },
    ];
    const img = renderWarpedQR(enc.matrix, corners, 400, 400);
    const { result } = analyzeImageData(img, 'diamond.png', 'upload', '', DEFAULT_SAMPLING_PARAMS, 0);
    expect(result.stage).toBe('decoded');
    expect(result.bitstream?.primaryText).toBe(payload);
  });

  it('decodes QR with combined rotation + trapezoid + diamond distortion', () => {
    const corners: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 185, y: 55 },
      { x: 335, y: 170 },
      { x: 215, y: 345 },
      { x: 72, y: 205 },
    ];
    const img = renderWarpedQR(enc.matrix, corners, 400, 400);
    const { result } = analyzeImageData(img, 'combined.png', 'upload', '', DEFAULT_SAMPLING_PARAMS, 0);
    expect(result.stage).toBe('decoded');
    expect(result.bitstream?.primaryText).toBe(payload);
  });

  it('decodes circular-dot + center-logo QR rotated by 45 degrees', () => {
    const encH = encodeQR([{ mode: 'byte', value: payload }], 'Q');
    const img = renderWarpedQR(encH.matrix, rotateCorners(200, 200, 118, 45), 400, 400, {
      circularDots: true,
      centerLogoRadiusMod: 3.5,
    });
    const { result } = analyzeImageData(img, 'stylized-rot45.png', 'upload', '', DEFAULT_SAMPLING_PARAMS, 0);
    expect(result.stage).toBe('decoded');
    expect(result.bitstream?.primaryText).toBe(payload);
  });
});
