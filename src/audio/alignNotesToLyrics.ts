import { LyricDoc, NoteBlock, PitchPoint } from '../types';

export interface AlignLyricsResult {
  pitch: PitchPoint[];
  notes: NoteBlock[];
  removedPitchCount: number;
  removedNoteCount: number;
  labeledCount: number;
}

/**
 * Aligns extracted neural pitch points & note blocks to synced lyrics:
 *  - Masks out instrumental intros, solos, bridges, and silence gaps outside lyric lines
 *  - For word-synced lyrics (Apple Music / LyricsPlus / lrc.red / Zarz / NetEase YRC):
 *    * Labels note bars with the exact syllable/word (or romaji word when preferred!)
 *    * Creates clean missing pickup note bars when a short sung syllable has pitch frames
 *    * Drops stray orphan micro-blips outside word boundaries
 *  - Pure TypeScript, instant (< 5 ms), keeps vibrato & real pitch curve intact!
 */
export function alignNotesToLyrics(
  pitch: PitchPoint[],
  notes: NoteBlock[],
  lyrics: LyricDoc,
  options: { preferRomajiLabels?: boolean; includeBackgroundLines?: boolean } = {}
): AlignLyricsResult {
  const { preferRomajiLabels = false, includeBackgroundLines = true } = options;
  const offsetMs = lyrics.offsetMs || 0;
  const lines = lyrics.lines.filter((l) => includeBackgroundLines || !l.isBackground);

  if (lines.length === 0) {
    return { pitch, notes, removedPitchCount: 0, removedNoteCount: 0, labeledCount: 0 };
  }

  // Tight lyric line windows (avoids catching loud inhales right before a line starts!)
  const lineWindows = lines.map((l) => ({
    line: l,
    start: l.startMs + offsetMs - 30,
    end: l.endMs + offsetMs + 95,
  }));

  const insideAnyLine = (tStart: number, tEnd = tStart) =>
    lineWindows.some((w) => tEnd >= w.start && tStart <= w.end);

  // 1) Filter continuous pitch curve to sung lyric regions only (removes intro/solo/outro noise!)
  const cleanPitch = pitch.filter((pt) => insideAnyLine(pt.timeMs));
  const removedPitchCount = pitch.length - cleanPitch.length;

  // 2) Word-by-word alignment when word timestamps are available
  const hasWordSync =
    lyrics.syncKind === 'word' && lines.some((l) => l.words && l.words.length > 0);

  if (!hasWordSync) {
    const cleanNotes = notes
      .filter((n) => insideAnyLine(n.startMs, n.endMs))
      .map((n, idx) => ({ ...n, id: `al-${idx}` }));
    return {
      pitch: cleanPitch,
      notes: cleanNotes,
      removedPitchCount,
      removedNoteCount: Math.max(0, notes.length - cleanNotes.length),
      labeledCount: 0,
    };
  }

  // Flatten timed words in chronological order (match romaji by time overlap so counts never mismatch!)
  interface WordSpan {
    start: number;
    end: number;
    label: string;
  }
  const wordSpans: WordSpan[] = [];
  for (const l of lines) {
    const srcWords = l.words || [];
    const romWords = preferRomajiLabels ? l.romanizedWords || [] : [];
    for (const w of srcWords) {
      let label = w.text.trim();
      if (preferRomajiLabels && romWords.length > 0) {
        const hitRom = romWords.find(
          (rw) => Math.abs(rw.startMs - w.startMs) <= 80 && Math.abs(rw.endMs - w.endMs) <= 120
        );
        if (hitRom && hitRom.text.trim()) {
          label = hitRom.text.trim();
        }
      }
      if (!label) continue;
      wordSpans.push({
        start: w.startMs + offsetMs - 20,
        end: w.endMs + offsetMs + 45,
        label,
      });
    }
  }
  wordSpans.sort((a, b) => a.start - b.start);

  // Match every existing note block to its best overlapping word (keep notes within word spans!)
  const outNotes: NoteBlock[] = [];
  const usedWords = new Set<number>();
  let labeledCount = 0;

  for (const n of notes) {
    if (!insideAnyLine(n.startMs, n.endMs)) continue;
    let bestWi = -1;
    let bestOverlap = 0;
    for (let wi = 0; wi < wordSpans.length; wi++) {
      const ws = wordSpans[wi];
      if (ws.start > n.endMs + 40) break;
      const ov = Math.min(n.endMs, ws.end) - Math.max(n.startMs, ws.start);
      if (ov > bestOverlap) {
        bestOverlap = ov;
        bestWi = wi;
      }
    }

    if (bestWi >= 0 && bestOverlap >= 15) {
      const ws = wordSpans[bestWi];
      const isFirstForWord = !usedWords.has(bestWi);
      usedWords.add(bestWi);
      // Trim tiny stray edges spilling far outside the word, keeping natural flow
      const startMs = Math.max(ws.start - 12, n.startMs);
      const endMs = Math.min(ws.end + 25, n.endMs);
      if (endMs - startMs >= 45) {
        outNotes.push({
          ...n,
          id: `al-${outNotes.length}`,
          startMs,
          endMs,
          text: isFirstForWord ? ws.label : undefined,
        });
        if (isFirstForWord) labeledCount++;
      }
    }
    // Drop unaligned notes sitting strictly in inter-word gaps or breath inhales before a line!
  }

  // Synthesize crisp bars for any short sung word that had solid pitch frames (>= 50 ms)
  for (let wi = 0; wi < wordSpans.length; wi++) {
    if (usedWords.has(wi)) continue;
    const ws = wordSpans[wi];
    const pts = cleanPitch.filter((p) => p.timeMs >= ws.start && p.timeMs <= ws.end);
    if (pts.length < 5) continue;
    const midis = pts.map((p) => p.midi).sort((a, b) => a - b);
    const medMidi = Math.round(midis[Math.floor(midis.length / 2)]);
    const sMs = Math.max(ws.start, pts[0].timeMs);
    const eMs = Math.max(sMs + 60, Math.min(ws.end, pts[pts.length - 1].timeMs + 16));
    outNotes.push({
      id: `al-fill-${outNotes.length}`,
      startMs: sMs,
      endMs: eMs,
      midi: medMidi,
      text: ws.label,
      type: 'normal',
    });
    labeledCount++;
  }

  outNotes.sort((a, b) => a.startMs - b.startMs);

  // Final note-bar continuity pass: remove isolated sub-harmonic dips (e.g. -7 semitones for 90 ms)
  const cleanNotes: NoteBlock[] = [];
  for (let i = 0; i < outNotes.length; i++) {
    const curr = outNotes[i];
    const prev = cleanNotes[cleanNotes.length - 1];
    const next = outNotes[i + 1];
    const dur = curr.endMs - curr.startMs;
    const closePrev = prev && curr.startMs - prev.endMs < 420;
    const closeNext = next && next.startMs - curr.endMs < 420;
    if (
      dur <= 165 &&
      closePrev &&
      closeNext &&
      Math.abs(prev.midi - next.midi) <= 4.5 &&
      Math.abs(curr.midi - prev.midi) >= 5.0 &&
      Math.abs(curr.midi - next.midi) >= 5.0
    ) {
      continue;
    }
    cleanNotes.push(curr);
  }

  // Trim continuous pitch curve cleanly to sung word spans, then remove tiny orphan floating dots (< 5 frames)!
  const wordTrimmed = cleanPitch.filter((pt) =>
    wordSpans.some((ws) => pt.timeMs >= ws.start - 8 && pt.timeMs <= ws.end + 12)
  );
  const deDotted: PitchPoint[] = [];
  let segStart = 0;
  for (let i = 1; i <= wordTrimmed.length; i++) {
    const broken =
      i === wordTrimmed.length ||
      wordTrimmed[i].timeMs - wordTrimmed[i - 1].timeMs > 42 ||
      Math.abs(wordTrimmed[i].midi - wordTrimmed[i - 1].midi) > 5.0;
    if (broken) {
      if (i - segStart >= 5) {
        for (let k = segStart; k < i; k++) deDotted.push(wordTrimmed[k]);
      }
      segStart = i;
    }
  }

  return {
    pitch: deDotted.length > 0 ? deDotted : cleanPitch,
    notes: cleanNotes,
    removedPitchCount: pitch.length - (deDotted.length > 0 ? deDotted.length : cleanPitch.length),
    removedNoteCount: Math.max(0, notes.length - cleanNotes.length),
    labeledCount,
  };
}
