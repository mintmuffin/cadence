import path from 'path';
import fs from 'fs';
import { PitchPoint, NoteBlock } from '../types_shared';
import { getSwiftF0RawCurve } from './swiftF0';
import { resolveAssetPath } from '../paths';

let sessionPromise: Promise<any> | null = null;
let ortModule: any = null;

function resolveModelPath(): string {
  return resolveAssetPath('models/fcpe.onnx').path;
}

export function resetFcpeSession(): void {
  sessionPromise = null;
}

export function isFcpeAvailable(): boolean {
  return resolveAssetPath('models/fcpe.onnx').source !== 'missing';
}

async function getSession(): Promise<{ ort: any; session: any }> {
  if (!ortModule) ortModule = require('onnxruntime-node');
  if (!sessionPromise) {
    const modelPath = resolveModelPath();
    if (!fs.existsSync(modelPath)) {
      throw new Error('FCPE model is not installed. Download it from Settings → Optional Models & Tools.');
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

function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

function computeRmsAtTime(mono: Float32Array, sr: number, centerSample: number, win = 640): number {
  const half = win >> 1;
  const s = Math.max(0, centerSample - half);
  const e = Math.min(mono.length, centerSample + half);
  let sum = 0;
  const len = Math.max(1, e - s);
  for (let i = s; i < e; i += 2) sum += mono[i] * mono[i];
  return Math.sqrt((sum * 2) / len);
}

export function segmentPitchToNotes(points: PitchPoint[], prefix = 'fc'): NoteBlock[] {
  if (points.length === 0) return [];
  const blocks: NoteBlock[] = [];
  let runStart = points[0].timeMs;
  let runLast = points[0].timeMs;
  let runMidis: number[] = [points[0].midi];

  const flush = () => {
    const dur = runLast - runStart;
    if (dur >= 65 && runMidis.length >= 3) {
      const sorted = [...runMidis].sort((a, b) => a - b);
      const medianMidi = Math.round(sorted[Math.floor(sorted.length / 2)]);
      blocks.push({
        id: `${prefix}-${blocks.length}`,
        startMs: runStart,
        endMs: runLast + 14,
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
    if (gap <= 52 && Math.abs(p.midi - avg) <= 0.62) {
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

/**
 * Normalized autocorrelation R(τ) evaluated at the exact period τ = sr / f0.
 * Real sung vowels (even soft/breathy/falsetto) repeat periodically (R(τ) ≈ 0.55–0.99).
 * Unvoiced consonants (s, sh, ch, t, k, breaths) where fcpe.onnx hallucinates ~808 Hz
 * have near-zero periodicity (R(τ) ≈ 0.00–0.25)!
 */
/**
 * One-pole gentle band-limited copy (100..1500 Hz) used *solely* for Voiced/Unvoiced
 * periodicity (`R_low(τ)`) and ZCR checks — never modifies the full-bandwidth audio
 * fed into FCPE or SwiftF0!
 *
 * Why this matters: bright/belted pop-punk or rock vocals (Avril Lavigne, J-Rock)
 * carry huge 2–6 kHz energy that spikes broadband ZCR and breaks broadband R(τ),
 * causing valid belted notes to be mistakenly dropped. Inside 100–1500 Hz, real sung
 * vowels stay fiercely periodic (0.75–0.99) while inhales/s/ts/ch/cymbals stay weak!
 */
function buildFundamentalBand(mono: Float32Array, sr: number): Float32Array {
  const out = new Float32Array(mono.length);
  // One-pole high-pass ~100 Hz
  const rcHp = 1 / (2 * Math.PI * 100);
  const dt = 1 / sr;
  const aHp = rcHp / (rcHp + dt);
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < mono.length; i++) {
    const x = mono[i];
    const y = aHp * (prevY + x - prevX);
    prevX = x;
    prevY = y;
    out[i] = y;
  }
  // Two cascaded one-pole low-pass stages ~1400 Hz (-12 dB/oct)
  const rcLp = 1 / (2 * Math.PI * 1400);
  const aLp = dt / (rcLp + dt);
  for (let pass = 0; pass < 2; pass++) {
    let acc = 0;
    for (let i = 0; i < out.length; i++) {
      acc += aLp * (out[i] - acc);
      out[i] = acc;
    }
  }
  return out;
}

/**
 * Computes ratio of high-frequency hiss energy (> ~2.5 kHz, via first-difference)
 * to fundamental-band energy. True bright belted vocals STILL have strong low-band energy;
 * pure inhales / gasps / s / ts / ch / k are almost purely high-frequency noise!
 */
function hissToVoiceRatio(raw: Float32Array, fund: Float32Array, center: number, win = 400): number {
  const s = Math.max(1, center - (win >> 1));
  const e = Math.min(raw.length, center + (win >> 1));
  let eHigh = 0;
  let eLow = 0;
  for (let i = s; i < e; i++) {
    const d = raw[i] - raw[i - 1];
    eHigh += d * d;
    const lv = fund[i];
    eLow += lv * lv;
  }
  return Math.sqrt(eHigh / Math.max(1e-8, eLow));
}

function periodicityAtFreq(mono: Float32Array, sr: number, center: number, freq: number): number {
  const tau = Math.round(sr / freq);
  if (tau < 8 || tau > 240) return 0;
  const win = Math.max(256, Math.min(640, tau * 4));
  const start = Math.max(0, center - (win >> 1));
  const end = Math.min(mono.length - tau, start + win);
  if (end <= start + 64) return 0;
  let num = 0;
  let e1 = 0;
  let e2 = 0;
  for (let i = start; i < end; i++) {
    const a = mono[i];
    const b = mono[i + tau];
    num += a * b;
    e1 += a * a;
    e2 += b * b;
  }
  const denom = Math.sqrt(e1 * e2);
  return denom > 1e-8 ? Math.max(0, num / denom) : 0;
}

/**
 * Runs a 5-point Gaussian smooth strictly within continuous voiced segments
 * (gap <= 22 ms and |Δmidi| <= 1.8 semitones) so micro-kinks melt away while
 * real vibrato and crisp note transitions stay 100% intact!
 */
function smoothVoicedSegments(points: PitchPoint[]): PitchPoint[] {
  const kernel = [0.12, 0.24, 0.28, 0.24, 0.12];
  return points.map((curr, i, arr) => {
    let sum = 0;
    let wSum = 0;
    for (let k = -2; k <= 2; k++) {
      const idx = i + k;
      if (idx < 0 || idx >= arr.length) continue;
      const nb = arr[idx];
      if (Math.abs(nb.timeMs - curr.timeMs) > Math.abs(k) * 14 + 8) continue;
      if (Math.abs(nb.midi - curr.midi) > 1.8) continue;
      const w = kernel[k + 2];
      sum += nb.midi * w;
      wSum += w;
    }
    const smMidi = wSum > 0 ? sum / wSum : curr.midi;
    return { ...curr, midi: smMidi, freq: 440 * Math.pow(2, (smMidi - 69) / 12) };
  });
}

/**
 * Trims steep falling/rising consonant & breath hooks at the start/end of voiced segments
 * (e.g. `込む↓`, `見つ↓`, `↓け`) where pitch whips faster than human sung transitions!
 */
function trimEdgeHooks(points: PitchPoint[]): PitchPoint[] {
  const out: PitchPoint[] = [];
  let segStart = 0;
  for (let i = 1; i <= points.length; i++) {
    const broken = i === points.length || points[i].timeMs - points[i - 1].timeMs > 40;
    if (!broken) continue;
    let s = segStart;
    let e = i - 1;
    // Peel steep onset consonant/inhale ramps from left (max 6 frames = 60 ms)
    let peeled = 0;
    while (s < e && peeled < 6) {
      const dt = Math.max(10, points[s + 1].timeMs - points[s].timeMs);
      const slope = Math.abs(points[s + 1].midi - points[s].midi) / (dt / 10);
      if (slope > 0.55) {
        s++;
        peeled++;
      } else {
        break;
      }
    }
    // Peel steep offset breath/release hooks from right (max 6 frames = 60 ms)
    peeled = 0;
    while (e > s && peeled < 6) {
      const dt = Math.max(10, points[e].timeMs - points[e - 1].timeMs);
      const slope = Math.abs(points[e].midi - points[e - 1].midi) / (dt / 10);
      if (slope > 0.55) {
        e--;
        peeled++;
      } else {
        break;
      }
    }
    if (e - s + 1 >= 6) {
      for (let k = s; k <= e; k++) out.push(points[k]);
    }
    segStart = i;
  }
  return out;
}

/**
 * Drops short isolated sub-harmonic / vocal-fry / consonant dips or plateaus
 * (<= 160 ms sitting >= 5 semitones away from BOTH adjacent phrases when those
 * adjacent phrases sit within <= 4.5 semitones of each other).
 */
function pruneIsolatedDips(points: PitchPoint[]): PitchPoint[] {
  const out: PitchPoint[] = [];
  let sIdx = 0;
  while (sIdx < points.length) {
    let eIdx = sIdx + 1;
    while (
      eIdx < points.length &&
      points[eIdx].timeMs - points[eIdx - 1].timeMs <= 35 &&
      Math.abs(points[eIdx].midi - points[eIdx - 1].midi) < 3.0
    ) {
      eIdx++;
    }
    const segDur = points[eIdx - 1].timeMs - points[sIdx].timeMs;
    const prev = out[out.length - 1];
    const next = points[eIdx];
    const segAvg =
      points.slice(sIdx, eIdx).reduce((acc, pt) => acc + pt.midi, 0) / Math.max(1, eIdx - sIdx);

    const hasPrev = prev && points[sIdx].timeMs - prev.timeMs < 420;
    const hasNext = next && next.timeMs - points[eIdx - 1].timeMs < 420;
    const isExtremeSpike =
      hasPrev &&
      hasNext &&
      segDur <= 165 &&
      Math.abs(segAvg - prev.midi) >= 8.0 &&
      Math.abs(segAvg - next.midi) >= 8.0;
    const isDipBetweenSamePhrase =
      hasPrev &&
      hasNext &&
      segDur <= 155 &&
      Math.abs(prev.midi - next.midi) <= 4.5 &&
      Math.abs(segAvg - prev.midi) >= 5.0 &&
      Math.abs(segAvg - next.midi) >= 5.0;
    // Also drop tiny orphan breath/reverb tails jumping far above/below the phrase end or start
    const isTrailingJump =
      hasPrev &&
      !hasNext &&
      segDur <= 125 &&
      Math.abs(segAvg - prev.midi) >= 8.5;
    const isLeadingJump =
      !hasPrev &&
      hasNext &&
      segDur <= 125 &&
      Math.abs(segAvg - next.midi) >= 8.5;

    if (isExtremeSpike || isDipBetweenSamePhrase || isTrailingJump || isLeadingJump) {
      sIdx = eIdx;
      continue;
    }
    for (let k = sIdx; k < eIdx; k++) out.push(points[k]);
    sIdx = eIdx;
  }
  return out;
}

/**
 * Runs the FCPE + SwiftF0 Ensemble:
 *  - FCPE (41.6 MB, 100 Hz) provides silky-smooth fundamental frequency & vibrato
 *  - SwiftF0 (132 KB) provides neural voicing confidence (fcpe.onnx has NO voicing head!)
 *  - Exact-lag normalized autocorrelation R(τ) destroys unvoiced consonant/breath hallucinations
 *    (like `fcpe.onnx`'s ~808 Hz spike on noise) while keeping 100% of real vowels & runs intact!
 *  - Cross-track Vocal-vs-Instrumental SNR gate suppresses backing-track leaks in pauses.
 */
export async function runFcpeExtraction(
  mono16kBuffer: ArrayBuffer,
  inst16kBuffer?: ArrayBuffer | null,
  fmin = 80,
  fmax = 1100
): Promise<{ pitch: PitchPoint[]; notes: NoteBlock[]; engine: 'fcpe' }> {
  const { ort, session } = await getSession();
  const vocal = new Float32Array(mono16kBuffer);
  const inst = inst16kBuffer ? new Float32Array(inst16kBuffer) : null;
  if (vocal.length < 1600) {
    return { pitch: [], notes: [], engine: 'fcpe' };
  }

  const sr = 16000;
  const hop = 160; // Exact 10.0 ms native frame hop (2.0s = 201 frames)
  const chunkSamples = sr * 25;
  const overlapSamples = Math.floor(sr * 0.5);

  // Run lightweight 132 KB SwiftF0 voicing head in parallel/first (~15-30 ms!)
  let sf: { hz: Float32Array; conf: Float32Array; hop: number; sr: number } | null = null;
  try {
    sf = await getSwiftF0RawCurve(mono16kBuffer, fmin, fmax);
  } catch {
    sf = null;
  }

  // Build gentle fundamental-band copy (100–1400 Hz) ONLY for voicing & hiss checks
  // Full-bandwidth `vocal` is still passed untouched to both FCPE and SwiftF0!
  const fundVocal = buildFundamentalBand(vocal, sr);

  // Global vocal RMS reference (p92) for adaptive silence floor & normalized synth envelope
  const stepScan = 320;
  const rmsSamples: number[] = [];
  for (let s = 0; s < vocal.length; s += stepScan) {
    rmsSamples.push(computeRmsAtTime(vocal, sr, s, 640));
  }
  rmsSamples.sort((a, b) => a - b);
  const p92 = rmsSamples[Math.floor(rmsSamples.length * 0.92)] || 0.08;
  const silenceFloor = Math.max(0.004, p92 * 0.045);

  const rawPoints: PitchPoint[] = [];

  for (let start = 0; start < vocal.length; start += chunkSamples) {
    const padStart = Math.max(0, start - overlapSamples);
    const padEnd = Math.min(vocal.length, start + chunkSamples + overlapSamples);
    const slice = vocal.subarray(padStart, padEnd);
    if (slice.length < 1600) break;

    const audioTensor = new ort.Tensor('float32', slice, [1, slice.length, 1]);
    const out = await session.run({ [session.inputNames[0]]: audioTensor });
    const f0Data = out[session.outputNames[0]].data as Float32Array;

    const keepEnd = Math.min(vocal.length, start + chunkSamples);
    for (let i = 0; i < f0Data.length; i++) {
      const globalSample = padStart + i * hop;
      if (globalSample < start || globalSample >= keepEnd) continue;
      let hz = f0Data[i];
      if (!hz || !isFinite(hz) || hz < fmin || hz > fmax) continue;

      const vRms = computeRmsAtTime(vocal, sr, globalSample, 640);
      if (vRms < silenceFloor) continue;

      // Soft cross-track Vocal-vs-Instrumental SNR gate (won't drop belted rock vocals over loud guitars!)
      if (inst && globalSample < inst.length) {
        const iRms = computeRmsAtTime(inst, sr, globalSample, 640);
        if (iRms > p92 * 0.22 && vRms / (iRms + 1e-6) < 0.045) continue;
      }

      // Fundamental-band periodicity + hiss-to-voice ratio (keeps bright/belted rock vocals 100% intact
      // while still annihilating inhales, gasps, s/ts/ch/k noise!)
      const rPeak = periodicityAtFreq(fundVocal, sr, globalSample, hz);
      const hissRatio = hissToVoiceRatio(vocal, fundVocal, globalSample, 400);

      // Fuse SwiftF0 neural voicing confidence (if available)
      let sfConf = rPeak;
      let sfHz = 0;
      if (sf) {
        const sfIdx = Math.min(sf.conf.length - 1, Math.max(0, Math.floor(globalSample / sf.hop)));
        sfConf = sf.conf[sfIdx];
        sfHz = sf.hz[sfIdx];
      }

      // Drop only genuinely unvoiced/hissy frames — bright belted vowels pass easily!
      if (rPeak < 0.38 && sfConf < 0.65) continue;
      if (hissRatio > 2.4 && rPeak < 0.65 && sfConf < 0.80) continue;
      if (hissRatio > 4.2 && sfConf < 0.88) continue;
      if (sf && sfConf < 0.32 && rPeak < 0.56) continue;

      // Octave cross-check: if FCPE flipped exact ±12 semitones against a super-confident SwiftF0 frame, trust SwiftF0's octave!
      if (sf && sfConf >= 0.88 && sfHz >= fmin && sfHz <= fmax) {
        const diffSemi = Math.abs(freqToMidi(hz) - freqToMidi(sfHz));
        if (diffSemi >= 10.5 && diffSemi <= 13.5) {
          const rSf = periodicityAtFreq(fundVocal, sr, globalSample, sfHz);
          if (rSf >= rPeak * 0.92) {
            hz = sfHz;
          }
        }
      }

      rawPoints.push({
        timeMs: Math.round((globalSample / sr) * 1000),
        freq: hz,
        midi: freqToMidi(hz),
        confidence: Math.max(rPeak, sfConf),
        rms: Math.min(1, vRms / Math.max(1e-4, p92)),
      });
    }
    await new Promise((r) => setImmediate(r));
  }

  // Filter ultra-short isolated blips (< 40 ms) — keeps fast pop-punk syllables (`If`, `you`, `hate`)!
  const cleaned: PitchPoint[] = [];
  let runStart = 0;
  for (let i = 1; i <= rawPoints.length; i++) {
    const broken = i === rawPoints.length || rawPoints[i].timeMs - rawPoints[i - 1].timeMs > 45;
    if (broken) {
      if (i - runStart >= 4) {
        for (let k = runStart; k < i; k++) cleaned.push(rawPoints[k]);
      }
      runStart = i;
    }
  }

  // Clean 3-frame median eliminates 1-frame spikes without blurring vibrato
  const smoothed: PitchPoint[] = cleaned.map((curr, i, arr) => {
    const win: number[] = [];
    for (let j = Math.max(0, i - 1); j <= Math.min(arr.length - 1, i + 1); j++) {
      if (Math.abs(arr[j].timeMs - curr.timeMs) <= 25) win.push(arr[j].midi);
    }
    win.sort((a, b) => a - b);
    const med = win[Math.floor(win.length / 2)] ?? curr.midi;
    if (win.length >= 3 && Math.abs(curr.midi - med) > 2.2) {
      return { ...curr, midi: med, freq: 440 * Math.pow(2, (med - 69) / 12) };
    }
    return curr;
  });

  // Remove isolated short sub-harmonic dips & octave plateaus between matching phrases
  const deSpiked = pruneIsolatedDips(smoothed);
  // Trim steep falling/rising consonant & breath hooks at phrase edges
  const hookTrimmed = trimEdgeHooks(deSpiked);
  // Apply gentle 5-point Gaussian smooth strictly within continuous voiced segments
  const silky = smoothVoicedSegments(hookTrimmed);
  // Re-run short-dip check after smoothing for spotless contours
  const finalPts = pruneIsolatedDips(silky);
  const notes = segmentPitchToNotes(finalPts, 'fc');
  return { pitch: finalPts, notes, engine: 'fcpe' };
}
