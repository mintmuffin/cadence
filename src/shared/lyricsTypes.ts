export type LyricsProviderId =
  | 'lrclib'
  | 'lyricsplus'
  | 'betterlyrics'
  | 'lrcred'
  | 'zarz'
  | 'applemusic'
  | 'netease';

export type LyricSyncKind = 'word' | 'line' | 'plain';

export interface LyricWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LyricLine {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  words?: LyricWord[];
  translation?: string;
  romanization?: string;
  romanizedWords?: LyricWord[];
  isBackground?: boolean;
}

export interface LyricDoc {
  provider: LyricsProviderId | 'local' | 'ultrastar' | 'midi' | 'manual';
  syncKind: LyricSyncKind;
  offsetMs: number;
  title?: string;
  artist?: string;
  lines: LyricLine[];
  raw?: string;
  fetchedAt?: number;
}

export interface LyricCandidate {
  id: string;
  provider: LyricsProviderId;
  providerLabel: string;
  syncKind: LyricSyncKind;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  artworkUrl?: string;
  doc: LyricDoc;
}

export interface ProviderSearchResult {
  provider: LyricsProviderId;
  label: string;
  status: 'ok' | 'empty' | 'error';
  message?: string;
  candidates: LyricCandidate[];
  elapsedMs: number;
}

export interface LyricsProviderConfig {
  enabled: Record<LyricsProviderId, boolean>;
  priority: LyricsProviderId[];
  betterLyricsUrl: string;
  lrcRedUrl: string;
  zarzUrl: string;
  lyricsPlusMirrors: string[];
  appleMusicBearerToken: string;
  appleMusicMediaUserToken: string;
  appleMusicStorefront: string;
}

export const DEFAULT_LYRICS_CONFIG: LyricsProviderConfig = {
  enabled: {
    lrclib: true,
    lyricsplus: true,
    betterlyrics: true,
    lrcred: true,
    zarz: true,
    applemusic: true,
    netease: true,
  },
  priority: ['lyricsplus', 'applemusic', 'lrcred', 'zarz', 'betterlyrics', 'netease', 'lrclib'],
  betterLyricsUrl: 'https://lyrics-api.boidu.dev',
  lrcRedUrl: 'https://lrc.red',
  zarzUrl: 'https://api.zarz.moe',
  lyricsPlusMirrors: [
    'https://lyricsplus.binimum.org',
    'https://lyricsplus.atomix.one',
    'https://lyricsplus-seven.vercel.app',
    'https://lyricsplus.prjktla.workers.dev',
  ],
  appleMusicBearerToken: '',
  appleMusicMediaUserToken: '',
  appleMusicStorefront: 'us',
};
