import path from 'path';
import type { Tokenizer, IpadicFeatures } from 'kuromoji';
import { LyricLine, LyricWord } from './types';
import { resolveUnpackedAppPath } from '../paths';

/**
 * NOTE: The pure JP Hepburn conversion, particle handling, alignment logic, and
 * Korean Revised Romanization below intentionally mirror `src/shared/jpRomajiCore.ts`
 * and `src/shared/hangulRomaji.ts` because `tsconfig.electron.json` keeps
 * `rootDir: "electron"` (matching `electron/lyrics/{parsers,providers,types}.ts`).
 * Keep edits in sync with both shared modules.
 */

// Lazy singleton kuromoji tokenizer loaded once from local unpacked node_modules/kuromoji/dict
let tokenizerPromise: Promise<Tokenizer<IpadicFeatures>> | null = null;

function resolveDictDir(): string {
  return resolveUnpackedAppPath(path.join('node_modules', 'kuromoji', 'dict'));
}

function getTokenizer(): Promise<Tokenizer<IpadicFeatures>> {
  if (!tokenizerPromise) {
    const kuromoji = require('kuromoji');
    const dicPath = resolveDictDir();
    tokenizerPromise = new Promise((resolve, reject) => {
      kuromoji.builder({ dicPath }).build((err: Error | null, tokenizer: Tokenizer<IpadicFeatures>) => {
        if (err) {
          tokenizerPromise = null;
          reject(err);
        } else {
          resolve(tokenizer);
        }
      });
    });
  }
  return tokenizerPromise;
}

export interface JpToken {
  surface: string;
  reading: string;
  pos: string;
  posDetail1: string;
  posDetail2?: string;
  pronunciation?: string;
  wordPosition?: number;
}

const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
const JP_CHAR_RE = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]/;
const KANJI_RE = /[\u4e00-\u9faf]/;
const HANGUL_RE = /[\uac00-\ud7a3]/;
const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;

export function looksLikeJapaneseLines(lines: { text: string }[]): boolean {
  // Require at least one Hiragana/Katakana character in the song so pure Chinese songs aren't turned into romaji
  return lines.some((l) => KANA_RE.test(l.text));
}

function hiraToKata(str: string): string {
  return str.replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

const DIGRAPHS: Record<string, string> = {
  キャ: 'kya', キュ: 'kyu', キョ: 'kyo',
  ギャ: 'gya', ギュ: 'gyu', ギョ: 'gyo',
  シャ: 'sha', シュ: 'shu', シェ: 'she', ショ: 'sho',
  ジャ: 'ja', ジュ: 'ju', ジェ: 'je', ジョ: 'jo',
  チャ: 'cha', チュ: 'chu', チェ: 'che', チョ: 'cho',
  ヂャ: 'ja', ヂュ: 'ju', ヂョ: 'jo',
  ニャ: 'nya', ニュ: 'nyu', ニョ: 'nyo',
  ヒャ: 'hya', ヒュ: 'hyu', ヒョ: 'hyo',
  ビャ: 'bya', ビュ: 'byu', ビョ: 'byo',
  ピャ: 'pya', ピュ: 'pyu', ピョ: 'pyo',
  ミャ: 'mya', ミュ: 'myu', ミョ: 'myo',
  リャ: 'rya', リュ: 'ryu', リョ: 'ryo',
  ファ: 'fa', フィ: 'fi', フェ: 'fe', フォ: 'fo', フュ: 'fyu',
  ヴァ: 'va', ヴィ: 'vi', ヴェ: 've', ヴォ: 'vo', ヴュ: 'vyu',
  ティ: 'ti', トゥ: 'tu', ディ: 'di', ドゥ: 'du',
  テュ: 'tyu', デュ: 'dyu',
  ウィ: 'wi', ウェ: 'we', ウォ: 'wo',
  クァ: 'kwa', クィ: 'kwi', クェ: 'kwe', クォ: 'kwo',
  グァ: 'gwa', ツァ: 'tsa', ツィ: 'tsi', ツェ: 'tse', ツォ: 'tso',
  イェ: 'ye', キェ: 'kye',
};

const MONOGRAPHS: Record<string, string> = {
  ア: 'a', イ: 'i', ウ: 'u', エ: 'e', オ: 'o',
  カ: 'ka', キ: 'ki', ク: 'ku', ケ: 'ke', コ: 'ko',
  ガ: 'ga', ギ: 'gi', グ: 'gu', ゲ: 'ge', ゴ: 'go',
  サ: 'sa', シ: 'shi', ス: 'su', セ: 'se', ソ: 'so',
  ザ: 'za', ジ: 'ji', ズ: 'zu', ゼ: 'ze', ゾ: 'zo',
  タ: 'ta', チ: 'chi', ツ: 'tsu', テ: 'te', ト: 'to',
  ダ: 'da', ヂ: 'ji', ヅ: 'zu', デ: 'de', ド: 'do',
  ナ: 'na', ニ: 'ni', ヌ: 'nu', ネ: 'ne', ノ: 'no',
  ハ: 'ha', ヒ: 'hi', フ: 'fu', ヘ: 'he', ホ: 'ho',
  バ: 'ba', ビ: 'bi', ブ: 'bu', ベ: 'be', ボ: 'bo',
  パ: 'pa', ピ: 'pi', プ: 'pu', ペ: 'pe', ポ: 'po',
  マ: 'ma', ミ: 'mi', ム: 'mu', メ: 'me', モ: 'mo',
  ヤ: 'ya', ユ: 'yu', ヨ: 'yo',
  ラ: 'ra', リ: 'ri', ル: 'ru', レ: 're', ロ: 'ro',
  ワ: 'wa', ヰ: 'wi', ヱ: 'we', ヲ: 'o',
  ン: 'n', ヴ: 'vu',
  ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o',
  ャ: 'ya', ュ: 'yu', ョ: 'yo', ヮ: 'wa',
  '、': ', ', '。': '. ', '！': '!', '？': '?', '・': ' ', '「': '"', '」': '"', '『': '"', '』': '"',
  '（': '(', '）': ')', '～': '~', '〜': '~',
};

const FIXED_EXPRESSIONS: Record<string, string> = {
  こんにちは: 'konnichiwa',
  こんにちわ: 'konnichiwa',
  こんばんは: 'konbanwa',
  こんばんわ: 'konbanwa',
  では: 'dewa',
  それでは: 'soredewa',
  または: 'matawa',
  あるいは: 'aruiwa',
  もしくは: 'moshikuwa',
  とは: 'towa',
  には: 'niwa',
  からは: 'karawa',
  までは: 'madewa',
  としては: 'toshitewa',
  やっぱり: 'yappari',
  やはり: 'yahari',
};

const WA_PREV_SURFACES = new Set([
  'で', 'に', 'と', 'じゃ', 'て', 'も', 'から', 'まで', 'より', 'だけ', 'って', 'なら', 'ほど',
]);

function applyMacrons(romaji: string): string {
  return romaji
    .replace(/ou/g, 'ō')
    .replace(/oo/g, 'ō')
    .replace(/uu/g, 'ū')
    .replace(/aa/g, 'ā')
    .replace(/ee/g, 'ē');
}

export function katakanaToHepburn(input: string, style: 'singable' | 'macron' = 'singable'): string {
  const kata = hiraToKata(input);
  let out = '';
  let i = 0;

  while (i < kata.length) {
    const ch = kata[i];
    const next = kata[i + 1] || '';

    // Sokuon (small tsu): double next consonant (ch -> tch)
    if (ch === 'ッ') {
      const peek2 = kata.slice(i + 1, i + 3);
      const nextChunk = DIGRAPHS[peek2] || MONOGRAPHS[next] || '';
      if (nextChunk) {
        if (nextChunk.startsWith('ch')) {
          out += 't';
        } else if (/^[bcdfghjklmnpqrstvwxyz]/.test(nextChunk)) {
          out += nextChunk[0];
        }
      }
      i++;
      continue;
    }

    // Chōonpu (vowel extension bar)
    if (ch === 'ー') {
      const prevVowel = out.match(/[aeiou]$/i)?.[0]?.toLowerCase();
      if (prevVowel) out += prevVowel;
      i++;
      continue;
    }

    // Syllabic n (ん / ン): add apostrophe before vowel or y (ren'ai, shin'ya)
    if (ch === 'ン') {
      const peek2 = kata.slice(i + 1, i + 3);
      const nextChunk = DIGRAPHS[peek2] || MONOGRAPHS[next] || '';
      if (/^[aiueoy]/i.test(nextChunk)) {
        out += "n'";
      } else {
        out += 'n';
      }
      i++;
      continue;
    }

    const pair = kata.slice(i, i + 2);
    if (DIGRAPHS[pair]) {
      out += DIGRAPHS[pair];
      i += 2;
      continue;
    }

    if (MONOGRAPHS[ch] !== undefined) {
      out += MONOGRAPHS[ch];
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return style === 'macron' ? applyMacrons(out) : out;
}

const PUNCT_MAP: Record<string, string> = {
  '、': ',',
  '。': '.',
  '！': '!',
  '？': '?',
  '・': ' ',
  '「': '"',
  '」': '"',
  '『': '"',
  '』': '"',
  '（': '(',
  '）': ')',
  '〜': '~',
  '～': '~',
};

function cleanDictField(value?: string): string {
  if (!value || value === '*') return '';
  return value;
}

function tokenToRomaji(
  tok: JpToken,
  prevTok: JpToken | null,
  nextTok: JpToken | null,
  style: 'singable' | 'macron'
): string {
  const surface = tok.surface || '';
  if (!surface.trim()) return surface;

  if (PUNCT_MAP[surface]) return PUNCT_MAP[surface];

  if (!JP_CHAR_RE.test(surface)) {
    return surface;
  }

  if (FIXED_EXPRESSIONS[surface]) {
    const val = FIXED_EXPRESSIONS[surface];
    return style === 'macron' ? applyMacrons(val) : val;
  }

  if (surface === '君') {
    const isNameSuffix =
      prevTok !== null &&
      prevTok.surface.trim() !== '' &&
      prevTok.pos === '名詞' &&
      (prevTok.posDetail1 === '固有名詞' || prevTok.posDetail2 === '人名');
    if (!isNameSuffix) return 'kimi';
  }

  if (tok.pos === '助詞') {
    if (surface === 'は') return 'wa';
    if (surface === 'へ') return 'e';
    if (surface === 'を') return 'o';
    if (surface === 'っ') return '';
  }

  const rawPron = cleanDictField(tok.pronunciation);

  if (surface === 'を') return 'o';
  if (surface === 'は' && rawPron === 'ワ') return 'wa';
  if (surface === 'へ' && rawPron === 'エ') return 'e';

  if (surface === 'は' && prevTok) {
    const prevPos = prevTok.pos;
    if (
      prevPos === '名詞' ||
      prevPos === '代名詞' ||
      prevPos === '助詞' ||
      prevPos === '副詞' ||
      prevPos === '助動詞' ||
      prevPos === '動詞' ||
      prevPos === '形容詞'
    ) {
      if (tok.pos === '助詞' || tok.posDetail1 === '係助詞') return 'wa';
    }
  }

  if (surface === 'は' && prevTok && WA_PREV_SURFACES.has(prevTok.surface)) {
    return 'wa';
  }

  if (surface === 'は' && prevTok?.surface === 'こんばん') return 'wa';
  if (surface === 'は' && prevTok?.surface === 'こんにち') return 'wa';

  let kana = cleanDictField(tok.reading) || rawPron || surface;
  if (rawPron === 'ワ' && kana === 'ハ') kana = 'ワ';
  if (rawPron === 'エ' && kana === 'ヘ') kana = 'エ';
  if (rawPron === 'オ' && kana === 'ヲ') kana = 'オ';

  const endsWithSokuon = /[っッ]$/.test(kana) && nextTok !== null && nextTok.surface.trim() !== '';
  const bodyKana = endsWithSokuon ? kana.slice(0, -1) : kana;
  if (kana === 'ッ' && !nextTok) return "'";

  const converted = katakanaToHepburn(bodyKana, style);
  return endsWithSokuon ? `${converted}\u0000` : converted;
}

function shouldAttachToPrev(prev: JpToken | null, curr: JpToken): boolean {
  if (!prev) return true;
  if (!prev.surface.trim() || !curr.surface.trim()) return true;
  if (/^[、。！？.,!?;:）)」』…〜～・]+$/.test(curr.surface)) return true;
  if (/^[（「『(]+$/.test(prev.surface)) return true;
  if (curr.pos === '助動詞') {
    if (curr.surface === 'な' && prev.pos === '名詞') return false;
    return true;
  }
  if (curr.posDetail1 === '接尾' || curr.pos === '接尾辞') return true;
  if (curr.pos === '動詞' && curr.posDetail1 === '非自立') return true;
  if (curr.pos === '形容詞' && curr.posDetail1 === '非自立') return true;
  if (
    curr.pos === '助詞' &&
    (curr.surface === 'って' ||
      curr.surface === 'て' ||
      (curr.surface === 'で' && prev.pos === '動詞') ||
      curr.surface === 'ちゃ' ||
      curr.surface === 'ちゃう' ||
      curr.surface === 'じゃう')
  ) {
    return true;
  }
  if (prev.pos === '名詞' && prev.posDetail1 === '形容動詞語幹' && curr.surface === 'な') return false;
  if (prev.surface === '本当' && curr.surface === 'に') return false;
  if (/[っッ]$/.test(prev.surface)) return true;
  if (prev.pos === '接頭詞' || prev.posDetail1 === '接頭') return true;
  if (/^[っッー]+$/.test(curr.surface)) return true;
  if (/^[っッ]+$/.test(prev.surface)) return true;
  if (!JP_CHAR_RE.test(prev.surface) && !JP_CHAR_RE.test(curr.surface)) return true;
  if (prev.surface === 'こん' || prev.surface === 'こんにち' || prev.surface === 'こんばん') return true;
  return false;
}

function glueRomaji(left: string, right: string): string {
  if (!left) return right.replace(/\u0000/g, '');
  if (!right) return left;
  if (left.endsWith('\u0000')) {
    const stem = left.slice(0, -1);
    if (/^ch/i.test(right)) return `${stem}c${right}`;
    if (/^[bcdfghjklmnpqrstvwxyz]/i.test(right)) return `${stem}${right[0]}${right}`;
    return `${stem}${right}`;
  }
  if (left.endsWith('n') && /^[aiueoy]/i.test(right)) {
    return `${left}'${right}`;
  }
  return `${left}${right}`;
}

export function romanizeLinesFromTokens(
  lines: LyricLine[],
  tokensPerLine: JpToken[][],
  style: 'singable' | 'macron' = 'singable'
): LyricLine[] {
  if (!looksLikeJapaneseLines(lines)) return lines;

  return lines.map((line, lineIdx) => {
    if (!KANA_RE.test(line.text) && !KANJI_RE.test(line.text)) return line;

    const tokens = tokensPerLine[lineIdx];
    if (!tokens || tokens.length === 0) return line;

    const tokRomajis: {
      start: number;
      end: number;
      romaji: string;
      attach: boolean;
      raw: JpToken;
    }[] = [];

    let textCursor = 0;

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const prev = i > 0 ? tokens[i - 1] : null;
      const next = i + 1 < tokens.length ? tokens[i + 1] : null;

      let start: number;
      if (typeof tok.wordPosition === 'number' && tok.wordPosition > 0) {
        start = tok.wordPosition - 1;
      } else {
        const found = tok.surface ? line.text.indexOf(tok.surface, textCursor) : -1;
        start = found >= 0 ? found : textCursor;
      }
      const end = start + tok.surface.length;
      textCursor = Math.max(textCursor, end);

      if (!tok.surface.trim()) continue;

      const prevNonSpace = tokRomajis.length > 0 ? tokRomajis[tokRomajis.length - 1].raw : null;
      const hadWhitespaceBefore = prev !== null && !prev.surface.trim();
      const romaji = tokenToRomaji(tok, prevNonSpace, next, style);
      const attach = !hadWhitespaceBefore && shouldAttachToPrev(prevNonSpace, tok);

      tokRomajis.push({ start, end, romaji, attach, raw: tok });
    }

    let full = '';
    for (let i = 0; i < tokRomajis.length; i++) {
      const t = tokRomajis[i];
      if (!t.romaji) continue;
      if (i === 0) {
        full = t.romaji;
      } else if (t.attach) {
        full = glueRomaji(full, t.romaji);
      } else {
        full = `${full} ${t.romaji}`;
      }
    }
    full = full.replace(/\u0000/g, '').replace(/\s+/g, ' ').replace(/\s+([,.?!])/g, '$1').trim();

    let romanizedWords: LyricWord[] | undefined;
    if (line.words && line.words.length > 0) {
      const mapped: LyricWord[] = [];
      let cursor = 0;
      const usedTokens = new Set<number>();

      for (const w of line.words) {
        const wText = w.text;
        const pos = line.text.indexOf(wText.trim(), cursor);
        const wStart = pos >= 0 ? pos : cursor;
        const wEnd = wStart + wText.trim().length;
        cursor = Math.max(cursor, wEnd);

        const parts: string[] = [];
        for (let ti = 0; ti < tokRomajis.length; ti++) {
          if (usedTokens.has(ti)) continue;
          const t = tokRomajis[ti];
          const mid = (t.start + t.end) / 2;
          if ((mid >= wStart && mid < wEnd) || (t.start < wEnd && t.end > wStart)) {
            usedTokens.add(ti);
            if (parts.length === 0) parts.push(t.romaji);
            else if (t.attach) parts[parts.length - 1] = glueRomaji(parts[parts.length - 1], t.romaji);
            else parts.push(t.romaji);
          }
        }

        const chunkRomaji = parts.join(' ').trim();
        if (chunkRomaji) {
          mapped.push({ text: `${chunkRomaji} `, startMs: w.startMs, endMs: w.endMs });
        }
      }

      for (let mi = 0; mi < mapped.length; mi++) {
        if (mapped[mi].text.includes('\u0000')) {
          const nextFirst = (mapped[mi + 1]?.text || '').trim();
          const doubled = nextFirst.match(/^ch/i)
            ? 'c'
            : nextFirst.match(/^([bcdfghjklmnpqrstvwxyz])/i)?.[1] || '';
          mapped[mi].text = mapped[mi].text.replace(/\u0000/g, doubled);
        }
      }

      if (mapped.length > 0) {
        mapped[mapped.length - 1].text = mapped[mapped.length - 1].text.trimEnd();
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

// --- Korean Revised Romanization (mirrors src/shared/hangulRomaji.ts) ---

const INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's',
  'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];

const VOWELS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa',
  'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i',
];

const FINALS = [
  '', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l',
  'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't',
];

const SINGLE_LIAISON: Record<number, number> = {
  1: 0, 2: 1, 4: 2, 7: 3, 8: 5, 16: 6, 17: 7,
  19: 9, 20: 10, 22: 12, 23: 14, 24: 15, 25: 16, 26: 17,
};

const DOUBLE_LIAISON: Record<number, [number, number]> = {
  3: [1, 9], 5: [4, 12], 6: [4, 11], 9: [8, 0], 10: [8, 6],
  11: [8, 7], 12: [8, 9], 13: [8, 16], 14: [8, 17], 15: [8, 11], 18: [17, 9],
};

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

function decomposeHangulText(text: string): DecomposedChar[] {
  const out: DecomposedChar[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= HANGUL_BASE && code <= HANGUL_END) {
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

function romanizeHangulPerChar(text: string): string[] {
  const chars = decomposeHangulText(text);

  for (let i = 0; i < chars.length - 1; i++) {
    const curr = chars[i];
    const next = chars[i + 1];
    if (!curr.isHangul || !next.isHangul) continue;

    const jong = curr.jong;
    const nextCho = next.cho;
    if (jong === 0) continue;

    if (nextCho === 11 && jong !== 21) {
      if (jong === 27) {
        curr.jong = 0;
        continue;
      }
      if (DOUBLE_LIAISON[jong]) {
        const [remJong, movedCho] = DOUBLE_LIAISON[jong];
        curr.jong = remJong;
        next.cho = movedCho === 16 && PALATAL_VOWELS.has(next.jung) ? 14 : movedCho;
        continue;
      }
      if (SINGLE_LIAISON[jong] !== undefined) {
        let movedCho = SINGLE_LIAISON[jong];
        if (movedCho === 3 && PALATAL_VOWELS.has(next.jung)) movedCho = 12;
        else if (movedCho === 16 && PALATAL_VOWELS.has(next.jung)) movedCho = 14;
        curr.jong = 0;
        next.cho = movedCho;
        continue;
      }
    }

    if (jong === 27 || jong === 6 || jong === 15) {
      if (nextCho === 0) {
        curr.jong = jong === 6 ? 4 : jong === 15 ? 8 : 0;
        next.cho = 15;
        continue;
      }
      if (nextCho === 3) {
        curr.jong = jong === 6 ? 4 : jong === 15 ? 8 : 0;
        next.cho = 16;
        continue;
      }
      if (nextCho === 12) {
        curr.jong = jong === 6 ? 4 : jong === 15 ? 8 : 0;
        next.cho = 14;
        continue;
      }
      if (nextCho === 7 && jong === 27) {
        curr.jong = 0;
        next.cho = 17;
        continue;
      }
      if (nextCho === 2 && (jong === 6 || jong === 27)) {
        curr.jong = 4;
        continue;
      }
    }

    if (nextCho === 18) {
      if (jong === 1 || jong === 2 || jong === 24) { curr.jong = 0; next.cho = 15; continue; }
      if (jong === 9) { curr.jong = 8; next.cho = 15; continue; }
      if (jong === 7 || jong === 19 || jong === 20 || jong === 25) { curr.jong = 0; next.cho = 16; continue; }
      if (jong === 17 || jong === 26) { curr.jong = 0; next.cho = 17; continue; }
      if (jong === 22 || jong === 23) { curr.jong = 0; next.cho = 14; continue; }
      if (jong === 11) { curr.jong = 8; next.cho = 17; continue; }
    }

    if (jong === 4 && nextCho === 5) {
      curr.jong = 8;
      continue;
    }
    if ((jong === 8 || jong === 15) && nextCho === 2) {
      curr.jong = 8;
      next.cho = 5;
      continue;
    }

    if (nextCho === 2 || nextCho === 6) {
      if (K_FINALS.has(jong)) { curr.jong = 21; continue; }
      if (T_FINALS.has(jong)) { curr.jong = 4; continue; }
      if (P_FINALS.has(jong)) { curr.jong = 16; continue; }
    }

    if (nextCho === 5) {
      if (jong === 21 || jong === 16) { next.cho = 2; continue; }
      if (K_FINALS.has(jong)) { curr.jong = 21; next.cho = 2; continue; }
      if (P_FINALS.has(jong)) { curr.jong = 16; next.cho = 2; continue; }
    }
  }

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

function romanizeKoreanText(text: string): string {
  if (!HANGUL_RE.test(text)) return text;
  return romanizeHangulPerChar(text).join('');
}

export function romanizeKoreanLines(lines: LyricLine[]): LyricLine[] {
  if (!looksLikeKoreanLines(lines)) return lines;

  return lines.map((line) => {
    if (!HANGUL_RE.test(line.text)) return line;

    const charRomaji = romanizeHangulPerChar(line.text);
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

function toJpToken(tok: IpadicFeatures): JpToken {
  return {
    surface: tok.surface_form || '',
    reading: tok.reading || '',
    pos: tok.pos || '',
    posDetail1: tok.pos_detail_1 || '',
    posDetail2: tok.pos_detail_2 || '',
    pronunciation: tok.pronunciation || '',
    wordPosition: tok.word_position,
  };
}

export async function romanizeJapaneseLines(
  lines: LyricLine[],
  style: 'singable' | 'macron' = 'singable'
): Promise<LyricLine[]> {
  let out = lines;

  if (looksLikeJapaneseLines(out)) {
    const tokenizer = await getTokenizer();
    const tokensPerLine = out.map((line) => {
      if (!KANA_RE.test(line.text) && !KANJI_RE.test(line.text)) return [];
      return tokenizer.tokenize(line.text).map(toJpToken);
    });
    out = romanizeLinesFromTokens(out, tokensPerLine, style);
  }

  if (looksLikeKoreanLines(out)) {
    const koConverted = romanizeKoreanLines(out);
    out = out.map((line, idx) => {
      if (!HANGUL_RE.test(line.text)) return line;
      if (!KANA_RE.test(line.text)) return koConverted[idx];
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
