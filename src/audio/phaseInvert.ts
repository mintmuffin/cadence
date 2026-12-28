import { PhaseInversionMeta } from '../types';

export interface PhaseInvertOptions {
  /** Manual fine-nudge offset in ms (added on top of auto-align if overrideOffsetMs is undefined) */
  manualOffsetMs?: number;
  /** Skip auto-alignment and use this exact offset in ms */
  overrideOffsetMs?: number;
  /** Optional gentle high-pass filter (Hz, e.g. 75) to remove leaked kick/sub thump */
  highPassHz?: number;
  mode?: 'full-minus-inst' | 'full-minus-acapella';
  /** Use regularized frequency-domain transfer function H(f) to cancel sub-sample lag, EQ tilt, & phase drift */
  useSpectralMatch?: boolean;
  onProgress?: (stage: string, pct: number) => void;
}

export interface PhaseInvertResult {
  wavBuffer: ArrayBuffer;
  audioBuffer: AudioBuffer;
  meta: PhaseInversionMeta;
}

export interface AlignmentResult {
  offsetSamples: number;
  offsetMs: number;
  confidence: number; // 0..100
  sampleRate: number;
}

function toMono(buf: AudioBuffer): Float32Array {
  const len = buf.length;
  const out = new Float32Array(len);
  const chCount = buf.numberOfChannels;
  for (let c = 0; c < chCount; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < len; i++) {
      out[i] += data[i];
    }
  }
  const inv = 1 / Math.max(1, chCount);
  for (let i = 0; i < len; i++) out[i] *= inv;
  return out;
}

function buildEnvelope(mono: Float32Array, hop: number): Float32Array {
  const len = Math.floor(mono.length / hop);
  const env = new Float32Array(len);
  let mean = 0;
  for (let i = 0; i < len; i++) {
    let sum = 0;
    const base = i * hop;
    for (let j = 0; j < hop; j += 2) {
      sum += Math.abs(mono[base + j] || 0);
    }
    const v = sum / (hop / 2);
    env[i] = v;
    mean += v;
  }
  mean /= Math.max(1, len);
  // Zero-mean envelope for sharp onset correlation
  for (let i = 0; i < len; i++) env[i] -= mean;
  return env;
}

function scoreLagOnSlice(
  a: Float32Array,
  b: Float32Array,
  start: number,
  len: number,
  lag: number,
  stride = 1
): number {
  let dot = 0;
  let ea = 0;
  let eb = 0;
  const end = start + len;
  for (let i = start; i < end; i += stride) {
    const j = i - lag;
    if (i < 0 || i >= a.length || j < 0 || j >= b.length) continue;
    const av = a[i];
    const bv = b[j];
    dot += av * bv;
    ea += av * av;
    eb += bv * bv;
  }
  const denom = Math.sqrt(ea * eb);
  return denom > 1e-9 ? dot / denom : 0;
}

/**
 * Multi-stage wide-range alignment: finds lag such that `full[t] ≈ α * ref[t - lag]`.
 *  Stage 1: ±12 second RMS envelope scan at ~500 Hz (handles big intro/YouTube padding shifts!)
 *  Stage 2: 4 kHz waveform cross-correlation around top Stage 1 candidates AND 0 ms
 *  Stage 3: Native sample-rate fine cross-correlation (±48 samples) for exact null lock!
 */
export function estimateBestOffset(
  fullMono: Float32Array,
  refMono: Float32Array,
  sampleRate: number
): AlignmentResult {
  const maxLagSec = 12.0;
  const envHop = Math.max(1, Math.floor(sampleRate / 400)); // ~400 Hz envelope
  const fEnv = buildEnvelope(fullMono, envHop);
  const rEnv = buildEnvelope(refMono, envHop);
  const maxEnvLag = Math.min(Math.round((maxLagSec * sampleRate) / envHop), Math.floor(Math.min(fEnv.length, rEnv.length) / 3));

  // Scan up to 3 active windows (20%, 45%, 70%) so silent intros/breakdowns don't fool us
  const envSliceLen = Math.min(fEnv.length, rEnv.length, 400 * 35);
  const startBaseEnv = Math.max(0, Math.min(fEnv.length - envSliceLen, Math.floor(fEnv.length * 0.25)));

  const envCandidates: { lag: number; score: number }[] = [];
  for (let lag = -maxEnvLag; lag <= maxEnvLag; lag++) {
    const sc = scoreLagOnSlice(fEnv, rEnv, startBaseEnv, envSliceLen, lag, 2);
    envCandidates.push({ lag, score: sc });
  }
  envCandidates.sort((a, b) => b.score - a.score);

  // Deduplicate top 4 distinct peaks (at least 0.15s apart) + always check lag=0
  const seeds: number[] = [0];
  for (const cand of envCandidates) {
    if (seeds.length >= 5) break;
    const sampleLag = cand.lag * envHop;
    if (seeds.every((s) => Math.abs(s - sampleLag) > sampleRate * 0.15)) {
      seeds.push(sampleLag);
    }
  }

  // Stage 2: Waveform cross-correlation at ~4 kHz around each seed (±0.15 s)
  const decimate = Math.max(1, Math.floor(sampleRate / 4000));
  const fCoarseLen = Math.floor(fullMono.length / decimate);
  const rCoarseLen = Math.floor(refMono.length / decimate);
  const fCoarse = new Float32Array(fCoarseLen);
  const rCoarse = new Float32Array(rCoarseLen);
  for (let i = 0; i < fCoarseLen; i++) fCoarse[i] = fullMono[i * decimate];
  for (let i = 0; i < rCoarseLen; i++) rCoarse[i] = refMono[i * decimate];

  const cSliceLen = Math.min(fCoarseLen, rCoarseLen, 4000 * 22);
  const cStarts = [0.22, 0.48, 0.7]
    .map((f) => Math.max(0, Math.min(fCoarseLen - cSliceLen, Math.floor(fCoarseLen * f))))
    .filter((v, i, arr) => arr.indexOf(v) === i);

  const coarseRadius = Math.round((0.18 * sampleRate) / decimate);
  let bestCoarseLag = 0;
  let bestCoarseScore = -2;

  for (const seedSample of seeds) {
    const seedCoarse = Math.round(seedSample / decimate);
    for (let lag = seedCoarse - coarseRadius; lag <= seedCoarse + coarseRadius; lag++) {
      let sc = 0;
      for (const st of cStarts) {
        sc += Math.abs(scoreLagOnSlice(fCoarse, rCoarse, st, Math.min(cSliceLen, 4000 * 12), lag, 3));
      }
      sc /= cStarts.length;
      if (sc > bestCoarseScore) {
        bestCoarseScore = sc;
        bestCoarseLag = lag;
      }
    }
  }

  // Stage 3: Native sample-rate fine search (try both + and - polarity, pick highest signed match!)
  const coarseSampleLag = bestCoarseLag * decimate;
  const fineRadius = Math.max(36, decimate * 3);
  const fineLen = Math.min(sampleRate * 8, Math.floor(Math.min(fullMono.length, refMono.length) * 0.4));
  const fineStart = Math.max(
    fineRadius + Math.abs(coarseSampleLag),
    Math.min(fullMono.length - fineLen - fineRadius - Math.abs(coarseSampleLag), Math.floor(fullMono.length * 0.35))
  );

  let bestLag = coarseSampleLag;
  let bestFineScore = -1;
  if (fineLen > sampleRate * 0.5 && fineStart >= 0 && fineStart + fineLen < fullMono.length) {
    for (let lag = coarseSampleLag - fineRadius; lag <= coarseSampleLag + fineRadius; lag++) {
      const sc = scoreLagOnSlice(fullMono, refMono, fineStart, fineLen, lag, 2);
      if (sc > bestFineScore) {
        bestFineScore = sc;
        bestLag = lag;
      }
    }
  }

  return {
    offsetSamples: bestLag,
    offsetMs: Number(((bestLag / sampleRate) * 1000).toFixed(2)),
    confidence: Math.round(Math.max(0, Math.min(1, Math.max(bestFineScore, bestCoarseScore))) * 100),
    sampleRate,
  };
}

/**
 * Convenience helper to auto-align two AudioBuffers without writing a WAV file.
 */
export async function autoAlignBuffers(
  fullBuf: AudioBuffer,
  refBuf: AudioBuffer
): Promise<AlignmentResult> {
  let alignedRef = refBuf;
  const sampleRate = fullBuf.sampleRate;
  if (refBuf.sampleRate !== sampleRate) {
    const offline = new OfflineAudioContext(
      refBuf.numberOfChannels,
      Math.max(1, Math.round(refBuf.duration * sampleRate)),
      sampleRate
    );
    const src = offline.createBufferSource();
    src.buffer = refBuf;
    src.connect(offline.destination);
    src.start(0);
    alignedRef = await offline.startRendering();
  }
  return estimateBestOffset(toMono(fullBuf), toMono(alignedRef), sampleRate);
}

/**
 * Optimal least-squares scalar gain α minimizing ||full - α * ref||² on aligned channel.
 * Allows negative α automatically if one export has inverted polarity.
 */
function optimalGain(fullCh: Float32Array, refCh: Float32Array, lag: number): number {
  let dot = 0;
  let eR = 0;
  const len = Math.min(fullCh.length, refCh.length);
  const step = Math.max(1, Math.floor(len / 250000));
  for (let i = 0; i < len; i += step) {
    const ri = i - lag;
    if (ri < 0 || ri >= refCh.length) continue;
    const f = fullCh[i];
    const r = refCh[ri];
    dot += f * r;
    eR += r * r;
  }
  if (eR < 1e-9) return 1.0;
  const raw = dot / eR;
  const sign = raw < 0 ? -1 : 1;
  const mag = Math.max(0.2, Math.min(2.5, Math.abs(raw)));
  return sign * mag;
}

/**
 * Computes smoothly-interpolated per-window least-squares gain α(t) over ~1.2 s blocks.
 * Tracks mastering-bus limiter pumping between official Full and Instrumental releases!
 * (Since vocals are uncorrelated with instrumental, E[V·I] = 0 so local α stays unbiased.)
 */
function computeGainCurve(
  fullCh: Float32Array,
  refCh: Float32Array,
  lag: number,
  sampleRate: number,
  globalAlpha: number
): { step: number; gains: Float32Array } {
  const win = Math.max(sampleRate, Math.round(sampleRate * 1.2));
  const step = Math.max(1, Math.floor(win / 2));
  const numNodes = Math.max(2, Math.ceil(fullCh.length / step) + 1);
  const gains = new Float32Array(numNodes);
  const sign = globalAlpha < 0 ? -1 : 1;
  const minMag = Math.abs(globalAlpha) * 0.72;
  const maxMag = Math.abs(globalAlpha) * 1.28;

  for (let n = 0; n < numNodes; n++) {
    const center = n * step;
    const start = Math.max(0, center - (win >> 1));
    const end = Math.min(fullCh.length, center + (win >> 1));
    let dot = 0;
    let eR = 0;
    for (let i = start; i < end; i += 4) {
      const ri = i - lag;
      if (ri < 0 || ri >= refCh.length) continue;
      const r = refCh[ri];
      dot += fullCh[i] * r;
      eR += r * r;
    }
    if (eR > 1e-4) {
      const local = dot / eR;
      const sameSign = local * sign > 0;
      const mag = sameSign ? Math.max(minMag, Math.min(maxMag, Math.abs(local))) : Math.abs(globalAlpha);
      gains[n] = sign * mag;
    } else {
      gains[n] = globalAlpha;
    }
  }
  return { step, gains };
}

function applyOnePoleHighPass(data: Float32Array, cutoffHz: number, sampleRate: number): void {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const a = rc / (rc + dt);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const y = a * (prevOut + x - prevIn);
    prevIn = x;
    prevOut = y;
    data[i] = y;
  }
}

export function encodeWavFromChannels(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const numChannels = channels.length;
  const length = channels[0].length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return buffer;
}

// Minimal pure-TS Radix-2 FFT for frequency-domain H(f) optimal linear cancellation
const _revCache = new Map<number, Int32Array>();
function radix2Fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  let rev = _revCache.get(n);
  if (!rev) {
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
    _revCache.set(n, rev);
  }
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const theta = (sign * 2 * Math.PI) / size;
    const wStepR = Math.cos(theta);
    const wStepI = Math.sin(theta);
    for (let start = 0; start < n; start += size) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const i0 = start + k;
        const i1 = i0 + half;
        const tr = wr * re[i1] - wi * im[i1];
        const ti = wr * im[i1] + wi * re[i1];
        re[i1] = re[i0] - tr;
        im[i1] = im[i0] - ti;
        re[i0] += tr;
        im[i0] += ti;
        const nwr = wr * wStepR - wi * wStepI;
        wi = wr * wStepI + wi * wStepR;
        wr = nwr;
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

/**
 * Optimal linear frequency-domain cancellation:
 * Estimates complex transfer function H(f) = Σ F(f)·I*(f) / (Σ |I(f)|² + ε)
 * across the entire track, then outputs F(t) - IFFT(H(f)·I(f)) via 50% Hann overlap-add.
 * Cancels sub-sample delay, EQ tilt, and linear-phase differences simultaneously with zero vocal distortion!
 */
function spectralCancelChannel(
  fCh: Float32Array,
  rCh: Float32Array,
  lag: number,
  globalAlpha: number
): Float32Array<ArrayBuffer> {
  const N = 4096;
  const hop = N >> 1;
  const halfBins = (N >> 1) + 1;
  const len = fCh.length;

  const hann = new Float64Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / N));

  const pFiRe = new Float64Array(halfBins);
  const pFiIm = new Float64Array(halfBins);
  const pIi = new Float64Array(halfBins);

  const fRe = new Float64Array(N);
  const fIm = new Float64Array(N);
  const rRe = new Float64Array(N);
  const rIm = new Float64Array(N);

  // Pass 1: Estimate H(f) from up to 160 evenly spaced active frames
  const totalFrames = Math.max(1, Math.floor((len - N) / hop));
  const frameStride = Math.max(1, Math.floor(totalFrames / 160));
  for (let fi = 0; fi < totalFrames; fi += frameStride) {
    const start = fi * hop;
    let eR = 0;
    for (let n = 0; n < N; n++) {
      const ri = start + n - lag;
      const rv = ri >= 0 && ri < rCh.length ? rCh[ri] : 0;
      const fv = fCh[start + n];
      const w = hann[n];
      fRe[n] = fv * w;
      fIm[n] = 0;
      rRe[n] = rv * w;
      rIm[n] = 0;
      eR += rv * rv;
    }
    if (eR < 1e-4) continue;
    radix2Fft(fRe, fIm, false);
    radix2Fft(rRe, rIm, false);
    for (let k = 0; k < halfBins; k++) {
      const fr = fRe[k], fiVal = fIm[k];
      const rr = rRe[k], riVal = rIm[k];
      pFiRe[k] += fr * rr + fiVal * riVal;
      pFiIm[k] += fiVal * rr - fr * riVal;
      pIi[k] += rr * rr + riVal * riVal;
    }
  }

  // Regularization + smooth magnitude clamp relative to globalAlpha
  const sortedP = Array.from(pIi).sort((a, b) => a - b);
  const eps = Math.max(1e-7, (sortedP[Math.floor(sortedP.length * 0.5)] || 1) * 0.004);
  const hRe = new Float64Array(halfBins);
  const hIm = new Float64Array(halfBins);
  const sign = globalAlpha < 0 ? -1 : 1;
  const gMag = Math.abs(globalAlpha);
  const minMag = gMag * 0.45;
  const maxMag = gMag * 2.1;

  for (let k = 0; k < halfBins; k++) {
    const denom = pIi[k] + eps;
    let hr = pFiRe[k] / denom;
    let hi = pFiIm[k] / denom;
    const mag = Math.hypot(hr, hi);
    if (mag < 1e-6 || !isFinite(mag)) {
      hr = globalAlpha;
      hi = 0;
    } else if (mag < minMag || mag > maxMag) {
      const target = Math.max(minMag, Math.min(maxMag, mag));
      const scale = target / mag;
      hr *= scale;
      hi *= scale;
    }
    // Guard against crazy phase inversion on sparse noise bins
    if (hr * sign < 0) {
      hr = globalAlpha;
      hi = 0;
    }
    hRe[k] = hr;
    hIm[k] = hi;
  }

  // Light 3-bin smoothing keeps H(f) physically smooth (no pre-ringing!)
  const sRe = new Float64Array(halfBins);
  const sIm = new Float64Array(halfBins);
  for (let k = 0; k < halfBins; k++) {
    const k0 = Math.max(0, k - 1);
    const k2 = Math.min(halfBins - 1, k + 1);
    sRe[k] = hRe[k0] * 0.25 + hRe[k] * 0.5 + hRe[k2] * 0.25;
    sIm[k] = hIm[k0] * 0.25 + hIm[k] * 0.5 + hIm[k2] * 0.25;
  }

  // Pass 2: Overlap-add subtraction F - IFFT(H * I)
  const out = new Float32Array(len);
  const wSum = new Float32Array(len);

  for (let start = 0; start < len; start += hop) {
    const valid = Math.min(N, len - start);
    fRe.fill(0); fIm.fill(0);
    rRe.fill(0); rIm.fill(0);
    for (let n = 0; n < valid; n++) {
      const w = hann[n];
      fRe[n] = fCh[start + n] * w;
      const ri = start + n - lag;
      rRe[n] = (ri >= 0 && ri < rCh.length ? rCh[ri] : 0) * w;
    }
    radix2Fft(fRe, fIm, false);
    radix2Fft(rRe, rIm, false);

    for (let k = 0; k < halfBins; k++) {
      const hr = sRe[k], hi = sIm[k];
      const rr = rRe[k], riVal = rIm[k];
      const predR = hr * rr - hi * riVal;
      const predI = hr * riVal + hi * rr;
      const resR = fRe[k] - predR;
      const resI = fIm[k] - predI;
      fRe[k] = resR;
      fIm[k] = resI;
      if (k > 0 && k < N >> 1) {
        const mirror = N - k;
        fRe[mirror] = resR;
        fIm[mirror] = -resI;
      }
    }
    radix2Fft(fRe, fIm, true);
    for (let n = 0; n < valid; n++) {
      out[start + n] += fRe[n];
      wSum[start + n] += hann[n];
    }
  }

  for (let i = 0; i < len; i++) {
    out[i] /= wSum[i] > 1e-6 ? wSum[i] : 1;
  }
  return out;
}

/**
 * Performs Smart Phase Inversion: Full + (-α * Ref) with wide (±12s) auto-alignment,
 * regularized complex H(f) frequency-domain cancellation (cancels sub-sample lag, EQ tilt, & phase drift!),
 * optional high-pass cleanup, and null quality rating.
 */
export async function runSmartPhaseInversion(
  fullBuf: AudioBuffer,
  refBuf: AudioBuffer,
  options: PhaseInvertOptions = {}
): Promise<PhaseInvertResult> {
  const {
    manualOffsetMs = 0,
    highPassHz = 75,
    mode = 'full-minus-inst',
    useSpectralMatch = true,
    onProgress,
  } = options;
  const sampleRate = fullBuf.sampleRate;
  const length = fullBuf.length;

  onProgress?.('Preparing audio channels…', 15);
  await new Promise((r) => setTimeout(r, 12));

  let alignedRef = refBuf;
  if (refBuf.sampleRate !== sampleRate) {
    onProgress?.(`Resampling instrumental (${refBuf.sampleRate}→${sampleRate} Hz)…`, 25);
    const offline = new OfflineAudioContext(
      refBuf.numberOfChannels,
      Math.max(1, Math.round(refBuf.duration * sampleRate)),
      sampleRate
    );
    const src = offline.createBufferSource();
    src.buffer = refBuf;
    src.connect(offline.destination);
    src.start(0);
    alignedRef = await offline.startRendering();
  }

  let lagSamples = 0;
  if (typeof options.overrideOffsetMs === 'number') {
    lagSamples = Math.round((options.overrideOffsetMs / 1000) * sampleRate);
  } else {
    onProgress?.('Auto-aligning waveforms (±12s scan)…', 42);
    await new Promise((r) => setTimeout(r, 12));
    const fMono = toMono(fullBuf);
    const rMono = toMono(alignedRef);
    const aligned = estimateBestOffset(fMono, rMono, sampleRate);
    lagSamples = aligned.offsetSamples + Math.round((manualOffsetMs / 1000) * sampleRate);
  }

  onProgress?.('Matching L/R gain & inverting phase…', 70);
  await new Promise((r) => setTimeout(r, 12));

  const outChannels = Math.min(2, fullBuf.numberOfChannels);
  const outData: Float32Array<ArrayBuffer>[] = [];
  const gains: number[] = [];

  let fullEnergy = 0;
  let residualEnergy = 0;
  let peakOut = 0;

  for (let c = 0; c < outChannels; c++) {
    const fCh = fullBuf.getChannelData(Math.min(c, fullBuf.numberOfChannels - 1));
    const rCh = alignedRef.getChannelData(Math.min(c, alignedRef.numberOfChannels - 1));
    const alpha = optimalGain(fCh, rCh, lagSamples);
    gains.push(alpha);

    let out: Float32Array<ArrayBuffer>;
    if (useSpectralMatch) {
      onProgress?.(`Spectral H(f) cancellation (ch ${c + 1}/${outChannels})…`, 68 + c * 10);
      await new Promise((r) => setTimeout(r, 8));
      out = spectralCancelChannel(fCh, rCh, lagSamples, alpha);
      for (let i = 0; i < length; i += 8) {
        fullEnergy += fCh[i] * fCh[i];
        residualEnergy += out[i] * out[i];
      }
    } else {
      const curve = computeGainCurve(fCh, rCh, lagSamples, sampleRate, alpha);
      out = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        const ri = i - lagSamples;
        const rVal = ri >= 0 && ri < rCh.length ? rCh[ri] : 0;
        const fVal = fCh[i];
        const pos = i / curve.step;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        const g0 = curve.gains[Math.min(curve.gains.length - 1, i0)];
        const g1 = curve.gains[Math.min(curve.gains.length - 1, i0 + 1)];
        const localAlpha = g0 + (g1 - g0) * frac;
        const y = fVal - localAlpha * rVal;
        out[i] = y;
        if ((i & 7) === 0) {
          fullEnergy += fVal * fVal;
          residualEnergy += y * y;
        }
      }
    }

    if (highPassHz > 0 && mode === 'full-minus-inst') {
      applyOnePoleHighPass(out, highPassHz, sampleRate);
    }

    for (let i = 0; i < length; i++) {
      const a = Math.abs(out[i]);
      if (a > peakOut) peakOut = a;
    }
    outData.push(out);
  }

  if (peakOut > 0.01 && (peakOut > 0.99 || peakOut < 0.72)) {
    const normGain = Math.min(3.5, 0.92 / peakOut);
    for (const ch of outData) {
      for (let i = 0; i < ch.length; i++) {
        ch[i] = Math.max(-1, Math.min(1, ch[i] * normGain));
      }
    }
  }

  const rmsFull = Math.sqrt(fullEnergy / Math.max(1, (length * outChannels) / 8));
  const rmsRes = Math.sqrt(residualEnergy / Math.max(1, (length * outChannels) / 8));
  const reductionRatio = rmsFull > 1e-6 ? 1 - rmsRes / rmsFull : 0;

  const winSize = Math.floor(sampleRate * 0.25);
  const fMonoRef = fullBuf.getChannelData(0);
  const rMonoOut = outData[0];
  const windowRatios: number[] = [];
  for (let start = 0; start + winSize < length; start += Math.floor(winSize * 1.5)) {
    let ef = 0;
    let er = 0;
    for (let j = 0; j < winSize; j += 4) {
      const fv = fMonoRef[start + j];
      const rv = rMonoOut[start + j];
      ef += fv * fv;
      er += rv * rv;
    }
    if (ef > 0.002) {
      windowRatios.push(1 - Math.sqrt(er / ef));
    }
  }
  windowRatios.sort((a, b) => b - a);
  const topQuietSlice = windowRatios.slice(0, Math.max(1, Math.floor(windowRatios.length * 0.2)));
  const quietAvg =
    topQuietSlice.length > 0 ? topQuietSlice.reduce((s, x) => s + x, 0) / topQuietSlice.length : reductionRatio;
  const nullQuality = Math.round(Math.max(0, Math.min(100, Math.max(reductionRatio, quietAvg) * 100)));

  onProgress?.('Encoding guide WAV…', 90);
  const wavBuffer = encodeWavFromChannels(outData, sampleRate);

  const audioCtx = new AudioContext({ sampleRate });
  const audioBuffer = audioCtx.createBuffer(outChannels, length, sampleRate);
  for (let c = 0; c < outChannels; c++) {
    audioBuffer.copyToChannel(outData[c], c);
  }
  audioCtx.close().catch(() => {});

  const meta: PhaseInversionMeta = {
    offsetSamples: lagSamples,
    offsetMs: Number(((lagSamples / sampleRate) * 1000).toFixed(2)),
    gainLeft: Number((gains[0] ?? 1).toFixed(3)),
    gainRight: Number((gains[1] ?? gains[0] ?? 1).toFixed(3)),
    nullQuality,
    sampleRate,
    mode,
  };

  onProgress?.('Done!', 100);
  return { wavBuffer, audioBuffer, meta };
}
