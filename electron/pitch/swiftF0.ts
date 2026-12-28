import path from 'path';
import fs from 'fs';
import { PitchPoint, NoteBlock } from '../types_shared';
import { resolveAssetPath } from '../paths';

let sessionPromise: Promise<any> | null = null;
let ortModule: any = null;

function resolveModelPath(): string {
  return resolveAssetPath('models/swift-f0.onnx').path;
}

export function isSwiftF0Available(): boolean {
  return resolveAssetPath('models/swift-f0.onnx').source !== 'missing';
}

async function getSession(): Promise<{ ort: any; session: any }> {
  if (!ortModule) ortModule = require('onnxruntime-node');
  if (!sessionPromise) {
    const modelPath = resolveModelPath();
    if (!fs.existsSync(modelPath)) {
      throw new Error(`SwiftF0 model not found at ${modelPath}`);
    }
    sessionPromise = ortModule.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
      logSeverityLevel: 3,
    }).catch((err: Error) => {
      sessionPromise = null;
      throw err;
    });
  }
  return { ort: ortModule, session: await sessionPromise };
}

function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

function frameRmsAtHop(mono: Float32Array, numFrames: number, hop = 256, win = 1024): Float32Array {
  const out = new Float32Array(numFrames);
  const half = win >> 1;
  for (let i = 0; i < numFrames; i++) {
    const center = i * hop + (hop >> 1);
    const start = Math.max(0, center - half);
    const end = Math.min(mono.length, center + half);
    let e = 0;
    const len = Math.max(1, end - start);
    for (let j = start; j < end; j += 2) e += mono[j] * mono[j];
    out[i] = Math.sqrt((e * 2) / len);
  }
  return out;
}

function rmsAtSample(mono: Float32Array, center: number, win = 640): number {
  const half = win >> 1;
  const s = Math.max(0, center - half);
  const e = Math.min(mono.length, center + half);
  let sum = 0;
  const len = Math.max(1, e - s);
  for (let i = s; i < e; i += 2) sum += mono[i] * mono[i];
  return Math.sqrt((sum * 2) / len);
}

function segmentPitchToNotes(points: PitchPoint[]): NoteBlock[] {
  if (points.length === 0) return [];
  const blocks: NoteBlock[] = [];
  let runStart = points[0].timeMs;
  let runLast = points[0].timeMs;
  let runMidis: number[] = [points[0].midi];

  const flush = () => {
    const dur = runLast - runStart;
    if (dur >= 65 && runMidis.length >= 2) {
      const sorted = [...runMidis].sort((a, b) => a - b);
      const medianMidi = Math.round(sorted[Math.floor(sorted.length / 2)]);
      blocks.push({
        id: `sf-${blocks.length}`,
        startMs: runStart,
        endMs: runLast + 18,
        midi: medianMidi,
        type: 'normal',
      });
    }
  };

  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const prev = points[i - 1];
    const gap = p.timeMs - prev.timeMs;
    const avg = runMidis.reduce((s, v) => s + v, 0) / runMidis.length;
    if (gap <= 56 && Math.abs(p.midi - avg) <= 0.65) {
      runLast = p.timeMs;
      runMidis.push(p.midi);
    } else {
      flush();
      runStart = p.timeMs;
      runLast = p.timeMs;
      runMidis = [p.midi];
    }
  }
  flush();
  return blocks;
}

export async function getSwiftF0RawCurve(
  mono16kBuffer: ArrayBuffer,
  fmin = 80,
  fmax = 1100
): Promise<{ hz: Float32Array; conf: Float32Array; hop: number; sr: number }> {
  const { ort, session } = await getSession();
  const mono = new Float32Array(mono16kBuffer);
  const sr = 16000;
  const hop = 256; // 16.0 ms
  const chunkSamples = sr * 30;
  const overlapSamples = Math.floor(sr * 0.5);
  const totalFrames = Math.ceil(mono.length / hop);
  const outHz = new Float32Array(totalFrames);
  const outConf = new Float32Array(totalFrames);
  const fminT = new ort.Tensor('float32', new Float32Array([fmin]), [1]);
  const fmaxT = new ort.Tensor('float32', new Float32Array([fmax]), [1]);

  for (let start = 0; start < mono.length; start += chunkSamples) {
    const padStart = Math.max(0, start - overlapSamples);
    const padEnd = Math.min(mono.length, start + chunkSamples + overlapSamples);
    const slice = mono.subarray(padStart, padEnd);
    if (slice.length < 1024) break;
    const res = await session.run({
      audio: new ort.Tensor('float32', slice, [1, slice.length]),
      fmin: fminT,
      fmax: fmaxT,
    });
    const hz = res.pitch.data as Float32Array;
    const conf = res.confidence.data as Float32Array;
    const keepEnd = Math.min(mono.length, start + chunkSamples);
    for (let i = 0; i < hz.length; i++) {
      const gs = padStart + i * hop + (hop >> 1);
      if (gs < start || gs >= keepEnd) continue;
      const gi = Math.floor(gs / hop);
      if (gi >= 0 && gi < totalFrames) {
        outHz[gi] = hz[i];
        outConf[gi] = conf[i];
      }
    }
  }
  return { hz: outHz, conf: outConf, hop, sr };
}

/**
 * Runs SwiftF0 (132 KB local ONNX) with:
 *  - Dual-threshold hysteresis voicing (enter >= 0.87, sustain >= 0.64) to eliminate breathy/cymbal false starts
 *    WITHOUT cutting off soft endings or vibrato!
 *  - Optional cross-track Vocal-vs-Instrumental SNR gating
 *  - Normalized per-frame RMS loudness envelope for natural synth phrasing
 */
export async function runSwiftF0Extraction(
  mono16kBuffer: ArrayBuffer,
  fmin = 85,
  fmax = 1100,
  _confThreshold = 0.87,
  inst16kBuffer?: ArrayBuffer | null
): Promise<{ pitch: PitchPoint[]; notes: NoteBlock[]; engine: 'swiftf0' }> {
  const { ort, session } = await getSession();
  const mono = new Float32Array(mono16kBuffer);
  const inst = inst16kBuffer ? new Float32Array(inst16kBuffer) : null;
  if (mono.length < 1024) {
    return { pitch: [], notes: [], engine: 'swiftf0' };
  }

  const sr = 16000;
  const hop = 256; // 16.0 ms native frame rate
  const chunkSamples = sr * 30;
  const overlapSamples = Math.floor(sr * 0.5);
  const fminT = new ort.Tensor('float32', new Float32Array([fmin]), [1]);
  const fmaxT = new ort.Tensor('float32', new Float32Array([fmax]), [1]);

  const enterConf = 0.87;
  const stayConf = 0.64;
  const rawPoints: PitchPoint[] = [];

  for (let start = 0; start < mono.length; start += chunkSamples) {
    const padStart = Math.max(0, start - overlapSamples);
    const padEnd = Math.min(mono.length, start + chunkSamples + overlapSamples);
    const slice = mono.subarray(padStart, padEnd);
    if (slice.length < 1024) break;

    const audioTensor = new ort.Tensor('float32', slice, [1, slice.length]);
    const out = await session.run({ audio: audioTensor, fmin: fminT, fmax: fmaxT });
    const hzData = out.pitch.data as Float32Array;
    const confData = out.confidence.data as Float32Array;
    const rmsArr = frameRmsAtHop(slice, hzData.length, hop);

    const sortedRms = Array.from(rmsArr).sort((a, b) => a - b);
    const p92 = sortedRms[Math.floor(sortedRms.length * 0.92)] || 0.05;
    const silenceFloor = Math.max(0.004, p92 * 0.05);

    const keepEnd = Math.min(mono.length, start + chunkSamples);
    let voiced = false;

    for (let i = 0; i < hzData.length; i++) {
      const globalSample = padStart + i * hop + (hop >> 1);
      if (globalSample < start || globalSample >= keepEnd) continue;
      const hz = hzData[i];
      const conf = confData[i];
      const rms = rmsArr[i];

      let snrOk = true;
      if (inst && globalSample < inst.length) {
        const iRms = rmsAtSample(inst, globalSample, 640);
        if (iRms > p92 * 0.15 && rms / (iRms + 1e-6) < 0.09) snrOk = false;
      }

      const validBasic = Boolean(hz && hz >= fmin && hz <= fmax && rms >= silenceFloor && snrOk);
      if (!validBasic) {
        voiced = false;
        continue;
      }

      // Hysteresis: strict onset (kills upward consonant/cymbal false starts), relaxed sustain (keeps vibrato!)
      if (!voiced) {
        if (conf >= enterConf) voiced = true;
        else continue;
      } else if (conf < stayConf) {
        voiced = false;
        continue;
      }

      rawPoints.push({
        timeMs: Math.round((globalSample / sr) * 1000),
        freq: hz,
        midi: freqToMidi(hz),
        confidence: conf,
        rms: Math.min(1, rms / Math.max(1e-4, p92)),
      });
    }
  }

  // Drop isolated short blips (< 32 ms)
  const kept: PitchPoint[] = [];
  let rStart = 0;
  for (let i = 1; i <= rawPoints.length; i++) {
    const broken = i === rawPoints.length || rawPoints[i].timeMs - rawPoints[i - 1].timeMs > 48;
    if (broken) {
      if (i - rStart >= 2) {
        for (let k = rStart; k < i; k++) kept.push(rawPoints[k]);
      }
      rStart = i;
    }
  }

  // Gentle 3-frame median smooth (kills 1-frame spikes without blurring vibrato)
  const smoothed: PitchPoint[] = kept.map((curr, i, arr) => {
    const win: number[] = [];
    for (let j = Math.max(0, i - 1); j <= Math.min(arr.length - 1, i + 1); j++) {
      if (Math.abs(arr[j].timeMs - curr.timeMs) <= 36) win.push(arr[j].midi);
    }
    win.sort((a, b) => a - b);
    const med = win[Math.floor(win.length / 2)] ?? curr.midi;
    if (win.length >= 3 && Math.abs(curr.midi - med) > 4) {
      return { ...curr, midi: med, freq: 440 * Math.pow(2, (med - 69) / 12) };
    }
    return curr;
  });

  // Trim classic breathy upward release swoops while vocal loudness collapses
  const filtered: PitchPoint[] = [];
  for (let i = 0; i < smoothed.length; i++) {
    const curr = smoothed[i];
    const next = smoothed[i + 1];
    const prev = smoothed[i - 1];
    const isEnding = !next || next.timeMs - curr.timeMs > 48;
    if (
      isEnding &&
      prev &&
      curr.timeMs - prev.timeMs <= 36 &&
      curr.midi - prev.midi > 2.2 &&
      (curr.rms ?? 1) < (prev.rms ?? 1) * 0.65
    ) {
      continue;
    }
    filtered.push(curr);
  }

  const allMidis = filtered.map((p) => p.midi).sort((a, b) => a - b);
  const globalMed = allMidis.length > 0 ? allMidis[Math.floor(allMidis.length * 0.5)] : 64;
  const finalPts = filtered.filter((p) => {
    if (p.midi < globalMed - 15 && p.confidence < 0.92) return false;
    if (p.midi > globalMed + 16 && p.confidence < 0.92) return false;
    return true;
  });

  return { pitch: finalPts, notes: segmentPitchToNotes(finalPts), engine: 'swiftf0' };
}
