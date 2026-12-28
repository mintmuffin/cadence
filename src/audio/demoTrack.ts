import { LyricDoc, NoteBlock, PitchPoint, SongRecord } from '../types';
import { midiToFreq } from '../utils/music';

/**
 * Built-in playable vocal practice demo track ("First Horizon").
 * Generates a warm electric-piano instrumental + clean vocal guide AudioBuffer in memory
 * so the user can test pitch ribbon, mic sync, mixer, speed, and transpose immediately!
 */
export const DEMO_SONG_ID = 'demo-first-horizon';

const BPM = 96;
const BEAT_MS = 60000 / BPM; // 625ms

interface DemoPhrase {
  startBeat: number;
  notes: { durBeats: number; midi: number; text: string }[];
}

const PHRASES: DemoPhrase[] = [
  {
    startBeat: 4,
    notes: [
      { durBeats: 1, midi: 60, text: 'Breathing ' },
      { durBeats: 1, midi: 62, text: 'in ' },
      { durBeats: 1, midi: 64, text: 'the ' },
      { durBeats: 2, midi: 67, text: 'morning ' },
      { durBeats: 2, midi: 64, text: 'light' },
    ],
  },
  {
    startBeat: 12,
    notes: [
      { durBeats: 1, midi: 65, text: 'Find ' },
      { durBeats: 1, midi: 64, text: 'your ' },
      { durBeats: 1, midi: 62, text: 'voice ' },
      { durBeats: 1, midi: 60, text: 'and ' },
      { durBeats: 3, midi: 62, text: 'hold it steady' },
    ],
  },
  {
    startBeat: 20,
    notes: [
      { durBeats: 1, midi: 64, text: 'Step ' },
      { durBeats: 1, midi: 67, text: 'by ' },
      { durBeats: 1, midi: 69, text: 'step ' },
      { durBeats: 2, midi: 72, text: 'we climb ' },
      { durBeats: 2, midi: 71, text: 'so high' },
    ],
  },
  {
    startBeat: 28,
    notes: [
      { durBeats: 1, midi: 69, text: 'Every ' },
      { durBeats: 1, midi: 67, text: 'note ' },
      { durBeats: 1.5, midi: 64, text: 'feels warm ' },
      { durBeats: 1, midi: 62, text: 'and ' },
      { durBeats: 3, midi: 60, text: 'ready' },
    ],
  },
];

export function getDemoSongRecord(): SongRecord {
  const notes: NoteBlock[] = [];
  const pitch: PitchPoint[] = [];
  const lines: LyricDoc['lines'] = [];

  for (let pIdx = 0; pIdx < PHRASES.length; pIdx++) {
    const phrase = PHRASES[pIdx];
    let beat = phrase.startBeat;
    const words = [];
    for (const n of phrase.notes) {
      const startMs = Math.round(beat * BEAT_MS);
      const endMs = Math.round((beat + n.durBeats) * BEAT_MS) - 35;
      notes.push({
        id: `demo-n-${notes.length}`,
        startMs,
        endMs,
        midi: n.midi,
        text: n.text.trim(),
        type: n.midi >= 71 ? 'golden' : 'normal',
      });
      for (let t = startMs; t <= endMs; t += 28) {
        pitch.push({ timeMs: t, midi: n.midi, freq: midiToFreq(n.midi), confidence: 1 });
      }
      words.push({ text: n.text, startMs, endMs });
      beat += n.durBeats;
    }
    const lineStart = words[0].startMs;
    const lineEnd = words[words.length - 1].endMs;
    lines.push({
      id: `demo-l-${pIdx}`,
      startMs: lineStart,
      endMs: lineEnd,
      text: words.map((w) => w.text).join('').trim(),
      words,
    });
  }

  const totalSec = Math.ceil((40 * BEAT_MS) / 1000);
  return {
    id: DEMO_SONG_ID,
    title: 'First Horizon (Demo Warmup)',
    artist: 'Cadence Studio',
    album: 'Practice Pack',
    durationSec: totalSec,
    seedColor: '#b4a5ff',
    isDemo: true,
    createdAt: 1,
    updatedAt: 1,
    guideSource: 'demo-synth',
    lyrics: {
      provider: 'manual',
      syncKind: 'word',
      offsetMs: 0,
      title: 'First Horizon',
      artist: 'Cadence Studio',
      lines,
    },
    noteBlocks: notes,
    referencePitch: pitch,
    noteSource: 'demo',
    practiceCount: 0,
  };
}

export async function renderDemoBuffers(): Promise<{ inst: AudioBuffer; guide: AudioBuffer }> {
  const sampleRate = 44100;
  const durationSec = (40 * BEAT_MS) / 1000;
  const instCtx = new OfflineAudioContext(2, Math.ceil(sampleRate * durationSec), sampleRate);
  const guideCtx = new OfflineAudioContext(2, Math.ceil(sampleRate * durationSec), sampleRate);

  // Warm chord progression: Cmaj7 - Dm7 - Am7 - Fmaj7/G7 - Cmaj7
  const chords: { beat: number; dur: number; midis: number[] }[] = [
    { beat: 0, dur: 4, midis: [48, 55, 59, 64] },
    { beat: 4, dur: 4, midis: [48, 55, 59, 64] },
    { beat: 8, dur: 4, midis: [45, 52, 55, 60] },
    { beat: 12, dur: 4, midis: [50, 57, 60, 65] },
    { beat: 16, dur: 4, midis: [43, 50, 55, 59] },
    { beat: 20, dur: 4, midis: [45, 52, 55, 60] },
    { beat: 24, dur: 4, midis: [41, 48, 52, 57] },
    { beat: 28, dur: 4, midis: [43, 50, 53, 59] },
    { beat: 32, dur: 8, midis: [48, 55, 59, 64] },
  ];

  for (const ch of chords) {
    const start = (ch.beat * BEAT_MS) / 1000;
    const dur = (ch.dur * BEAT_MS) / 1000;
    for (const m of ch.midis) {
      const osc = instCtx.createOscillator();
      const gain = instCtx.createGain();
      const filt = instCtx.createBiquadFilter();
      osc.type = 'triangle';
      osc.frequency.value = midiToFreq(m);
      filt.type = 'lowpass';
      filt.frequency.value = 950;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.065, start + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(filt);
      filt.connect(gain);
      gain.connect(instCtx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.05);
    }
  }

  // Soft shaker/pulse click on beats
  for (let b = 0; b < 38; b++) {
    const t = (b * BEAT_MS) / 1000;
    const osc = instCtx.createOscillator();
    const g = instCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(b % 4 === 0 ? 130 : 88, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    g.gain.setValueAtTime(b % 4 === 0 ? 0.14 : 0.055, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    osc.connect(g);
    g.connect(instCtx.destination);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  // Render guide vocal-like smooth formant synth
  for (const phrase of PHRASES) {
    let beat = phrase.startBeat;
    for (const n of phrase.notes) {
      const start = (beat * BEAT_MS) / 1000;
      const dur = (n.durBeats * BEAT_MS) / 1000 - 0.04;
      const osc = guideCtx.createOscillator();
      const osc2 = guideCtx.createOscillator();
      const filt = guideCtx.createBiquadFilter();
      const gain = guideCtx.createGain();
      osc.type = 'sawtooth';
      osc2.type = 'sine';
      const freq = midiToFreq(n.midi);
      osc.frequency.value = freq;
      osc2.frequency.value = freq;
      filt.type = 'lowpass';
      filt.frequency.value = 1100;
      filt.Q.value = 2.0;

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.05);
      gain.gain.setValueAtTime(0.13, start + Math.max(0.06, dur - 0.08));
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(filt);
      osc2.connect(filt);
      filt.connect(gain);
      gain.connect(guideCtx.destination);
      osc.start(start);
      osc2.start(start);
      osc.stop(start + dur + 0.03);
      osc2.stop(start + dur + 0.03);
      beat += n.durBeats;
    }
  }

  const [inst, guide] = await Promise.all([instCtx.startRendering(), guideCtx.startRendering()]);
  return { inst, guide };
}
