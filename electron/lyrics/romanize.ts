import path from 'path';
import fs from 'fs';
import type { Tokenizer, IpadicFeatures } from 'kuromoji';
import { LyricLine, LyricWord } from './types';
import { resolveUnpackedAppPath } from '../paths';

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

const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
const JP_CHAR_RE = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]/;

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
  'こんにちは': 'konnichiwa',
  'こんにちわ': 'konnichiwa',
  'こんばんは': 'konbanwa',
  'こんばんわ': 'konbanwa',
  'では': 'dewa',
  'それでは': 'soredewa',
  'または': 'matawa',
  'あるいは': 'aruiwa',
  'もしくは': 'moshikuwa',
  'とは': 'towa',
  'には': 'niwa',
  'からは': 'karawa',
  'までは': 'madewa',
  'としては': 'toshitewa',
  'やっぱり': 'yappari',
  'やはり': 'yahari',
};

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

    // Sokuon (small tsu): double next consonant (ch -> cch)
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

function tokenToRomaji(
  tok: IpadicFeatures,
  prevTok: IpadicFeatures | null,
  nextTok: IpadicFeatures | null,
  style: 'singable' | 'macron'
): string {
  const surface = tok.surface_form || '';
  if (!surface.trim()) return surface;

  // Map Japanese fullwidth punctuation cleanly to ASCII punctuation
  if (PUNCT_MAP[surface]) return PUNCT_MAP[surface];

  // Keep pure ASCII/Latin words untouched
  if (!JP_CHAR_RE.test(surface)) {
    return surface;
  }

  // Fixed dictionary overrides where `は` is always read `wa`
  if (FIXED_EXPRESSIONS[surface]) {
    const val = FIXED_EXPRESSIONS[surface];
    return style === 'macron' ? applyMacrons(val) : val;
  }

  // Song-lyrics fix: standalone `君` is almost always `kimi` ("you"), only `kun` as a name suffix!
  if (surface === '君') {
    const isNameSuffix =
      prevTok !== null &&
      prevTok.surface_form.trim() !== '' &&
      prevTok.pos === '名詞' &&
      (prevTok.pos_detail_1 === '固有名詞' || prevTok.pos_detail_2 === '人名');
    if (!isNameSuffix) return 'kimi';
  }

  // Smart grammatical particle handling!
  if (tok.pos === '助詞') {
    if (surface === 'は') return 'wa';
    if (surface === 'へ') return 'e';
    if (surface === 'を') return 'o';
    if (surface === 'っ') return '';
  }

  // Standalone conversational `は` / `へ` / `を` even if mis-tagged at edge of phrase
  if (surface === 'を') return 'o';
  if (surface === 'は' && tok.pronunciation === 'ワ') return 'wa';
  if (surface === 'へ' && tok.pronunciation === 'エ') return 'e';

  // Common verb/clause-end particle combo (`ではない`, `じゃない`, `とは`, `には`, `それは`, etc.)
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
      // Only treat as `ha` if next/context looks like noun tooth/leaf — otherwise topic marker `wa`!
      if (tok.pos === '助詞' || tok.pos_detail_1 === '係助詞') return 'wa';
    }
  }

  // Handle `は` right after `ん` / `で` / `に` / `と` / `じゃ` / `て` / `も` / `から` / `まで`
  if (
    surface === 'は' &&
    prevTok &&
    ['で', 'に', 'と', 'じゃ', 'て', 'も', 'から', 'まで', 'より', 'だけ', 'って', 'なら', 'ほど'].includes(
      prevTok.surface_form
    )
  ) {
    return 'wa';
  }

  // Avoid `んは` -> `nha` edge cases in greetings
  if (surface === 'は' && prevTok?.surface_form === 'こんばん') return 'wa';
  if (surface === 'は' && prevTok?.surface_form === 'こんにち') return 'wa';

  // Use IPADIC reading (preserves singable `ou`/`ei`!) with surface fallback
  let kana = tok.reading || tok.pronunciation || surface;
  // If kuromoji tagged a particle reading as `ハ`/`ヘ`/`ヲ` despite pronunciation `ワ`/`エ`/`オ`:
  if (tok.pronunciation === 'ワ' && kana === 'ハ') kana = 'ワ';
  if (tok.pronunciation === 'エ' && kana === 'ヘ') kana = 'エ';
  if (tok.pronunciation === 'オ' && kana === 'ヲ') kana = 'オ';

  // Context fix for trailing `っ` (sokuon): mark with placeholder `~` so glueRomaji doubles the next consonant!
  const endsWithSokuon = /[っッ]$/.test(kana) && nextTok !== null && nextTok.surface_form.trim() !== '';
  const bodyKana = endsWithSokuon ? kana.slice(0, -1) : kana;
  if (kana === 'ッ' && !nextTok) return "'";

  const converted = katakanaToHepburn(bodyKana, style);
  return endsWithSokuon ? `${converted}\u0000` : converted;
}

/**
 * Decides whether to glue the current token to the previous token (e.g., verb stem + conjugation suffix)
 * vs putting a readable space between words.
 */
function shouldAttachToPrev(prev: IpadicFeatures | null, curr: IpadicFeatures): boolean {
  if (!prev) return true;
  if (!prev.surface_form.trim() || !curr.surface_form.trim()) return true;
  // Glue punctuation to previous word
  if (/^[、。！？.,!?;:）)」』…〜～・]+$/.test(curr.surface_form)) return true;
  // Never glue after opening quotes/parens
  if (/^[（「『(]+$/.test(prev.surface_form)) return true;
  // Glue inflectional suffixes, auxiliary verbs, and verb-joining `て/って` — keep `けど/なのに/から/な/に` spaced!
  if (curr.pos === '助動詞') {
    if (curr.surface_form === 'な' && prev.pos === '名詞') return false;
    return true;
  }
  if (curr.pos_detail_1 === '接尾' || curr.pos === '接尾辞') return true;
  if (curr.pos === '動詞' && curr.pos_detail_1 === '非自立') return true;
  if (curr.pos === '形容詞' && curr.pos_detail_1 === '非自立') return true;
  if (
    curr.pos === '助詞' &&
    (curr.surface_form === 'って' ||
      curr.surface_form === 'て' ||
      (curr.surface_form === 'で' && prev.pos === '動詞') ||
      curr.surface_form === 'ちゃ' ||
      curr.surface_form === 'ちゃう' ||
      curr.surface_form === 'じゃう')
  ) {
    return true;
  }
  // Keep standalone `に` / `な` / `の` / `けど` / `から` / `ので` spaced for easier lyric reading
  if (prev.pos === '名詞' && prev.pos_detail_1 === '形容動詞語幹' && curr.surface_form === 'な') return false;
  if (prev.surface_form === '本当' && curr.surface_form === 'に') return false;
  // Glue across trailing sokuon (`走っ` + `て` -> `hashitte`, `いっ` + `ちゃう` -> `icchau`)
  if (/[っッ]$/.test(prev.surface_form)) return true;
  // Glue prefix (`お`, `ご`, `不`, `無`) to next word
  if (prev.pos === '接頭詞' || prev.pos_detail_1 === '接頭') return true;
  // Glue small tsu / sokuon / vowel bar
  if (/^[っッー]+$/.test(curr.surface_form)) return true;
  if (/^[っッ]+$/.test(prev.surface_form)) return true;
  // Glue adjacent Latin characters if kuromoji split them awkwardly
  if (!JP_CHAR_RE.test(prev.surface_form) && !JP_CHAR_RE.test(curr.surface_form)) return true;
  // Attach `こん` + `ばんは` / `にちは`
  if (prev.surface_form === 'こん' || prev.surface_form === 'こんにち' || prev.surface_form === 'こんばん') return true;
  // Glue common kanji compound nouns if both are single-char noun parts? Keep readable spacing instead.
  return false;
}

/**
 * Joins two romaji chunks smoothly, resolving cross-boundary sokuon (\u0000) and n'.
 */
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

export async function romanizeJapaneseLines(
  lines: LyricLine[],
  style: 'singable' | 'macron' = 'singable'
): Promise<LyricLine[]> {
  if (!looksLikeJapaneseLines(lines)) return lines;
  const tokenizer = await getTokenizer();

  return lines.map((line) => {
    if (!KANA_RE.test(line.text) && !/[\u4e00-\u9faf]/.test(line.text)) return line;

    const tokens = tokenizer.tokenize(line.text);
    const tokRomajis: {
      start: number;
      end: number;
      romaji: string;
      attach: boolean;
      raw: IpadicFeatures;
    }[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const prev = i > 0 ? tokens[i - 1] : null;
      const next = i + 1 < tokens.length ? tokens[i + 1] : null;
      const start = Math.max(0, (tok.word_position || 1) - 1);
      const end = start + tok.surface_form.length;

      // Skip pure whitespace tokens (mark next token as spaced!)
      if (!tok.surface_form.trim()) continue;

      const prevNonSpace = tokRomajis.length > 0 ? tokRomajis[tokRomajis.length - 1].raw : null;
      const hadWhitespaceBefore = prev !== null && !prev.surface_form.trim();
      const romaji = tokenToRomaji(tok, prevNonSpace, next, style);
      const attach = !hadWhitespaceBefore && shouldAttachToPrev(prevNonSpace, tok);

      tokRomajis.push({ start, end, romaji, attach, raw: tok });
    }

    // Build full line romanization string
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

    // Build optional word-synced romanizedWords array aligned to original `line.words` timestamps!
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
          const trailingSpace = /\s+$/.test(wText) || mapped.length >= 0 ? ' ' : '';
          mapped.push({ text: chunkRomaji + trailingSpace, startMs: w.startMs, endMs: w.endMs });
        }
      }
      // Resolve cross-word sokuon markers (`困っ` + `た` -> `komat ` + `ta` instead of `koma ` + `ta`!)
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
        // Trim trailing space on final word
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
