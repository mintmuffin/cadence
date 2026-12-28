import { LyricLine, LyricWord } from '../types';
import { katakanaToHepburn, looksLikeJapaneseLines } from './jpRomajiCore';
import { looksLikeKoreanLines, romanizeKoreanLines, romanizeKoreanText } from './hangulRomaji';

const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
const HANGUL_RE = /[\uac00-\ud7a3]/;

/**
 * Lightweight zero-dependency offline kana + Hangul romaji fallback for mobile
 * (used when the native Kuromoji kanji tokenizer is unavailable or throws).
 */
export function romanizeJapaneseKanaLines(
  lines: LyricLine[],
  style: 'singable' | 'macron' = 'singable'
): LyricLine[] {
  let out = lines;

  if (looksLikeJapaneseLines(out)) {
    out = out.map((line) => {
      if (!KANA_RE.test(line.text)) return line;
      const rom = katakanaToHepburn(line.text, style).replace(/\s+/g, ' ').trim();
      const romWords: LyricWord[] | undefined = line.words?.map((w) => ({
        ...w,
        text: KANA_RE.test(w.text) ? katakanaToHepburn(w.text, style) : w.text,
      }));
      return {
        ...line,
        romanization: rom || line.romanization,
        romanizedWords: romWords,
      };
    });
  }

  if (looksLikeKoreanLines(out)) {
    const koConverted = romanizeKoreanLines(out);
    out = out.map((line, idx) => {
      if (!HANGUL_RE.test(line.text)) return line;
      if (!KANA_RE.test(line.text)) return koConverted[idx];
      // Mixed Japanese + Korean line: romanize remaining Hangul inside the JP romaji output
      return {
        ...line,
        romanization: line.romanization ? romanizeKoreanText(line.romanization) : koConverted[idx].romanization,
        romanizedWords: line.romanizedWords?.map((w) => ({
          ...w,
          text: HANGUL_RE.test(w.text) ? romanizeKoreanText(w.text) : w.text,
        })),
      };
    });
  }

  return out;
}
