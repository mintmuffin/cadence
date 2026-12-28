import type { LyricLine, LyricWord } from './lyricsTypes';

const HANGUL_RE = /[\uac00-\ud7a3]/;
const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;

// Revised Romanization (국어의 로마자 표기법) tables
const INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's',
  'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];

const VOWELS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa',
  'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];

// Neutralized batchim (coda) romanization
const FINALS = [
  '',   // 0 none
  'k',  // 1 ㄱ
  'k',  // 2 ㄲ
  'k',  // 3 ㄳ
  'n',  // 4 ㄴ
  'n',  // 5 ㄵ
  'n',  // 6 ㄶ
  't',  // 7 ㄷ
  'l',  // 8 ㄹ
  'k',  // 9 ㄺ
  'm',  // 10 ㄻ
  'l',  // 11 ㄼ
  'l',  // 12 ㄽ
  'l',  // 13 ㄾ
  'p',  // 14 ㄿ
  'l',  // 15 ㅀ
  'm',  // 16 ㅁ
  'p',  // 17 ㅂ
  'p',  // 18 ㅄ
  't',  // 19 ㅅ
  't',  // 20 ㅆ
  'ng', // 21 ㅇ
  't',  // 22 ㅈ
  't',  // 23 ㅊ
  'k',  // 24 ㅋ
  't',  // 25 ㅌ
  'p',  // 26 ㅍ
  't',  // 27 ㅎ
];

// Single-consonant liaison mapping: batchim index -> initial index
const SINGLE_LIAISON: Record<number, number> = {
  1: 0,   // ㄱ -> g
  2: 1,   // ㄲ -> kk
  4: 2,   // ㄴ -> n
  7: 3,   // ㄷ -> d
  8: 5,   // ㄹ -> r
  16: 6,  // ㅁ -> m
  17: 7,  // ㅂ -> b
  19: 9,  // ㅅ -> s
  20: 10, // ㅆ -> ss
  22: 12, // ㅈ -> j
  23: 14, // ㅊ -> ch
  24: 15, // ㅋ -> k
  25: 16, // ㅌ -> t
  26: 17, // ㅍ -> p
};

// Double-batchim liaison mapping: batchim index -> [remaining coda index, moved initial index]
const DOUBLE_LIAISON: Record<number, [number, number]> = {
  3: [1, 9],   // ㄳ -> ㄱ + ㅅ
  5: [4, 12],  // ㄵ -> ㄴ + ㅈ
  6: [4, 11],  // ㄶ -> ㄴ + (silent ㅎ)
  9: [8, 0],   // ㄺ -> ㄹ + ㄱ
  10: [8, 6],  // ㄻ -> ㄹ + ㅁ
  11: [8, 7],  // ㄼ -> ㄹ + ㅂ
  12: [8, 9],  // ㄽ -> ㄹ + ㅅ
  13: [8, 16], // ㄾ -> ㄹ + ㅌ
  14: [8, 17], // ㄿ -> ㄹ + ㅍ
  15: [8, 11], // ㅀ -> ㄹ + (silent ㅎ)
  18: [17, 9], // ㅄ -> ㅂ + ㅅ
};

// Palatalization vowels (이, 여, 요, 유, 야)
const PALATAL_VOWELS = new Set([2, 6, 12, 17, 20]);

const K_FINALS = new Set([1, 2, 3, 9, 24]);
const T_FINALS = new Set([7, 19, 20, 22, 23, 25, 27]);
const P_FINALS = new Set([14, 17, 18, 26]);

interface DecomposedChar {
  raw: string;
  isHangul: boolean;
  cho: number;
  jung: number;
  jong: number;
}

function isHangulCode(code: number): boolean {
  return code >= HANGUL_BASE && code <= HANGUL_END;
}

function decomposeText(text: string): DecomposedChar[] {
  const out: DecomposedChar[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (isHangulCode(code)) {
      const offset = code - HANGUL_BASE;
      out.push({
        raw: text[i],
        isHangul: true,
        cho: Math.floor(offset / 588),
        jung: Math.floor((offset % 588) / 28),
        jong: offset % 28,
      });
    } else {
      out.push({ raw: text[i], isHangul: false, cho: -1, jung: -1, jong: -1 });
    }
  }
  return out;
}

/**
 * Applies Revised Romanization phonological rules within contiguous Hangul runs
 * and returns a 1-to-1 per-character array so word-level alignment stays exact.
 */
function romanizePerChar(text: string): string[] {
  const chars = decomposeText(text);

  for (let i = 0; i < chars.length - 1; i++) {
    const curr = chars[i];
    const next = chars[i + 1];
    if (!curr.isHangul || !next.isHangul) continue;

    const jong = curr.jong;
    const nextCho = next.cho;

    if (jong === 0) continue;

    // 1. Liaison (연음) before silent ㅇ (cho === 11)
    if (nextCho === 11 && jong !== 21) {
      if (jong === 27) {
        // ㅎ drops silently before vowel (좋아 -> joa)
        curr.jong = 0;
        continue;
      }
      if (DOUBLE_LIAISON[jong]) {
        const [remJong, movedCho] = DOUBLE_LIAISON[jong];
        curr.jong = remJong;
        if (movedCho === 16 && PALATAL_VOWELS.has(next.jung)) {
          next.cho = 14; // ㄾ + 이 -> ch
        } else {
          next.cho = movedCho;
        }
        continue;
      }
      if (SINGLE_LIAISON[jong] !== undefined) {
        let movedCho = SINGLE_LIAISON[jong];
        // Palatalization (구개음화): ㄷ/ㅌ before 이/여/etc. -> ㅈ/ㅊ
        if (movedCho === 3 && PALATAL_VOWELS.has(next.jung)) movedCho = 12; // ㄷ -> j
        else if (movedCho === 16 && PALATAL_VOWELS.has(next.jung)) movedCho = 14; // ㅌ -> ch
        curr.jong = 0;
        next.cho = movedCho;
        continue;
      }
    }

    // 2. Aspiration with ㅎ (거센소리되기)
    // ㅎ / ㄶ / ㅀ + ㄱ/ㄷ/ㅈ -> ㅋ/ㅌ/ㅊ
    if (jong === 27 || jong === 6 || jong === 15) {
      if (nextCho === 0) {
        curr.jong = jong === 6 ? 4 : jong === 15 ? 8 : 0;
        next.cho = 15; // k
        continue;
      }
      if (nextCho === 3) {
        curr.jong = jong === 6 ? 4 : jong === 15 ? 8 : 0;
        next.cho = 16; // t
        continue;
      }
      if (nextCho === 12) {
        curr.jong = jong === 6 ? 4 : jong === 15 ? 8 : 0;
        next.cho = 14; // ch
        continue;
      }
      if (nextCho === 7 && jong === 27) {
        curr.jong = 0;
        next.cho = 17; // p
        continue;
      }
      if (nextCho === 2 && (jong === 6 || jong === 27)) {
        curr.jong = 4; // n (않는 -> anneun)
        continue;
      }
    }

    // ㄱ/ㄺ/ㄷ/ㅂ/ㅈ + ㅎ -> k/t/p/ch
    if (nextCho === 18) {
      if (jong === 1 || jong === 2 || jong === 24) {
        curr.jong = 0;
        next.cho = 15; // k
        continue;
      }
      if (jong === 9) {
        curr.jong = 8;
        next.cho = 15; // l + k
        continue;
      }
      if (jong === 7 || jong === 19 || jong === 20 || jong === 25) {
        curr.jong = 0;
        next.cho = 16; // t
        continue;
      }
      if (jong === 17 || jong === 26) {
        curr.jong = 0;
        next.cho = 17; // p
        continue;
      }
      if (jong === 22 || jong === 23) {
        curr.jong = 0;
        next.cho = 14; // ch
        continue;
      }
      if (jong === 11) {
        curr.jong = 8;
        next.cho = 17; // l + p
        continue;
      }
    }

    // 3. Liquidization (유음화): ㄴ + ㄹ / ㄹ + ㄴ -> l + l
    if (jong === 4 && nextCho === 5) {
      curr.jong = 8; // l
      continue;
    }
    if ((jong === 8 || jong === 15) && nextCho === 2) {
      curr.jong = 8;
      next.cho = 5; // rendered as 'l' below because prev jong === 8
      continue;
    }

    // 4. Nasalization (비음화)
    if (nextCho === 2 || nextCho === 6) {
      if (K_FINALS.has(jong)) {
        curr.jong = 21; // ng
        continue;
      }
      if (T_FINALS.has(jong)) {
        curr.jong = 4; // n
        continue;
      }
      if (P_FINALS.has(jong)) {
        curr.jong = 16; // m
        continue;
      }
    }

    // ㅇ/ㅁ + ㄹ -> ㅇ/ㅁ + ㄴ; k/p + ㄹ -> ng/m + n
    if (nextCho === 5) {
      if (jong === 21 || jong === 16) {
        next.cho = 2; // n
        continue;
      }
      if (K_FINALS.has(jong)) {
        curr.jong = 21; // ng
        next.cho = 2; // n
        continue;
      }
      if (P_FINALS.has(jong)) {
        curr.jong = 16; // m
        next.cho = 2; // n
        continue;
      }
    }
  }

  // Render syllables, converting ㄹ (cho 5) after ㄹ batchim (jong 8) to 'l' for `ll` (몰라 -> molla)
  const rendered: string[] = new Array(chars.length);
  for (let i = 0; i < chars.length; i++) {
    const curr = chars[i];
    if (!curr.isHangul) {
      rendered[i] = curr.raw;
      continue;
    }
    const prev = i > 0 ? chars[i - 1] : null;
    const isDoubleL = curr.cho === 5 && prev !== null && prev.isHangul && prev.jong === 8;
    const initial = isDoubleL ? 'l' : INITIALS[curr.cho];
    rendered[i] = initial + VOWELS[curr.jung] + FINALS[curr.jong];
  }
  return rendered;
}

export function looksLikeKoreanLines(lines: { text: string }[]): boolean {
  return lines.some((l) => HANGUL_RE.test(l.text));
}

export function romanizeKoreanText(text: string): string {
  if (!HANGUL_RE.test(text)) return text;
  return romanizePerChar(text).join('');
}

export function romanizeKoreanLines(lines: LyricLine[]): LyricLine[] {
  if (!looksLikeKoreanLines(lines)) return lines;

  return lines.map((line) => {
    if (!HANGUL_RE.test(line.text)) return line;

    const charRomaji = romanizePerChar(line.text);
    const full = charRomaji.join('').replace(/\s+/g, ' ').trim();

    let romanizedWords: LyricWord[] | undefined;
    if (line.words && line.words.length > 0) {
      const mapped: LyricWord[] = [];
      let cursor = 0;
      for (const w of line.words) {
        const wText = w.text;
        const pos = wText ? line.text.indexOf(wText, cursor) : cursor;
        const start = pos >= 0 ? pos : cursor;
        const end = Math.min(charRomaji.length, start + wText.length);
        cursor = Math.max(cursor, end);

        const slice = charRomaji.slice(start, end).join('');
        mapped.push({
          ...w,
          text: slice || wText,
        });
      }
      if (mapped.length > 0) {
        romanizedWords = mapped;
      }
    }

    return {
      ...line,
      romanization: full || line.romanization,
      romanizedWords,
    };
  });
}
