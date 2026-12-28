import { LyricDoc, LyricLine, LyricWord, LyricsProviderId } from './lyricsTypes';

function makeId(prefix: string, idx: number): string {
  return `${prefix}-${idx}`;
}

export function parseTimeToMs(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  // Pure seconds like "12.345" or "12s"
  if (/^\d+(\.\d+)?s?$/i.test(s)) {
    return Math.round(parseFloat(s.replace(/s$/i, '')) * 1000);
  }
  // HH:MM:SS.mmm or MM:SS.mmm or MM:SS:cc
  const parts = s.split(':');
  if (parts.length === 3) {
    const h = parseFloat(parts[0]) || 0;
    const m = parseFloat(parts[1]) || 0;
    const sec = parseFloat(parts[2].replace(',', '.')) || 0;
    return Math.round((h * 3600 + m * 60 + sec) * 1000);
  }
  if (parts.length === 2) {
    const m = parseFloat(parts[0]) || 0;
    const sec = parseFloat(parts[1].replace(',', '.')) || 0;
    return Math.round((m * 60 + sec) * 1000);
  }
  return 0;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(parseInt(num, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function finalizeEndTimes(lines: LyricLine[], fallbackDurationMs = 4000): LyricLine[] {
  const sorted = [...lines].sort((a, b) => a.startMs - b.startMs);
  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    if (!curr.endMs || curr.endMs <= curr.startMs) {
      if (curr.words && curr.words.length > 0) {
        const lastWord = curr.words[curr.words.length - 1];
        curr.endMs = Math.max(curr.startMs + 400, lastWord.endMs);
      } else if (i + 1 < sorted.length) {
        curr.endMs = Math.max(curr.startMs + 600, Math.min(sorted[i + 1].startMs, curr.startMs + 8000));
      } else {
        curr.endMs = curr.startMs + fallbackDurationMs;
      }
    }
    if (curr.words && curr.words.length > 0) {
      curr.words = curr.words.map((w, wi, arr) => ({
        ...w,
        endMs: w.endMs > w.startMs ? w.endMs : (arr[wi + 1]?.startMs ?? curr.endMs),
      }));
    }
  }
  return sorted;
}

/**
 * Parses standard LRC and Enhanced LRC (<mm:ss.xx>word) formats.
 */
export function parseLrc(
  raw: string,
  provider: LyricDoc['provider'] = 'local',
  translationRaw?: string
): LyricDoc {
  const lrcLines = raw.split(/\r?\n/);
  const offsetMatch = raw.match(/\[offset:\s*(-?\d+)\s*\]/i);
  const offsetMs = offsetMatch ? parseInt(offsetMatch[1], 10) : 0;

  const translationMap = new Map<number, string>();
  if (translationRaw) {
    for (const row of translationRaw.split(/\r?\n/)) {
      const m = row.match(/\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\](.*)/);
      if (m) {
        const t = parseTimeToMs(m[1]);
        const txt = m[2].trim();
        if (txt) translationMap.set(Math.round(t / 100) * 100, txt);
      }
    }
  }

  const lines: LyricLine[] = [];
  let hasWords = false;
  const tagRegex = /\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]/g;
  const wordRegex = /<(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)>([^<]*)/g;

  for (const row of lrcLines) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((match = tagRegex.exec(row)) !== null) {
      timestamps.push(parseTimeToMs(match[1]));
    }
    if (timestamps.length === 0) continue;

    const afterTags = row.replace(tagRegex, '').trim();
    if (!afterTags) continue;

    // Check enhanced LRC inline word timestamps
    const words: LyricWord[] = [];
    wordRegex.lastIndex = 0;
    let wm: RegExpExecArray | null;
    while ((wm = wordRegex.exec(afterTags)) !== null) {
      const wStart = parseTimeToMs(wm[1]);
      const wText = wm[2];
      if (wText.trim() || wText === ' ') {
        words.push({ text: wText, startMs: wStart, endMs: 0 });
      }
    }

    const cleanText = afterTags.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
    if (!cleanText) continue;

    for (const ts of timestamps) {
      const trans = translationMap.get(Math.round(ts / 100) * 100);
      if (words.length > 0) hasWords = true;
      lines.push({
        id: makeId('lrc', lines.length),
        startMs: ts,
        endMs: 0,
        text: cleanText,
        words: words.length > 0 ? words.map((w) => ({ ...w })) : undefined,
        translation: trans,
      });
    }
  }

  return {
    provider,
    syncKind: hasWords ? 'word' : lines.length > 0 ? 'line' : 'plain',
    offsetMs,
    lines: finalizeEndTimes(lines),
    raw,
    fetchedAt: Date.now(),
  };
}

export function parsePlainLyrics(raw: string, provider: LyricDoc['provider'] = 'local'): LyricDoc {
  const rows = raw
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean);
  const lines: LyricLine[] = rows.map((text, idx) => ({
    id: makeId('plain', idx),
    startMs: idx * 3500,
    endMs: (idx + 1) * 3500,
    text,
  }));
  return {
    provider,
    syncKind: 'plain',
    offsetMs: 0,
    lines,
    raw,
    fetchedAt: Date.now(),
  };
}

/**
 * Parses Apple Music / lrc.red / BetterLyrics / Zarz-LRC TTML XML with word-level <span> tags.
 */
export function parseTtml(ttml: string, provider: LyricDoc['provider'] = 'applemusic'): LyricDoc {
  const lines: LyricLine[] = [];
  let hasWordSync = false;

  // Extract all <p ...>...</p> elements (handles multi-line & nested spans)
  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pRegex.exec(ttml)) !== null) {
    const attrs = pm[1] || '';
    const inner = pm[2] || '';

    const beginAttr = attrs.match(/\bbegin="([^"]+)"/i);
    const endAttr = attrs.match(/\bend="([^"]+)"/i);
    if (!beginAttr) continue;

    const pStart = parseTimeToMs(beginAttr[1]);
    const pEnd = endAttr ? parseTimeToMs(endAttr[1]) : 0;

    // Balanced <span> walk so nested spans (e.g. background/harmony groups) never truncate or drop words!
    const words: LyricWord[] = [];
    let lineHasWordSync = false;
    const spanTokenRegex = /<\/?span\b([^>]*)>/gi;
    let tok: RegExpExecArray | null;
    let depth = 0;
    let skipDepth = 0;
    let lastPos = 0;
    let fullText = '';
    const stack: { begin: number | null; end: number | null; skipped: boolean }[] = [];

    while ((tok = spanTokenRegex.exec(inner)) !== null) {
      const between = decodeXmlEntities(inner.slice(lastPos, tok.index));
      const isClose = tok[0].startsWith('</');
      if (skipDepth === 0 && between) {
        const top = stack[stack.length - 1];
        if (top && top.begin !== null) {
          words.push({ text: between, startMs: top.begin, endMs: top.end ?? top.begin + 200 });
          hasWordSync = true;
          lineHasWordSync = true;
        } else if (between.trim()) {
          words.push({ text: between, startMs: pStart, endMs: pEnd || pStart + 250 });
        } else if (/^\s+$/.test(between) && words.length > 0) {
          words[words.length - 1].text += between;
        }
        fullText += between;
      }

      if (!isClose) {
        const sAttrs = tok[1] || '';
        const isSkipped = /ttm:role="x-(translation|roman)"/i.test(sAttrs);
        const sb = sAttrs.match(/\bbegin="([^"]+)"/i);
        const se = sAttrs.match(/\bend="([^"]+)"/i);
        const beginVal = sb ? parseTimeToMs(sb[1]) : null;
        const endVal = se ? parseTimeToMs(se[1]) : null;
        stack.push({ begin: beginVal, end: endVal, skipped: isSkipped });
        depth++;
        if (isSkipped) skipDepth++;
      } else {
        const popped = stack.pop();
        if (popped?.skipped && skipDepth > 0) skipDepth--;
        if (depth > 0) depth--;
      }
      lastPos = spanTokenRegex.lastIndex;
    }

    const trailing = decodeXmlEntities(inner.slice(lastPos).replace(/<[^>]+>/g, ''));
    if (trailing && skipDepth === 0) {
      if (trailing.trim()) {
        words.push({ text: trailing, startMs: pEnd ? Math.max(pStart, pEnd - 250) : pStart, endMs: pEnd || pStart + 250 });
      }
      fullText += trailing;
    }

    fullText = fullText.replace(/\s+/g, ' ').trim();
    if (!fullText) {
      fullText = decodeXmlEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    }
    if (!fullText) continue;

    // Guarantee `words` never drops characters compared to `fullText`
    const wordsJoined = words.map((w) => w.text).join('').replace(/\s+/g, '');
    const safeWords = lineHasWordSync && wordsJoined === fullText.replace(/\s+/g, '') ? words : undefined;

    lines.push({
      id: makeId('ttml', lines.length),
      startMs: pStart,
      endMs: pEnd,
      text: fullText,
      words: safeWords,
      isBackground: /ttm:role="x-bg"/i.test(attrs),
    });
  }

  return {
    provider,
    syncKind: hasWordSync ? 'word' : lines.length > 0 ? 'line' : 'plain',
    offsetMs: 0,
    lines: finalizeEndTimes(lines),
    raw: ttml,
    fetchedAt: Date.now(),
  };
}

/**
 * Parses NetEase YRC word-by-word format.
 * Supports BOTH:
 *  - [lineStart,lineDur](wordStart,wordDur,0)text...
 *  - [lineStart,lineDur]{"t":...,"c":[{"t":...,"d":...,"c":"word"},...]}
 */
export function parseNetEaseYrc(raw: string, translationRaw?: string): LyricDoc {
  const lines: LyricLine[] = [];
  let hasWordSync = false;

  const translationMap = new Map<number, string>();
  if (translationRaw) {
    for (const row of translationRaw.split(/\r?\n/)) {
      const m = row.match(/\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\](.*)/);
      if (m) {
        translationMap.set(Math.round(parseTimeToMs(m[1]) / 300) * 300, m[2].trim());
      }
    }
  }

  for (const row of raw.split(/\r?\n/)) {
    const trimmed = row.trim();
    if (!trimmed) continue;

    const lineMatch = trimmed.match(/^\[(\d+),(\d+)\](.*)$/);
    if (!lineMatch) continue;

    const lineStart = parseInt(lineMatch[1], 10);
    const lineDur = parseInt(lineMatch[2], 10);
    const body = lineMatch[3];
    const words: LyricWord[] = [];

    if (body.trim().startsWith('{')) {
      try {
        const json = JSON.parse(body);
        if (Array.isArray(json.c)) {
          for (const item of json.c) {
            if (typeof item.c === 'string') {
              const ws = typeof item.t === 'number' ? (item.t >= lineStart ? item.t : lineStart + item.t) : lineStart;
              const wd = typeof item.d === 'number' ? item.d : 200;
              words.push({ text: item.c, startMs: ws, endMs: ws + wd });
              hasWordSync = true;
            }
          }
        }
      } catch {
        // Ignore malformed JSON line
      }
    } else {
      const tokenRegex = /\((\d+),(\d+),\d+\)([^()]*)/g;
      let tm: RegExpExecArray | null;
      while ((tm = tokenRegex.exec(body)) !== null) {
        const ws = parseInt(tm[1], 10);
        const wd = parseInt(tm[2], 10);
        const txt = tm[3];
        if (txt.length > 0) {
          words.push({ text: txt, startMs: ws, endMs: ws + wd });
          hasWordSync = true;
        }
      }
    }

    const text = words.map((w) => w.text).join('').trim() || body.replace(/\(\d+,\d+,\d+\)/g, '').trim();
    if (!text) continue;

    lines.push({
      id: makeId('yrc', lines.length),
      startMs: lineStart,
      endMs: lineStart + lineDur,
      text,
      words: words.length > 0 ? words : undefined,
      translation: translationMap.get(Math.round(lineStart / 300) * 300),
    });
  }

  return {
    provider: 'netease',
    syncKind: hasWordSync ? 'word' : lines.length > 0 ? 'line' : 'plain',
    offsetMs: 0,
    lines: finalizeEndTimes(lines),
    raw,
    fetchedAt: Date.now(),
  };
}

/**
 * Parses LyricsPlus V2 JSON payload (lines with optional `syllabus` word-level array).
 */
export function parseLyricsPlusV2(data: any, provider: LyricsProviderId = 'lyricsplus'): LyricDoc | null {
  const rawLines = data?.lyrics;
  if (!Array.isArray(rawLines) || rawLines.length === 0) return null;

  let hasWordSync = false;
  const lines: LyricLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const item = rawLines[i];
    const startMs = typeof item.time === 'number' ? Math.round(item.time) : 0;
    const durMs = typeof item.duration === 'number' ? Math.round(item.duration) : 0;
    const text = String(item.text || '').trim();
    if (!text && !Array.isArray(item.syllabus)) continue;

    const words: LyricWord[] = [];
    if (Array.isArray(item.syllabus) && item.syllabus.length > 0) {
      for (const s of item.syllabus) {
        const ws = typeof s.time === 'number' ? Math.round(s.time) : startMs;
        const wd = typeof s.duration === 'number' ? Math.round(s.duration) : 200;
        const wt = String(s.text ?? '');
        if (wt.length > 0) {
          words.push({ text: wt, startMs: ws, endMs: ws + wd });
          hasWordSync = true;
        }
      }
    }

    const joined = text || words.map((w) => w.text).join('').trim();
    if (!joined) continue;

    lines.push({
      id: makeId('lp', i),
      startMs,
      endMs: durMs > 0 ? startMs + durMs : 0,
      text: joined,
      words: words.length > 0 ? words : undefined,
      isBackground: Boolean(item.element?.isBackground),
    });
  }

  if (lines.length === 0) return null;

  return {
    provider,
    syncKind: hasWordSync ? 'word' : data?.type === 'Line' ? 'line' : 'line',
    offsetMs: 0,
    lines: finalizeEndTimes(lines),
    fetchedAt: Date.now(),
  };
}

/**
 * Parses SRT subtitles into line-synced LyricDoc.
 */
export function parseSrt(raw: string): LyricDoc {
  const blocks = raw.replace(/\r/g, '').split(/\n\n+/);
  const lines: LyricLine[] = [];
  for (const block of blocks) {
    const rows = block.split('\n').filter(Boolean);
    const timeRowIdx = rows.findIndex((r) => r.includes('-->'));
    if (timeRowIdx === -1) continue;
    const [a, b] = rows[timeRowIdx].split('-->');
    const text = rows.slice(timeRowIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (!text) continue;
    lines.push({
      id: makeId('srt', lines.length),
      startMs: parseTimeToMs(a),
      endMs: parseTimeToMs(b),
      text,
    });
  }
  return {
    provider: 'local',
    syncKind: lines.length > 0 ? 'line' : 'plain',
    offsetMs: 0,
    lines: finalizeEndTimes(lines),
    raw,
    fetchedAt: Date.now(),
  };
}
