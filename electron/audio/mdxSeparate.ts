import path from 'path';
import fs from 'fs';
import { Fft7680 } from './fft';
import { resolveAssetPath } from '../paths';

// UVR Kim_Vocal_2.onnx native architecture parameters
const N_FFT = 7680;
const HOP = 1024;
const DIM_F = 3072;
const DIM_T = 256;
const CHUNK_SAMPLES = HOP * (DIM_T - 1); // 261,120 samples (~5.92 s @ 44.1 kHz)
const PAD = N_FFT >> 1; // 3840
const COMPENSATE = 1.035; // Standard UVR Kim_Vocal_2 compensation factor

const HANN = new Float32Array(N_FFT);
for (let i = 0; i < N_FFT; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / N_FFT));
}

let sessionPromise: Promise<any> | null = null;
let ortModule: any = null;

function resolveModelPath(): string {
  return resolveAssetPath('models/Kim_Vocal_2.onnx').path;
}

export function resetMdxSession(): void {
  sessionPromise = null;
}

export function isMdxModelAvailable(): boolean {
  return resolveAssetPath('models/Kim_Vocal_2.onnx').source !== 'missing';
}

async function getSession(): Promise<{ ort: any; session: any }> {
  if (!ortModule) ortModule = require('onnxruntime-node');
  if (!sessionPromise) {
    const modelPath = resolveModelPath();
    if (!fs.existsSync(modelPath)) {
      throw new Error('Kim_Vocal_2.onnx is not installed. Download it from Settings → Optional Models & Tools.');
    }
    sessionPromise = ortModule.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
      logSeverityLevel: 3,
      graphOptimizationLevel: 'all',
    }).catch((err: Error) => {
      sessionPromise = null;
      throw err;
    });
  }
  return { ort: ortModule, session: await sessionPromise };
}

function getReflectSample(arr: Float32Array, idx: number): number {
  const len = arr.length;
  if (len <= 1) return arr[0] || 0;
  let i = idx;
  if (i < 0) i = -i;
  if (i >= len) {
    const period = 2 * (len - 1);
    i = i % period;
    if (i >= len) i = period - i;
  }
  return arr[i];
}

/**
 * Separates stereo 44.1 kHz audio using UVR Kim_Vocal_2.onnx locally on CPU via onnxruntime-node.
 * Works both as:
 *  - Hybrid cleaner on top of `Full - H(f)*Inst` residual (wipes out remaining 3-5% bleed!)
 *  - Standalone vocal extractor for single-file songs (no instrumental required!)
 */
export async function separateVocalsMdx(
  leftBuf: ArrayBuffer,
  rightBuf: ArrayBuffer,
  onProgress?: (pct: number, stage: string) => void
): Promise<{ left: ArrayBuffer; right: ArrayBuffer }> {
  const { ort, session } = await getSession();
  const inL = new Float32Array(leftBuf);
  const inR = new Float32Array(rightBuf);
  const totalLen = Math.min(inL.length, inR.length);

  const outL = new Float32Array(totalLen);
  const outR = new Float32Array(totalLen);
  const normW = new Float32Array(totalLen);

  // 50% overlap-add with smooth raised-cosine chunk window eliminates boundary clicks
  const step = CHUNK_SAMPLES >> 1;
  const chunkWin = new Float32Array(CHUNK_SAMPLES);
  for (let i = 0; i < CHUNK_SAMPLES; i++) {
    chunkWin[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / CHUNK_SAMPLES);
  }

  const fft = new Fft7680();
  const frameRe = new Float32Array(N_FFT);
  const frameIm = new Float32Array(N_FFT);
  const specData = new Float32Array(4 * DIM_F * DIM_T);
  const tmpL = new Float32Array(CHUNK_SAMPLES + N_FFT);
  const tmpR = new Float32Array(CHUNK_SAMPLES + N_FFT);
  const winSum = new Float32Array(CHUNK_SAMPLES + N_FFT);

  const starts: number[] = [];
  if (totalLen <= CHUNK_SAMPLES) {
    starts.push(0);
  } else {
    for (let s = 0; s < totalLen; s += step) {
      if (s + CHUNK_SAMPLES >= totalLen) {
        starts.push(Math.max(0, totalLen - CHUNK_SAMPLES));
        break;
      }
      starts.push(s);
    }
  }

  for (let ci = 0; ci < starts.length; ci++) {
    const start = starts[ci];
    onProgress?.(Math.round((ci / starts.length) * 96), `MDX-Net vocal pass (${ci + 1}/${starts.length})…`);

    // STFT (left & right stereo channels -> [1, 4, 3072, 256])
    for (let ch = 0; ch < 2; ch++) {
      const src = ch === 0 ? inL : inR;
      const reBase = (ch * 2) * DIM_F * DIM_T;
      const imBase = (ch * 2 + 1) * DIM_F * DIM_T;

      for (let t = 0; t < DIM_T; t++) {
        const frameStart = start + t * HOP - PAD;
        for (let n = 0; n < N_FFT; n++) {
          const sampleIdx = frameStart + n;
          const v = sampleIdx >= 0 && sampleIdx < totalLen ? src[sampleIdx] : getReflectSample(src, sampleIdx);
          frameRe[n] = v * HANN[n];
          frameIm[n] = 0;
        }
        fft.transform(frameRe, frameIm, false);
        for (let f = 0; f < DIM_F; f++) {
          const idx = f * DIM_T + t;
          specData[reBase + idx] = frameRe[f];
          specData[imBase + idx] = frameIm[f];
        }
      }
    }

    // Run Kim_Vocal_2.onnx inference
    const inputTensor = new ort.Tensor('float32', specData, [1, 4, DIM_F, DIM_T]);
    const outMap = await session.run({ [session.inputNames[0]]: inputTensor });
    const outSpec = outMap[session.outputNames[0]].data as Float32Array;

    // ISTFT reconstruction with conjugate symmetry
    tmpL.fill(0);
    tmpR.fill(0);
    winSum.fill(0);

    for (let t = 0; t < DIM_T; t++) {
      const outPos = t * HOP;
      for (let n = 0; n < N_FFT; n++) winSum[outPos + n] += HANN[n] * HANN[n];

      for (let ch = 0; ch < 2; ch++) {
        const reBase = (ch * 2) * DIM_F * DIM_T;
        const imBase = (ch * 2 + 1) * DIM_F * DIM_T;
        frameRe.fill(0);
        frameIm.fill(0);

        for (let f = 0; f < DIM_F; f++) {
          const idx = f * DIM_T + t;
          const re = outSpec[reBase + idx];
          const im = outSpec[imBase + idx];
          frameRe[f] = re;
          frameIm[f] = im;
          if (f > 0) {
            const mirror = N_FFT - f;
            frameRe[mirror] = re;
            frameIm[mirror] = -im;
          }
        }
        fft.transform(frameRe, frameIm, true);
        const dst = ch === 0 ? tmpL : tmpR;
        for (let n = 0; n < N_FFT; n++) {
          dst[outPos + n] += frameRe[n] * HANN[n];
        }
      }
    }

    // Write overlap-added chunk into output stereo buffer
    const copyLen = Math.min(CHUNK_SAMPLES, totalLen - start);
    for (let i = 0; i < copyLen; i++) {
      const denom = winSum[PAD + i] > 1e-6 ? winSum[PAD + i] : 1;
      const w = starts.length === 1 ? 1 : chunkWin[i];
      outL[start + i] += (tmpL[PAD + i] / denom) * COMPENSATE * w;
      outR[start + i] += (tmpR[PAD + i] / denom) * COMPENSATE * w;
      normW[start + i] += w;
    }

    // Yield event loop so IPC stays responsive
    await new Promise((r) => setImmediate(r));
  }

  for (let i = 0; i < totalLen; i++) {
    const w = normW[i] > 1e-6 ? normW[i] : 1;
    outL[i] = Math.max(-1, Math.min(1, outL[i] / w));
    outR[i] = Math.max(-1, Math.min(1, outR[i] / w));
  }

  onProgress?.(100, 'MDX-Net cleanup done!');
  return { left: outL.buffer, right: outR.buffer };
}
