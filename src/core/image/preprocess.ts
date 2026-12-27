export interface GrayImage {
  width: number;
  height: number;
  data: Uint8Array; // Luminance [0..255]
  integral: Float64Array; // (width+1)*(height+1) integral image for fast local mean
}

export function rgbaToGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): GrayImage {
  const n = width * height;
  const data = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    // Rec. 709 luma
    data[i] = Math.round(0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]);
  }

  const iw = width + 1;
  const integral = new Float64Array(iw * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const baseCurr = (y + 1) * iw;
    const basePrev = y * iw;
    const dataRow = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += data[dataRow + x];
      integral[baseCurr + x + 1] = integral[basePrev + x + 1] + rowSum;
    }
  }

  return { width, height, data, integral };
}

export function getLocalMean(gray: GrayImage, cx: number, cy: number, radius: number): number {
  const x0 = Math.max(0, Math.floor(cx - radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const x1 = Math.min(gray.width - 1, Math.floor(cx + radius));
  const y1 = Math.min(gray.height - 1, Math.floor(cy + radius));
  const count = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1));
  const iw = gray.width + 1;
  const sum =
    gray.integral[(y1 + 1) * iw + (x1 + 1)] -
    gray.integral[y0 * iw + (x1 + 1)] -
    gray.integral[(y1 + 1) * iw + x0] +
    gray.integral[y0 * iw + x0];
  return sum / count;
}

export function computeHistogram(data: Uint8Array | Float32Array): number[] {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < data.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round(data[i])));
    hist[v]++;
  }
  return hist;
}

export function computeOtsuThreshold(data: Uint8Array | Float32Array): number {
  const hist = computeHistogram(data);
  const total = data.length;
  if (total === 0) return 127;

  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 127;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Adaptive local binarization (Bradley-Roth integral threshold).
 * Returns Uint8Array of 0 (light) or 1 (dark).
 */
export function adaptiveBinarize(gray: GrayImage, inverted = false, tBias = 0.08): Uint8Array {
  const { width, height, data } = gray;
  const out = new Uint8Array(width * height);
  const radius = Math.max(8, Math.round(Math.min(width, height) / 14));

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const mean = getLocalMean(gray, x, y, radius);
      const val = data[rowOff + x];
      if (!inverted) {
        out[rowOff + x] = val < mean * (1 - tBias) ? 1 : 0;
      } else {
        out[rowOff + x] = val > mean * (1 + tBias) ? 1 : 0;
      }
    }
  }
  return out;
}

/**
 * Estimate image sharpness using variance of a discrete Laplacian filter
 * (sampled on a grid for speed). Useful for camera focus/blur feedback.
 */
export function estimateSharpness(gray: GrayImage): number {
  const { width, height, data } = gray;
  if (width < 4 || height < 4) return 0;
  const stepX = Math.max(1, Math.floor(width / 160));
  const stepY = Math.max(1, Math.floor(height / 160));
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y += stepY) {
    for (let x = 1; x < width - 1; x += stepX) {
      const i = y * width + x;
      const lap =
        4 * data[i] -
        data[i - 1] -
        data[i + 1] -
        data[i - width] -
        data[i + width];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

/** Bilinear luminance sample at subpixel coordinate (x, y) */
export function sampleGrayBilinear(gray: GrayImage, x: number, y: number): number {
  const { width, height, data } = gray;
  const cx = Math.max(0, Math.min(width - 1.001, x));
  const cy = Math.max(0, Math.min(height - 1.001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const p00 = data[y0 * width + x0];
  const p10 = data[y0 * width + x1];
  const p01 = data[y1 * width + x0];
  const p11 = data[y1 * width + x1];

  const top = p00 + (p10 - p00) * fx;
  const bot = p01 + (p11 - p01) * fx;
  return top + (bot - top) * fy;
}
