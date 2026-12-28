import { NoteBlock, PitchPoint } from '../types';
import { freqToMidi } from '../utils/music';

/**
 * Fast pure-TS YIN pitch detector for single-frame buffers.
 */
export function detectPitchYin(
  frame: Float32Array,
  sampleRate: number,
  minFreq = 70,
  maxFreq = 1050,
  threshold = 0.14
): { freq: number; confidence: number } | null {
  // RMS check
  let energy = 0;
  for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
  const rms = Math.sqrt(energy / frame.length);
  if (rms < 0.008) return null;

  const half = Math.floor(frame.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxTau = Math.min(half - 1, Math.floor(sampleRate / minFreq));
  if (maxTau <= minTau) return null;

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const d = frame[i] - frame[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // Absolute threshold search for first minimum below threshold
  let tauEstimate = -1;
  for (let tau = minTau; tau < maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) tau++;
      tauEstimate = tau;
      break;
    }
  }
  if (tauEstimate === -1) {
    // Fallback to global minimum if reasonably confident
    let minVal = 1;
    let minIdx = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        minIdx = tau;
      }
    }
    if (minVal > 0.28 || minIdx === -1) return null;
    tauEstimate = minIdx;
  }

  // Parabolic interpolation around tauEstimate
  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < maxTau) {
    const s0 = cmndf[tauEstimate - 1];
    const s1 = cmndf[tauEstimate];
    const s2 = cmndf[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-8) {
      betterTau = tauEstimate + (s2 - s0) / denom;
    }
  }

  const freq = sampleRate / betterTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
  if (freq < minFreq || freq > maxFreq || confidence < 0.65) return null;
  return { freq, confidence };
}

/**
 * Downsamples an AudioBuffer to mono ~16kHz and extracts a clean F0 curve + quantized note blocks
 * in ~1–2 seconds with zero AI dependencies.
 */
export interface ExtractMelodyOptions {
  engine?: 'fcpe' | 'swiftf0';
  instBuffer?: AudioBuffer | null;
  instOffsetMs?: number;
}

async function resampleMono16k(
  audioBuffer: AudioBuffer,
  offsetMs = 0,
  targetDurationSec?: number
): Promise<Float32Array<ArrayBuffer>> {
  const sr = 16000;
  const dur = targetDurationSec ?? audioBuffer.duration;
  const outLen = Math.max(1, Math.round(dur * sr));
  const offline = new OfflineAudioContext(1, outLen, sr);
  const src = offline.createBufferSource();
  src.buffer = audioBuffer;
  const hp = offline.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 65;
  src.connect(hp);
  hp.connect(offline.destination);
  if (offsetMs >= 0) {
    src.start(offsetMs / 1000, 0);
  } else {
    src.start(0, Math.min(audioBuffer.duration - 0.01, -offsetMs / 1000));
  }
  const rendered = await offline.startRendering();
  const srcData = rendered.getChannelData(0);
  const copy = new Float32Array(srcData.length);
  copy.set(srcData);
  return copy;
}

/**
 * High-accuracy melody extraction:
 *  1) Primary: FCPE (41.6 MB local ONNX, 100 Hz, built for singing voice in dense mixes)
 *  2) Fast / fallback: SwiftF0 (132 KB local ONNX, hysteresis voicing)
 *  3) Offline fallback: Cascaded-bandpass YIN DSP
 *  When `instBuffer` is passed, both neural engines perform cross-track V/I SNR gating!
 */
export async function extractMelodyFromAcapella(
  audioBuffer: AudioBuffer,
  onProgress?: (pct: number) => void,
  options: ExtractMelodyOptions = {}
): Promise<{ pitch: PitchPoint[]; notes: NoteBlock[]; engine: 'fcpe' | 'swiftf0' | 'yin-extract' }> {
  const preferred = options.engine ?? 'fcpe';
  const targetRate = 16000;
  const offlineLen = Math.max(1, Math.round(audioBuffer.duration * targetRate));

  if (typeof window !== 'undefined' && window.cadence?.pitch) {
    try {
      onProgress?.(18);
      const vocal16k = await resampleMono16k(audioBuffer, 0, audioBuffer.duration);
      let inst16kBuf: ArrayBuffer | null = null;
      if (options.instBuffer) {
        const inst16k = await resampleMono16k(
          options.instBuffer,
          options.instOffsetMs ?? 0,
          audioBuffer.duration
        );
        inst16kBuf = inst16k.buffer;
      }

      if (preferred === 'fcpe' && window.cadence.pitch.extractFcpe) {
        onProgress?.(48);
        const res = await window.cadence.pitch.extractFcpe(vocal16k.buffer, inst16kBuf, 80, 1100);
        if (res && res.pitch.length > 0) {
          onProgress?.(100);
          return { pitch: res.pitch, notes: res.notes, engine: 'fcpe' };
        }
      }

      if (window.cadence.pitch.extractSwiftF0) {
        onProgress?.(55);
        const res = await window.cadence.pitch.extractSwiftF0(vocal16k.buffer, 85, 1100, inst16kBuf);
        if (res && res.pitch.length > 0) {
          onProgress?.(100);
          return { pitch: res.pitch, notes: res.notes, engine: 'swiftf0' };
        }
      }
    } catch (err) {
      console.warn('Neural pitch model unavailable, falling back:', err);
    }
  }

  // Fallback path: Cascaded-bandpass YIN DSP
  const offline = new OfflineAudioContext(1, offlineLen, targetRate);
  const src = offline.createBufferSource();
  src.buffer = audioBuffer;

  const hp1 = offline.createBiquadFilter();
  hp1.type = 'highpass';
  hp1.frequency.value = 145;
  hp1.Q.value = 0.7;
  const hp2 = offline.createBiquadFilter();
  hp2.type = 'highpass';
  hp2.frequency.value = 145;
  hp2.Q.value = 0.7;
  const lp = offline.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1250;
  lp.Q.value = 0.7;

  src.connect(hp1);
  hp1.connect(hp2);
  hp2.connect(lp);
  lp.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  const mono = rendered.getChannelData(0);

  const frameSize = 1024;
  const hopSize = 256;
  const rawPoints: PitchPoint[] = [];
  const totalFrames = Math.max(1, Math.floor((mono.length - frameSize) / hopSize));

  for (let f = 0; f < totalFrames; f++) {
    const start = f * hopSize;
    const frame = mono.subarray(start, start + frameSize);
    const hit = detectPitchYin(frame, targetRate, 115, 1020, 0.12);
    if (hit && hit.confidence >= 0.72) {
      rawPoints.push({
        timeMs: Math.round(((start + frameSize * 0.5) / targetRate) * 1000),
        freq: hit.freq,
        midi: freqToMidi(hit.freq),
        confidence: hit.confidence,
      });
    }
    if (f % 600 === 0) {
      onProgress?.(Math.round((f / totalFrames) * 85));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const midisSorted = rawPoints.map((p) => p.midi).sort((a, b) => a - b);
  const globalMed = midisSorted.length > 0 ? midisSorted[Math.floor(midisSorted.length * 0.55)] : 64;

  const cleaned: PitchPoint[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const p = rawPoints[i];
    let midi = p.midi;
    if (midi < globalMed - 13) {
      if (midi + 12 >= globalMed - 7 && midi + 12 <= globalMed + 7 && p.confidence >= 0.8) midi += 12;
      else continue;
    } else if (midi > globalMed + 15) {
      if (midi - 12 >= globalMed - 7 && midi - 12 <= globalMed + 9 && p.confidence >= 0.8) midi -= 12;
      else continue;
    }
    cleaned.push({ ...p, midi });
  }

  const smoothed: PitchPoint[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const curr = cleaned[i];
    const win: number[] = [];
    for (let j = Math.max(0, i - 3); j <= Math.min(cleaned.length - 1, i + 3); j++) {
      if (Math.abs(cleaned[j].timeMs - curr.timeMs) <= 96) {
        win.push(cleaned[j].midi);
      }
    }
    win.sort((a, b) => a - b);
    const med = win[Math.floor(win.length / 2)] ?? curr.midi;
    if (win.length >= 2 && Math.abs(curr.midi - med) > 7) continue;
    smoothed.push({ ...curr, midi: med });
  }

  const notes = segmentPitchToNoteBlocks(smoothed);
  onProgress?.(100);
  return { pitch: smoothed, notes, engine: 'yin-extract' };
}

/**
 * Converts a continuous pitch curve into crisp horizontal singable NoteBlocks.
 * Tuned to capture rapid syllables (down to 70 ms) without dropping words.
 */
export function segmentPitchToNoteBlocks(points: PitchPoint[]): NoteBlock[] {
  if (points.length === 0) return [];
  const blocks: NoteBlock[] = [];
  let runStart = points[0].timeMs;
  let runLast = points[0].timeMs;
  let runMidis: number[] = [points[0].midi];

  const flush = () => {
    const dur = runLast - runStart;
    if (dur >= 70 && runMidis.length >= 2) {
      const sorted = [...runMidis].sort((a, b) => a - b);
      const medianMidi = Math.round(sorted[Math.floor(sorted.length / 2)]);
      blocks.push({
        id: `n-${blocks.length}`,
        startMs: runStart,
        endMs: runLast + 22,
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
    if (gap <= 64 && Math.abs(p.midi - avg) <= 0.72) {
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
