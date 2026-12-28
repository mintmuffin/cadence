/**
 * Pure-TypeScript high-speed FFT library:
 *  - In-place Radix-2 Cooley-Tukey FFT for any power-of-2 size (e.g., 4096, 8192)
 *  - Mixed-Radix FFT for size 7680 (= 15 × 512), matching UVR Kim_Vocal_2.onnx native n_fft = 7680!
 */

const bitRevCache = new Map<number, Int32Array>();
const twiddleCache = new Map<string, { cos: Float64Array; sin: Float64Array }>();

function getBitRev(n: number): Int32Array {
  let rev = bitRevCache.get(n);
  if (rev) return rev;
  rev = new Int32Array(n);
  const bits = Math.round(Math.log2(n));
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    rev[i] = r;
  }
  bitRevCache.set(n, rev);
  return rev;
}

function getRadix2Twiddles(n: number, inverse: boolean) {
  const key = `${n}:${inverse ? 1 : 0}`;
  let cached = twiddleCache.get(key);
  if (cached) return cached;
  const half = n >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const sign = inverse ? 1 : -1;
  for (let i = 0; i < half; i++) {
    const a = (sign * 2 * Math.PI * i) / n;
    cos[i] = Math.cos(a);
    sin[i] = Math.sin(a);
  }
  cached = { cos, sin };
  twiddleCache.set(key, cached);
  return cached;
}

export function fftRadix2(re: Float32Array | Float64Array, im: Float32Array | Float64Array, inverse = false): void {
  const n = re.length;
  const rev = getBitRev(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  const tw = getRadix2Twiddles(n, inverse);
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const ti = k * step;
        const wr = tw.cos[ti];
        const wi = tw.sin[ti];
        const i0 = start + k;
        const i1 = i0 + half;
        const xr = re[i1];
        const xi = im[i1];
        const tr = wr * xr - wi * xi;
        const tiVal = wr * xi + wi * xr;
        re[i1] = re[i0] - tr;
        im[i1] = im[i0] - tiVal;
        re[i0] += tr;
        im[i0] += tiVal;
      }
    }
  }

  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }
}

// Precomputed twiddles for 7680 = 15 × 512 mixed-radix DFT
const M = 15;
const K = 512;
const N7680 = M * K;

const W15_COS = new Float64Array(M * M);
const W15_SIN = new Float64Array(M * M);
for (let p = 0; p < M; p++) {
  for (let q = 0; q < M; q++) {
    const a = (-2 * Math.PI * p * q) / M;
    W15_COS[p * M + q] = Math.cos(a);
    W15_SIN[p * M + q] = Math.sin(a);
  }
}

const W_MIX_COS = new Float64Array(M * K);
const W_MIX_SIN = new Float64Array(M * K);
for (let m = 0; m < M; m++) {
  for (let k = 0; k < K; k++) {
    const a = (-2 * Math.PI * m * k) / N7680;
    W_MIX_COS[m * K + k] = Math.cos(a);
    W_MIX_SIN[m * K + k] = Math.sin(a);
  }
}

export class Fft7680 {
  private subRe = Array.from({ length: M }, () => new Float64Array(K));
  private subIm = Array.from({ length: M }, () => new Float64Array(K));
  private colRe = new Float64Array(M);
  private colIm = new Float64Array(M);

  /**
   * Forward or inverse DFT of length 7680 (15 × 512).
   */
  transform(re: Float32Array, im: Float32Array, inverse = false): void {
    const sign = inverse ? -1 : 1;

    // Step 1: 15 sub-FFTs of size 512 (decimation in time: x[m + 15*k])
    for (let m = 0; m < M; m++) {
      const sr = this.subRe[m];
      const si = this.subIm[m];
      for (let k = 0; k < K; k++) {
        const idx = m + M * k;
        sr[k] = re[idx];
        si[k] = im[idx];
      }
      fftRadix2(sr, si, inverse);
    }

    // Step 2: Combine with twiddle factors and 15-point DFT along m
    for (let k = 0; k < K; k++) {
      for (let m = 0; m < M; m++) {
        const sr = this.subRe[m][k];
        const si = this.subIm[m][k];
        const wr = W_MIX_COS[m * K + k];
        const wi = sign * W_MIX_SIN[m * K + k];
        this.colRe[m] = wr * sr - wi * si;
        this.colIm[m] = wr * si + wi * sr;
      }

      for (let p = 0; p < M; p++) {
        let sumR = 0;
        let sumI = 0;
        const base = p * M;
        for (let m = 0; m < M; m++) {
          const wr = W15_COS[base + m];
          const wi = sign * W15_SIN[base + m];
          const cr = this.colRe[m];
          const ci = this.colIm[m];
          sumR += wr * cr - wi * ci;
          sumI += wr * ci + wi * cr;
        }
        const outIdx = k + p * K;
        if (inverse) {
          re[outIdx] = sumR / M;
          im[outIdx] = sumI / M;
        } else {
          re[outIdx] = sumR;
          im[outIdx] = sumI;
        }
      }
    }
  }
}
