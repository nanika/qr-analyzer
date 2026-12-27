import type { RSBlockResult } from '../types';
import { getCoreT, type Locale } from '../../i18n';

/** GF(2^8) with QR Code primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D) */
const EXP_TABLE = new Uint8Array(512);
const LOG_TABLE = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP_TABLE[i] = x;
    LOG_TABLE[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    EXP_TABLE[i] = EXP_TABLE[i - 255];
  }
})();

export function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP_TABLE[LOG_TABLE[a] + LOG_TABLE[b]];
}

export function gfDiv(a: number, b: number): number {
  if (b === 0) throw new Error('GF(2^8) division by zero');
  if (a === 0) return 0;
  return EXP_TABLE[(LOG_TABLE[a] + 255 - LOG_TABLE[b]) % 255];
}

export function gfPow(a: number, p: number): number {
  if (p === 0) return 1;
  if (a === 0) return 0;
  return EXP_TABLE[(LOG_TABLE[a] * p) % 255];
}

export function gfInv(a: number): number {
  if (a === 0) throw new Error('GF(2^8) inverse of zero');
  return EXP_TABLE[255 - LOG_TABLE[a]];
}

/** Multiply two polynomials represented in ascending degree order: p[0] + p[1]*x + ... */
function polyMulAsc(a: number[], b: number[]): number[] {
  const res = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) {
      res[i + j] ^= gfMul(a[i], b[j]);
    }
  }
  return res;
}

/** Evaluate ascending polynomial p[0] + p[1]*x + ... at x */
function polyEvalAsc(p: number[], x: number): number {
  let y = 0;
  for (let i = p.length - 1; i >= 0; i--) {
    y = gfMul(y, x) ^ p[i];
  }
  return y;
}

/** Build RS generator polynomial in descending order (for encoding) */
export function buildGeneratorPoly(ecLength: number): number[] {
  let g = [1];
  for (let i = 0; i < ecLength; i++) {
    // Multiply by (x + alpha^i) in descending order
    const next = new Array(g.length + 1).fill(0);
    const root = EXP_TABLE[i];
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= gfMul(g[j], root);
    }
    g = next;
  }
  return g;
}

/** Compute Reed-Solomon EC bytes for data bytes */
export function rsEncode(data: number[], ecLength: number): number[] {
  const gen = buildGeneratorPoly(ecLength);
  const rem = new Array(ecLength).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let i = 0; i < ecLength; i++) {
        rem[i] ^= gfMul(gen[i + 1], factor);
      }
    }
  }
  return rem;
}

/** Compute syndromes S_j = r(alpha^j) for j = 0..ecLength-1 */
export function computeSyndromes(received: number[], ecLength: number): number[] {
  const syndromes = new Array(ecLength).fill(0);
  for (let j = 0; j < ecLength; j++) {
    const root = EXP_TABLE[j];
    let val = 0;
    for (let i = 0; i < received.length; i++) {
      val = gfMul(val, root) ^ received[i];
    }
    syndromes[j] = val;
  }
  return syndromes;
}

/**
 * Standard Berlekamp-Massey algorithm on a syndrome sequence.
 * Returns ascending error locator polynomial Sigma(x) with Sigma[0] = 1.
 */
function berlekampMassey(syndromes: number[]): number[] {
  let C = [1];
  let B = [1];
  let L = 0;
  let m = 1;
  let b = 1;

  for (let n = 0; n < syndromes.length; n++) {
    let d = syndromes[n];
    for (let i = 1; i <= L; i++) {
      if (i < C.length && n - i >= 0) {
        d ^= gfMul(C[i], syndromes[n - i]);
      }
    }
    if (d === 0) {
      m++;
    } else {
      const T = C.slice();
      const coef = gfDiv(d, b);
      const shiftedLen = B.length + m;
      while (C.length < shiftedLen) C.push(0);
      for (let i = 0; i < B.length; i++) {
        C[i + m] ^= gfMul(coef, B[i]);
      }
      if (2 * L <= n) {
        L = n + 1 - L;
        B = T;
        b = d;
        m = 1;
      } else {
        m++;
      }
    }
  }
  // Trim trailing zeros
  while (C.length > 1 && C[C.length - 1] === 0) {
    C.pop();
  }
  return C;
}

/**
 * Decode a single Reed-Solomon block over GF(2^8), supporting optional erasure indices.
 * Array index 0 corresponds to highest polynomial degree x^(n-1).
 */
export function rsDecodeBlock(
  received: number[],
  dataCodewords: number,
  ecCodewords: number,
  blockIndex: number,
  group: 1 | 2,
  erasureIndices: number[] = [],
  locale?: Locale
): RSBlockResult {
  const t = getCoreT(locale);
  const n = received.length;
  const maxCorrectableErrors = Math.floor(ecCodewords / 2);
  const uniqueErasures = Array.from(new Set(erasureIndices.filter((i) => i >= 0 && i < n))).sort(
    (a, b) => a - b
  );
  const syndromes = computeSyndromes(received, ecCodewords);
  const hasErrors = syndromes.some((s) => s !== 0);

  if (!hasErrors) {
    return {
      blockIndex,
      group,
      dataCodewords,
      ecCodewords,
      totalCodewords: n,
      maxCorrectableErrors,
      observedBytes: received.slice(),
      correctedBytes: received.slice(),
      syndromes,
      hasErrors: false,
      success: true,
      errorCount: 0,
      erasureCount: uniqueErasures.length,
      errorPositions: [],
      errorMagnitudes: [],
      erasurePositions: uniqueErasures,
    };
  }

  if (uniqueErasures.length > ecCodewords) {
    return {
      blockIndex,
      group,
      dataCodewords,
      ecCodewords,
      totalCodewords: n,
      maxCorrectableErrors,
      observedBytes: received.slice(),
      correctedBytes: received.slice(),
      syndromes,
      hasErrors: true,
      success: false,
      errorCount: 0,
      erasureCount: uniqueErasures.length,
      errorPositions: [],
      errorMagnitudes: [],
      erasurePositions: uniqueErasures,
      uncorrectableReason: t('core.rs.erasuresExceeded', {
        erasures: uniqueErasures.length,
        ec: ecCodewords,
      }),
    };
  }

  try {
    // 1. Build erasure locator polynomial Gamma(x) = prod(1 + X_k * x)
    let gamma = [1];
    for (const pos of uniqueErasures) {
      const power = n - 1 - pos;
      const Xk = EXP_TABLE[power % 255];
      gamma = polyMulAsc(gamma, [1, Xk]);
    }

    // 2. Compute Forney modified syndromes T_i = sum_{j=0}^{s} Gamma_j * S_{i + s - j}
    const s = uniqueErasures.length;
    const modLen = ecCodewords - s;
    let sigma = [1];
    if (modLen > 0) {
      const modSyndromes = new Array(modLen).fill(0);
      for (let i = 0; i < modLen; i++) {
        let sum = 0;
        for (let j = 0; j <= s; j++) {
          sum ^= gfMul(gamma[j] ?? 0, syndromes[i + s - j]);
        }
        modSyndromes[i] = sum;
      }
      sigma = berlekampMassey(modSyndromes);
    }

    const unknownErrorBound = Math.floor((ecCodewords - s) / 2);
    const sigmaDeg = sigma.length - 1;
    if (sigmaDeg > unknownErrorBound) {
      return {
        blockIndex,
        group,
        dataCodewords,
        ecCodewords,
        totalCodewords: n,
        maxCorrectableErrors,
        observedBytes: received.slice(),
        correctedBytes: received.slice(),
        syndromes,
        hasErrors: true,
        success: false,
        errorCount: sigmaDeg,
        erasureCount: s,
        errorPositions: [],
        errorMagnitudes: [],
        erasurePositions: uniqueErasures,
        uncorrectableReason: t('core.rs.unknownExceeded', {
          errors: sigmaDeg,
          bound: unknownErrorBound,
        }),
      };
    }

    // 3. Combined locator Lambda(x) = Gamma(x) * Sigma(x)
    const lambda = polyMulAsc(gamma, sigma);
    while (lambda.length > 1 && lambda[lambda.length - 1] === 0) lambda.pop();
    const totalLocatorDeg = lambda.length - 1;

    // 4. Chien search for roots X_k^-1 in {alpha^-(n-1), ..., alpha^0}
    const foundPositions: number[] = [];
    for (let pos = 0; pos < n; pos++) {
      const power = n - 1 - pos;
      const Xk = EXP_TABLE[power % 255];
      const XkInv = gfInv(Xk);
      if (polyEvalAsc(lambda, XkInv) === 0) {
        foundPositions.push(pos);
      }
    }

    if (foundPositions.length !== totalLocatorDeg) {
      return {
        blockIndex,
        group,
        dataCodewords,
        ecCodewords,
        totalCodewords: n,
        maxCorrectableErrors,
        observedBytes: received.slice(),
        correctedBytes: received.slice(),
        syndromes,
        hasErrors: true,
        success: false,
        errorCount: totalLocatorDeg,
        erasureCount: s,
        errorPositions: foundPositions,
        errorMagnitudes: [],
        erasurePositions: uniqueErasures,
        uncorrectableReason: t('core.rs.locatorFailed', {
          roots: foundPositions.length,
          degree: totalLocatorDeg,
        }),
      };
    }

    // 5. Error evaluator polynomial Omega(x) = S(x) * Lambda(x) mod x^ecCodewords
    const omegaFull = polyMulAsc(syndromes, lambda);
    const omega = omegaFull.slice(0, ecCodewords);

    // Formal derivative Lambda'(x) in GF(2^8): keep only odd-degree terms shifted down by 1
    const lambdaDeriv: number[] = [];
    for (let i = 1; i < lambda.length; i += 2) {
      lambdaDeriv[i - 1] = lambda[i];
      if (i < lambda.length - 1) lambdaDeriv[i] = 0;
    }

    // 6. Forney algorithm: Y_k = X_k * Omega(X_k^-1) / Lambda'(X_k^-1) (fcr = 0)
    const corrected = received.slice();
    const errorPositions: number[] = [];
    const errorMagnitudes: number[] = [];

    for (const pos of foundPositions) {
      const power = n - 1 - pos;
      const Xk = EXP_TABLE[power % 255];
      const XkInv = gfInv(Xk);
      const num = gfMul(Xk, polyEvalAsc(omega, XkInv));
      const den = polyEvalAsc(lambdaDeriv, XkInv);
      if (den === 0) {
        throw new Error(t('core.rs.forneyZero'));
      }
      const mag = gfDiv(num, den);
      if (mag !== 0) {
        corrected[pos] ^= mag;
        errorPositions.push(pos);
        errorMagnitudes.push(mag);
      }
    }

    // 7. Verify all syndromes of corrected codeword are zero
    const verify = computeSyndromes(corrected, ecCodewords);
    if (verify.some((v) => v !== 0)) {
      return {
        blockIndex,
        group,
        dataCodewords,
        ecCodewords,
        totalCodewords: n,
        maxCorrectableErrors,
        observedBytes: received.slice(),
        correctedBytes: received.slice(),
        syndromes,
        hasErrors: true,
        success: false,
        errorCount: errorPositions.length,
        erasureCount: s,
        errorPositions,
        errorMagnitudes,
        erasurePositions: uniqueErasures,
        uncorrectableReason: t('core.rs.syndromeCheckFailed'),
      };
    }

    return {
      blockIndex,
      group,
      dataCodewords,
      ecCodewords,
      totalCodewords: n,
      maxCorrectableErrors,
      observedBytes: received.slice(),
      correctedBytes: corrected,
      syndromes,
      hasErrors: true,
      success: true,
      errorCount: errorPositions.length,
      erasureCount: s,
      errorPositions,
      errorMagnitudes,
      erasurePositions: uniqueErasures,
    };
  } catch (err) {
    return {
      blockIndex,
      group,
      dataCodewords,
      ecCodewords,
      totalCodewords: n,
      maxCorrectableErrors,
      observedBytes: received.slice(),
      correctedBytes: received.slice(),
      syndromes,
      hasErrors: true,
      success: false,
      errorCount: 0,
      erasureCount: uniqueErasures.length,
      errorPositions: [],
      errorMagnitudes: [],
      erasurePositions: uniqueErasures,
      uncorrectableReason: err instanceof Error ? err.message : t('core.rs.genericError'),
    };
  }
}
