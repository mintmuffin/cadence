import { LyricDoc, LyricLine, LyricWord, NoteBlock, PitchPoint } from '../types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function freqToMidi(freq: number): number {
  if (!freq || freq <= 0) return 0;
  return 69 + 12 * Math.log2(freq / 440);
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  if (!midi || midi <= 0) return '—';
  const rounded = Math.round(midi);
  const note = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${note}${octave}`;
}

/**
 * Signed cent error (sung - target). Positive = sharp, negative = flat.
 * If octaveFold is true, folds into [-600, +600] cents so singing an octave lower/higher matches cleanly.
 */
export function signedCentError(sungMidi: number, targetMidi: number, octaveFold: boolean): number {
  let diff = (sungMidi - targetMidi) * 100;
  if (octaveFold) {
    while (diff > 600) diff -= 1200;
    while (diff < -600) diff += 1200;
  }
  return diff;
}

export function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '0:00';
  const whole = Math.floor(sec);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Interpolates target MIDI pitch at a given timeMs from NoteBlocks (preferred for crisp melodies)
 * or Reference Pitch curve.
 */
export function getTargetMidiAtTime(
  timeMs: number,
  noteBlocks?: NoteBlock[],
  referencePitch?: PitchPoint[],
  transposeSemitones = 0
): number | null {
  if (noteBlocks && noteBlocks.length > 0) {
    for (let i = 0; i < noteBlocks.length; i++) {
      const n = noteBlocks[i];
      if (timeMs >= n.startMs && timeMs <= n.endMs) {
        if (n.type === 'freestyle') return null;
        return n.midi + transposeSemitones;
      }
      if (n.startMs > timeMs) break;
    }
  }
  if (referencePitch && referencePitch.length > 0) {
    // Binary search nearest point within 90ms
    let lo = 0;
    let hi = referencePitch.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (referencePitch[mid].timeMs < timeMs) lo = mid + 1;
      else hi = mid;
    }
    const candidates = [referencePitch[lo], referencePitch[lo - 1]].filter(Boolean);
    let best: PitchPoint | null = null;
    let bestDist = 95;
    for (const c of candidates) {
      const d = Math.abs(c.timeMs - timeMs);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best ? best.midi + transposeSemitones : null;
  }
  return null;
}

/**
 * Returns the exact continuous target MIDI pitch for the Synth Melody Guide.
 * Linearly interpolates dense F0 curves (SwiftF0 / YIN) for fluid, musical vocal phrasing,
 * snapping cleanly across wide note jumps or silent gaps. Falls back to NoteBlocks for UltraStar/MIDI/demo.
 */
export function getSynthTargetAtTime(
  timeMs: number,
  referencePitch?: PitchPoint[],
  noteBlocks?: NoteBlock[],
  transposeSemitones = 0,
  preferContinuous = true
): { midi: number; rms: number } | null {
  if (preferContinuous && referencePitch && referencePitch.length > 1) {
    let lo = 0;
    let hi = referencePitch.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (referencePitch[mid].timeMs < timeMs) lo = mid + 1;
      else hi = mid;
    }
    const right = referencePitch[lo];
    const left = referencePitch[lo - 1];
    if (left && right && timeMs >= left.timeMs && timeMs <= right.timeMs) {
      const gap = right.timeMs - left.timeMs;
      if (gap <= 45) {
        const jump = Math.abs(right.midi - left.midi);
        const lRms = left.rms ?? 0.85;
        const rRms = right.rms ?? 0.85;
        if (jump <= 2.4) {
          const t = gap > 0 ? (timeMs - left.timeMs) / gap : 0;
          return {
            midi: left.midi + (right.midi - left.midi) * t + transposeSemitones,
            rms: lRms + (rRms - lRms) * t,
          };
        }
        const pick = timeMs - left.timeMs < right.timeMs - timeMs ? left : right;
        return { midi: pick.midi + transposeSemitones, rms: pick.rms ?? 0.85 };
      }
    }
    const nearest = [left, right]
      .filter(Boolean)
      .sort((a, b) => Math.abs(a.timeMs - timeMs) - Math.abs(b.timeMs - timeMs))[0];
    if (nearest && Math.abs(nearest.timeMs - timeMs) <= 26) {
      return { midi: nearest.midi + transposeSemitones, rms: nearest.rms ?? 0.85 };
    }
    return null;
  }
  const m = getTargetMidiAtTime(timeMs, noteBlocks, referencePitch, transposeSemitones);
  return m !== null ? { midi: m, rms: 0.9 } : null;
}

export function findActiveLineIndex(lines: LyricLine[], timeMs: number): number {
  if (lines.length === 0) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (timeMs >= l.startMs - 80 && timeMs <= l.endMs + 250) {
      active = i;
    } else if (l.startMs <= timeMs) {
      active = i;
    }
  }
  return active;
}

// Client-side local lyric importer (LRC / ELRC / SRT / TTML / Plain)
function parseClock(raw: string): number {
  const s = raw.trim();
  if (/^\d+(\.\d+)?s?$/i.test(s)) return Math.round(parseFloat(s) * 1000);
  const parts = s.split(':');
  if (parts.length === 3) {
    return Math.round(((+parts[0] || 0) * 3600 + (+parts[1] || 0) * 60 + parseFloat(parts[2].replace(',', '.'))) * 1000);
  }
  if (parts.length === 2) {
    return Math.round(((+parts[0] || 0) * 60 + parseFloat(parts[1].replace(',', '.'))) * 1000);
  }
  return 0;
}

export function parseLocalLyricFile(content: string, filename: string): LyricDoc {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (ext === 'ttml' || content.includes('<tt ') || content.includes('<p begin=')) {
    const lines: LyricLine[] = [];
    let hasWords = false;
    const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(content)) !== null) {
      const begin = pm[1].match(/\bbegin="([^"]+)"/i);
      if (!begin) continue;
      const end = pm[1].match(/\bend="([^"]+)"/i);
      const words: LyricWord[] = [];
      const sRe = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
      let sm: RegExpExecArray | null;
      while ((sm = sRe.exec(pm[2])) !== null) {
        const sb = sm[1].match(/\bbegin="([^"]+)"/i);
        const se = sm[1].match(/\bend="([^"]+)"/i);
        const txt = sm[2].replace(/<[^>]+>/g, '');
        if (sb && txt) {
          words.push({ text: txt, startMs: parseClock(sb[1]), endMs: se ? parseClock(se[1]) : parseClock(sb[1]) + 200 });
          hasWords = true;
        }
      }
      const text = pm[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      lines.push({
        id: `local-${lines.length}`,
        startMs: parseClock(begin[1]),
        endMs: end ? parseClock(end[1]) : parseClock(begin[1]) + 3000,
        text,
        words: words.length > 0 ? words : undefined,
      });
    }
    return { provider: 'local', syncKind: hasWords ? 'word' : 'line', offsetMs: 0, lines, raw: content, fetchedAt: Date.now() };
  }

  if (ext === 'srt' || content.includes('-->')) {
    const lines: LyricLine[] = [];
    for (const block of content.replace(/\r/g, '').split(/\n\n+/)) {
      const rows = block.split('\n').filter(Boolean);
      const ti = rows.findIndex((r) => r.includes('-->'));
      if (ti < 0) continue;
      const [a, b] = rows[ti].split('-->');
      const text = rows.slice(ti + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (text) lines.push({ id: `srt-${lines.length}`, startMs: parseClock(a), endMs: parseClock(b), text });
    }
    return { provider: 'local', syncKind: 'line', offsetMs: 0, lines, raw: content, fetchedAt: Date.now() };
  }

  // LRC / ELRC / plain
  const lines: LyricLine[] = [];
  let hasWords = false;
  const tagRe = /\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]/g;
  const wordRe = /<(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)>([^<]*)/g;
  for (const row of content.split(/\r?\n/)) {
    const ts: number[] = [];
    let m: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(row)) !== null) ts.push(parseClock(m[1]));
    if (!ts.length) continue;
    const after = row.replace(tagRe, '').trim();
    if (!after) continue;
    const words: LyricWord[] = [];
    wordRe.lastIndex = 0;
    let wm: RegExpExecArray | null;
    while ((wm = wordRe.exec(after)) !== null) {
      if (wm[2]) {
        words.push({ text: wm[2], startMs: parseClock(wm[1]), endMs: 0 });
        hasWords = true;
      }
    }
    const text = after.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    for (const t of ts) {
      lines.push({
        id: `lrc-${lines.length}`,
        startMs: t,
        endMs: 0,
        text,
        words: words.length > 0 ? words.map((w, i, arr) => ({ ...w, endMs: arr[i + 1]?.startMs ?? t + 3000 })) : undefined,
      });
    }
  }
  if (lines.length > 0) {
    lines.sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].endMs) {
        lines[i].endMs = i + 1 < lines.length ? Math.max(lines[i].startMs + 500, lines[i + 1].startMs) : lines[i].startMs + 4000;
      }
    }
    return { provider: 'local', syncKind: hasWords ? 'word' : 'line', offsetMs: 0, lines, raw: content, fetchedAt: Date.now() };
  }

  const plainLines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((text, idx) => ({ id: `plain-${idx}`, startMs: idx * 3500, endMs: (idx + 1) * 3500, text }));
  return { provider: 'local', syncKind: 'plain', offsetMs: 0, lines: plainLines, raw: content, fetchedAt: Date.now() };
}

export function exportLrc(doc: LyricDoc): string {
  const fmt = (ms: number) => {
    const clamped = Math.max(0, ms);
    const min = Math.floor(clamped / 60000);
    const sec = Math.floor((clamped % 60000) / 1000);
    const cs = Math.floor((clamped % 1000) / 10);
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  };
  return doc.lines.map((l) => `[${fmt(l.startMs + (doc.offsetMs || 0))}]${l.text}`).join('\n');
}
