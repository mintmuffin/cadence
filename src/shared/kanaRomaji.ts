import { LyricLine, LyricWord } from '../types';

const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;

function hiraToKata(str: string): string {
  return str.replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

const DIGRAPHS: Record<string, string> = {
  キャ: 'kya', キュ: 'kyu', キョ: 'kyo', ギャ: 'gya', ギュ: 'gyu', ギョ: 'gyo',
  シャ: 'sha', シュ: 'shu', シェ: 'she', ショ: 'sho', ジャ: 'ja', ジュ: 'ju', ジェ: 'je', ジョ: 'jo',
  チャ: 'cha', チュ: 'chu', チェ: 'che', チョ: 'cho', ヂャ: 'ja', ヂュ: 'ju', ヂョ: 'jo',
  ニャ: 'nya', ニュ: 'nyu', ニョ: 'nyo', ヒャ: 'hya', ヒュ: 'hyu', ヒョ: 'hyo',
  ビャ: 'bya', ビュ: 'byu', ビョ: 'byo', ピャ: 'pya', ピュ: 'pyu', ピョ: 'pyo',
  ミャ: 'mya', ミュ: 'myu', ミョ: 'myo', リャ: 'rya', リュ: 'ryu', リョ: 'ryo',
  ファ: 'fa', フィ: 'fi', フェ: 'fe', フォ: 'fo', フュ: 'fyu',
  ヴァ: 'va', ヴィ: 'vi', ヴェ: 've', ヴォ: 'vo', ヴュ: 'vyu',
  ティ: 'ti', トゥ: 'tu', ディ: 'di', ドゥ: 'du', テュ: 'tyu', デュ: 'dyu',
  ウィ: 'wi', ウェ: 'we', ウォ: 'wo',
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
  ワ: 'wa', ヰ: 'wi', ヱ: 'we', ヲ: 'o', ン: 'n', ヴ: 'vu',
  ァ: 'a', ィ: 'i', ゥ: 'u', ェ: 'e', ォ: 'o',
  ャ: 'ya', ュ: 'yu', ョ: 'yo', ヮ: 'wa',
  '、': ', ', '。': '. ', '！': '!', '？': '?', '・': ' ',
};

function kanaToRomajiChunk(input: string, style: 'singable' | 'macron'): string {
  const kata = hiraToKata(input);
  let out = '';
  for (let i = 0; i < kata.length; i++) {
    const ch = kata[i];
    if (ch === 'ッ' && i + 1 < kata.length) {
      const next = DIGRAPHS[kata.slice(i + 1, i + 3)] || MONOGRAPHS[kata[i + 1]] || '';
      if (next && /^[bcdfghjklmpqrstvwxyz]/i.test(next)) {
        out += next[0] === 'c' && next[1] === 'h' ? 't' : next[0];
        continue;
      }
    }
    if (ch === 'ー' && out.length > 0) {
      const prev = out[out.length - 1];
      if (/[aeiou]/.test(prev)) {
        out += prev;
        continue;
      }
    }
    const two = kata.slice(i, i + 2);
    if (DIGRAPHS[two]) {
      out += DIGRAPHS[two];
      i++;
      continue;
    }
    if (MONOGRAPHS[ch] !== undefined) {
      out += MONOGRAPHS[ch];
      continue;
    }
    out += input[i];
  }

  if (style === 'macron') {
    return out
      .replace(/ou/g, 'ō')
      .replace(/oo/g, 'ō')
      .replace(/uu/g, 'ū');
  }
  return out;
}

/**
 * Lightweight zero-dependency offline kana-to-romaji converter for mobile
 * (avoids bundling the 17 MB kuromoji kanji dictionary in the base APK).
 */
export function romanizeJapaneseKanaLines(
  lines: LyricLine[],
  style: 'singable' | 'macron' = 'singable'
): LyricLine[] {
  if (!lines.some((l) => KANA_RE.test(l.text))) return lines;
  return lines.map((line) => {
    if (!KANA_RE.test(line.text)) return line;
    const rom = kanaToRomajiChunk(line.text, style).replace(/\s+/g, ' ').trim();
    const romWords: LyricWord[] | undefined = line.words?.map((w) => ({
      ...w,
      text: KANA_RE.test(w.text) ? kanaToRomajiChunk(w.text, style) : w.text,
    }));
    return {
      ...line,
      romanization: rom || line.romanization,
      romanizedWords: romWords,
    };
  });
}
