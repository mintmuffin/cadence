import { LyricDoc, LyricLine, LyricWord, NoteBlock, PitchPoint } from '../types';
import { midiToFreq } from '../utils/music';

export interface ImportedKaraokeData {
  title?: string;
  artist?: string;
  notes: NoteBlock[];
  pitch: PitchPoint[];
  lyrics: LyricDoc;
  source: 'ultrastar' | 'midi';
}

/**
 * Parses an UltraStar Deluxe `.txt` karaoke file (tiny plain text containing exact BPM, gap,
 * pitch notes, durations, golden notes, freestyle notes, line breaks, and syllable lyrics).
 */
export function parseUltraStarTxt(raw: string): ImportedKaraokeData {
  const rows = raw.replace(/\r/g, '').split('\n');
  let title = '';
  let artist = '';
  let bpm = 120;
  let gapMs = 0;
  let relative = false;

  const rawNotes: { type: 'normal' | 'golden' | 'freestyle'; beat: number; dur: number; pitch: number; text: string }[] = [];
  const lineGroups: { words: { startMs: number; endMs: number; text: string; midi: number; type: 'normal' | 'golden' | 'freestyle' }[] }[] = [
    { words: [] },
  ];

  let beatOffset = 0;
  const beatToMs = (beat: number) => gapMs + (beat * 60000) / (bpm * 4);

  for (const line of rows) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('#')) {
      const colon = t.indexOf(':');
      if (colon > 0) {
        const key = t.slice(1, colon).trim().toUpperCase();
        const val = t.slice(colon + 1).trim();
        if (key === 'TITLE') title = val;
        else if (key === 'ARTIST') artist = val;
        else if (key === 'BPM') bpm = Math.max(20, parseFloat(val.replace(',', '.')) || 120);
        else if (key === 'GAP') gapMs = parseFloat(val.replace(',', '.')) || 0;
        else if (key === 'RELATIVE') relative = val.toUpperCase() === 'YES';
      }
      continue;
    }

    if (t.startsWith('E')) break;

    if (t.startsWith('-')) {
      const parts = t.split(/\s+/);
      if (relative && parts[1]) {
        beatOffset += parseInt(parts[2] || parts[1], 10) || 0;
      }
      if (lineGroups[lineGroups.length - 1].words.length > 0) {
        lineGroups.push({ words: [] });
      }
      continue;
    }

    const match = line.match(/^([:*FRG])\s+(-?\d+)\s+(\d+)\s+(-?\d+)\s(.*)$/);
    if (!match) continue;
    const tag = match[1];
    const startBeat = parseInt(match[2], 10) + beatOffset;
    const durBeat = Math.max(1, parseInt(match[3], 10));
    const usPitch = parseInt(match[4], 10);
    const text = match[5];
    const type: 'normal' | 'golden' | 'freestyle' =
      tag === '*' || tag === 'G' ? 'golden' : tag === 'F' || tag === 'R' ? 'freestyle' : 'normal';

    rawNotes.push({ type, beat: startBeat, dur: durBeat, pitch: usPitch, text });
    const startMs = Math.round(beatToMs(startBeat));
    const endMs = Math.round(beatToMs(startBeat + durBeat));
    lineGroups[lineGroups.length - 1].words.push({ startMs, endMs, text, midi: usPitch, type });
  }

  // Normalize UltraStar pitch numbers (often 0..24 relative to C4=60, or already MIDI 48..84)
  const pitches = rawNotes.map((n) => n.pitch);
  const avgPitch = pitches.length ? pitches.reduce((a, b) => a + b, 0) / pitches.length : 0;
  let shift = 0;
  if (avgPitch < 32) {
    // Classic UltraStar: 0 = C4 (MIDI 60), or shift so mean sits comfortably around MIDI 60
    shift = 60 - Math.round(avgPitch / 12) * 12;
    if (avgPitch + shift < 48) shift += 12;
    if (avgPitch + shift > 74) shift -= 12;
  }

  const notes: NoteBlock[] = [];
  const pitchCurve: PitchPoint[] = [];
  const lyricLines: LyricLine[] = [];

  for (const grp of lineGroups) {
    if (grp.words.length === 0) continue;
    const words: LyricWord[] = [];
    let fullText = '';
    for (const w of grp.words) {
      const midi = w.midi + shift;
      notes.push({
        id: `us-${notes.length}`,
        startMs: w.startMs,
        endMs: Math.max(w.startMs + 60, w.endMs),
        midi,
        text: w.text.trim(),
        type: w.type,
      });
      if (w.type !== 'freestyle') {
        for (let ms = w.startMs; ms <= w.endMs; ms += 30) {
          pitchCurve.push({ timeMs: ms, midi, freq: midiToFreq(midi), confidence: 1 });
        }
      }
      words.push({ text: w.text, startMs: w.startMs, endMs: w.endMs });
      fullText += w.text;
    }
    const cleanText = fullText.replace(/\s+/g, ' ').trim();
    if (cleanText) {
      lyricLines.push({
        id: `us-l-${lyricLines.length}`,
        startMs: grp.words[0].startMs,
        endMs: grp.words[grp.words.length - 1].endMs,
        text: cleanText,
        words,
      });
    }
  }

  return {
    title: title || undefined,
    artist: artist || undefined,
    notes,
    pitch: pitchCurve,
    lyrics: {
      provider: 'ultrastar',
      syncKind: 'word',
      offsetMs: 0,
      title: title || undefined,
      artist: artist || undefined,
      lines: lyricLines,
      fetchedAt: Date.now(),
    },
    source: 'ultrastar',
  };
}

/**
 * Pure TypeScript Standard MIDI File (.mid / .kar) parser.
 * Extracts tempo map, melody note blocks, and embedded Karaoke lyric meta events!
 */
export function parseKaraokeMidi(buffer: ArrayBuffer): ImportedKaraokeData {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let pos = 0;

  const readStr = (len: number) => {
    let s = '';
    for (let i = 0; i < len && pos + i < bytes.length; i++) s += String.fromCharCode(bytes[pos + i]);
    pos += len;
    return s;
  };
  const readVarLen = () => {
    let val = 0;
    while (pos < bytes.length) {
      const b = bytes[pos++];
      val = (val << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return val;
  };

  if (readStr(4) !== 'MThd') throw new Error('Not a valid MIDI / KAR file');
  const headerLen = view.getUint32(pos);
  pos += 4;
  const _format = view.getUint16(pos);
  const numTracks = view.getUint16(pos + 2);
  const division = view.getUint16(pos + 4);
  pos += headerLen;

  interface TempoEvent { tick: number; usPerBeat: number }
  interface RawNote { startTick: number; endTick: number; midi: number; trackIdx: number }
  interface RawLyric { tick: number; text: string }

  const tempos: TempoEvent[] = [{ tick: 0, usPerBeat: 500000 }];
  const trackNotes: RawNote[][] = [];
  const trackNames: string[] = [];
  const lyricsRaw: RawLyric[] = [];

  for (let t = 0; t < numTracks && pos + 8 <= bytes.length; t++) {
    const chunkId = readStr(4);
    const chunkLen = view.getUint32(pos);
    pos += 4;
    const end = Math.min(bytes.length, pos + chunkLen);
    if (chunkId !== 'MTrk') {
      pos = end;
      continue;
    }

    let tick = 0;
    let runningStatus = 0;
    const active = new Map<number, number>();
    const notes: RawNote[] = [];
    let name = '';

    while (pos < end) {
      tick += readVarLen();
      if (pos >= end) break;
      let status = bytes[pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = bytes[pos++];
        const len = readVarLen();
        const dataSlice = bytes.subarray(pos, pos + len);
        pos += len;
        if (metaType === 0x51 && len === 3) {
          const us = (dataSlice[0] << 16) | (dataSlice[1] << 8) | dataSlice[2];
          tempos.push({ tick, usPerBeat: us });
        } else if (metaType === 0x03) {
          name = new TextDecoder('utf-8', { fatal: false }).decode(dataSlice).trim();
        } else if (metaType === 0x05 || metaType === 0x01) {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(dataSlice);
          // Skip KAR header tags like @KMIDI, @V, @T
          if (!text.startsWith('@') && text.length > 0) {
            lyricsRaw.push({ tick, text });
          }
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen();
        pos += len;
      } else {
        const cmd = status & 0xf0;
        const chan = status & 0x0f;
        const d1 = bytes[pos++];
        const d2 = cmd === 0xc0 || cmd === 0xd0 ? 0 : bytes[pos++];
        if (chan === 9) continue; // ignore drum track
        if (cmd === 0x90 && d2 > 0) {
          active.set(d1, tick);
        } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
          const st = active.get(d1);
          if (st !== undefined && tick > st) {
            notes.push({ startTick: st, endTick: tick, midi: d1, trackIdx: t });
            active.delete(d1);
          }
        }
      }
    }

    trackNotes.push(notes);
    trackNames.push(name);
    pos = end;
  }

  tempos.sort((a, b) => a.tick - b.tick);
  const tickToMs = (targetTick: number) => {
    let ms = 0;
    for (let i = 0; i < tempos.length; i++) {
      const curr = tempos[i];
      const nextTick = tempos[i + 1]?.tick ?? Infinity;
      const segEnd = Math.min(targetTick, nextTick);
      if (segEnd > curr.tick) {
        ms += ((segEnd - curr.tick) * curr.usPerBeat) / (division * 1000);
      }
      if (targetTick <= nextTick) break;
    }
    return Math.round(ms);
  };

  // Pick melody track: prefer named "vocal/melody/voice/lead", else single-note-like track in C3..C6
  let bestTrackIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < trackNotes.length; i++) {
    const ns = trackNotes[i];
    if (ns.length < 10) continue;
    const avgMidi = ns.reduce((s, n) => s + n.midi, 0) / ns.length;
    const nm = (trackNames[i] || '').toLowerCase();
    let score = Math.min(ns.length, 400);
    if (/(vocal|melody|voice|lead|sing|lyric)/.test(nm)) score += 600;
    if (avgMidi >= 52 && avgMidi <= 78) score += 200;
    if (score > bestScore) {
      bestScore = score;
      bestTrackIdx = i;
    }
  }

  const chosen = (trackNotes[bestTrackIdx] || []).sort((a, b) => a.startTick - b.startTick);
  const notes: NoteBlock[] = chosen.map((n, idx) => ({
    id: `mid-${idx}`,
    startMs: tickToMs(n.startTick),
    endMs: Math.max(tickToMs(n.startTick) + 60, tickToMs(n.endTick)),
    midi: n.midi,
    type: 'normal',
  }));

  const pitch: PitchPoint[] = [];
  for (const n of notes) {
    for (let ms = n.startMs; ms <= n.endMs; ms += 32) {
      pitch.push({ timeMs: ms, midi: n.midi, freq: midiToFreq(n.midi), confidence: 1 });
    }
  }

  // Group KAR lyric events into lines (`/` or `\` or `\r`/`\n` mark new lines in KAR)
  const lines: LyricLine[] = [];
  let currWords: LyricWord[] = [];
  const flushLine = () => {
    if (currWords.length === 0) return;
    const text = currWords.map((w) => w.text).join('').replace(/\s+/g, ' ').trim();
    if (text) {
      lines.push({
        id: `kar-${lines.length}`,
        startMs: currWords[0].startMs,
        endMs: currWords[currWords.length - 1].endMs,
        text,
        words: currWords.map((w, i, arr) => ({ ...w, endMs: arr[i + 1]?.startMs ?? w.startMs + 300 })),
      });
    }
    currWords = [];
  };

  for (const ev of lyricsRaw) {
    const ms = tickToMs(ev.tick);
    if (ev.text.startsWith('/') || ev.text.startsWith('\\') || ev.text.includes('\n') || ev.text.includes('\r')) {
      flushLine();
      const cleaned = ev.text.replace(/^[/\\]+|[\r\n]/g, '');
      if (cleaned) currWords.push({ text: cleaned, startMs: ms, endMs: ms + 250 });
    } else {
      currWords.push({ text: ev.text, startMs: ms, endMs: ms + 250 });
    }
  }
  flushLine();

  return {
    notes,
    pitch,
    lyrics: {
      provider: 'midi',
      syncKind: lines.length > 0 ? 'word' : 'plain',
      offsetMs: 0,
      lines,
      fetchedAt: Date.now(),
    },
    source: 'midi',
  };
}
