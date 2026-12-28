import { nativeFetch, SimpleResponse } from './capacitorHttp';
import {
  DEFAULT_LYRICS_CONFIG,
  LyricCandidate,
  LyricDoc,
  LyricsProviderConfig,
  LyricsProviderId,
  ProviderSearchResult,
} from './lyricsTypes';
import {
  parseLrc,
  parseLyricsPlusV2,
  parseNetEaseYrc,
  parsePlainLyrics,
  parseTimeToMs,
  parseTtml,
} from './lyricsParsers';

export interface SearchQuery {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  isrc?: string;
  providers?: LyricsProviderId[];
}

const USER_AGENT = 'CadenceKaraoke/0.1.0 (https://github.com/mintmuffin/cadence)';

const PROVIDER_LABELS: Record<LyricsProviderId, string> = {
  lyricsplus: 'LyricsPlus',
  applemusic: 'Apple Music',
  lrcred: 'lrc.red',
  zarz: 'Zarz-LRC',
  betterlyrics: 'BetterLyrics',
  netease: 'NetEase',
  lrclib: 'LRCLIB',
};

function norm(s?: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/\([^)]*(feat|ft|official|lyric|video|remaster|instrumental|karaoke)[^)]*\)/gi, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]+/g, ' ')
    .trim();
}

async function fetchWithTimeout(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  timeoutMs = 8500
): Promise<SimpleResponse> {
  return nativeFetch(url, {
    method: init.method,
    body: init.body,
    timeoutMs,
    headers: {
      'User-Agent': USER_AGENT,
      ...(init.headers || {}),
    },
  });
}

interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
}

async function lookupItunesTracks(title: string, artist: string): Promise<ItunesTrack[]> {
  const term = `${artist} ${title}`.trim();
  if (!term) return [];
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=6`;
  const res = await fetchWithTimeout(url, {}, 6000);
  if (!res.ok) return [];
  const json: any = await res.json();
  return Array.isArray(json?.results) ? json.results : [];
}

function upgradeArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  return url.replace('100x100bb', '600x600bb');
}

export async function searchMetadataArtwork(title: string, artist: string): Promise<string | null> {
  try {
    const tracks = await lookupItunesTracks(title, artist);
    const best = tracks[0];
    return upgradeArtwork(best?.artworkUrl100) ?? null;
  } catch {
    return null;
  }
}

async function searchLrclib(q: SearchQuery): Promise<LyricCandidate[]> {
  const term = `${q.artist} ${q.title}`.trim();
  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(term)}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows: any[] = await res.json();
  if (!Array.isArray(rows)) return [];

  const candidates: LyricCandidate[] = [];
  for (const row of rows.slice(0, 8)) {
    const synced = row.syncedLyrics;
    const plain = row.plainLyrics;
    if (!synced && !plain) continue;
    const doc = synced ? parseLrc(synced, 'lrclib') : parsePlainLyrics(plain, 'lrclib');
    doc.title = row.trackName;
    doc.artist = row.artistName;
    candidates.push({
      id: `lrclib-${row.id}`,
      provider: 'lrclib',
      providerLabel: PROVIDER_LABELS.lrclib,
      syncKind: doc.syncKind,
      title: row.trackName || q.title,
      artist: row.artistName || q.artist,
      album: row.albumName,
      durationSec: typeof row.duration === 'number' ? Math.round(row.duration) : undefined,
      doc,
    });
  }
  return candidates;
}

async function fetchLyricsPlus(
  q: SearchQuery,
  config: LyricsProviderConfig,
  sourceFilter: string,
  providerId: LyricsProviderId,
  providerLabel: string
): Promise<LyricCandidate[]> {
  const params = new URLSearchParams();
  if (q.title) params.set('title', q.title);
  if (q.artist) params.set('artist', q.artist);
  if (q.album) params.set('album', q.album);
  if (q.durationSec && q.durationSec > 0) params.set('duration', String(Math.round(q.durationSec)));
  params.set('source', sourceFilter);

  const mirrors = config.lyricsPlusMirrors.length > 0
    ? config.lyricsPlusMirrors
    : DEFAULT_LYRICS_CONFIG.lyricsPlusMirrors;

  let lastErr = '';
  for (const base of mirrors) {
    const cleanBase = base.replace(/\/+$/, '');
    try {
      const res = await fetchWithTimeout(`${cleanBase}/v2/lyrics/get?${params.toString()}`, {}, 6500);
      if (res.ok) {
        const data: any = await res.json();
        const doc = parseLyricsPlusV2(data, providerId);
        if (doc && doc.lines.length > 0) {
          doc.title = data?.metadata?.title || q.title;
          doc.artist = data?.metadata?.artist || q.artist;
          return [
            {
              id: `${providerId}-v2-${cleanBase}`,
              provider: providerId,
              providerLabel,
              syncKind: doc.syncKind,
              title: data?.metadata?.title || q.title,
              artist: data?.metadata?.artist || q.artist,
              album: data?.metadata?.album || q.album,
              durationSec: q.durationSec,
              doc,
            },
          ];
        }
      }
      // Also try /v1/ttml/get for rich Apple Music syllable XML
      const ttmlRes = await fetchWithTimeout(`${cleanBase}/v1/ttml/get?${params.toString()}`, {}, 6500);
      if (ttmlRes.ok) {
        const body = await ttmlRes.text();
        if (body.includes('<p ') || body.includes('<p>')) {
          const doc = parseTtml(body, providerId);
          if (doc.lines.length > 0) {
            return [
              {
                id: `${providerId}-ttml-${cleanBase}`,
                provider: providerId,
                providerLabel,
                syncKind: doc.syncKind,
                title: q.title,
                artist: q.artist,
                album: q.album,
                durationSec: q.durationSec,
                doc,
              },
            ];
          }
        }
      }
      lastErr = `HTTP ${res.status} on ${cleanBase}`;
    } catch (e: any) {
      lastErr = e?.message || `Failed on ${cleanBase}`;
    }
  }
  if (lastErr) throw new Error(lastErr);
  return [];
}

async function searchBetterLyrics(q: SearchQuery, config: LyricsProviderConfig): Promise<LyricCandidate[]> {
  const base = (config.betterLyricsUrl || DEFAULT_LYRICS_CONFIG.betterLyricsUrl).replace(/\/+$/, '');
  const params = new URLSearchParams({ a: q.artist, s: q.title });
  if (q.album) params.set('al', q.album);
  if (q.durationSec) params.set('d', String(Math.round(q.durationSec)));

  const urls = [
    `${base}/getLyrics?${params.toString()}`,
    `${base}/get?${params.toString()}`,
  ];

  let lastErr = '';
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json, text/xml, text/plain' } });
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      const text = await res.text();
      if (!text.trim()) continue;
      let doc = null;
      try {
        const json = JSON.parse(text);
        if (typeof json.ttml === 'string' && json.ttml.includes('<p')) {
          doc = parseTtml(json.ttml, 'betterlyrics');
        } else if (typeof json.syncedLyrics === 'string') {
          doc = parseLrc(json.syncedLyrics, 'betterlyrics');
        } else if (typeof json.lyrics === 'string') {
          doc = json.lyrics.includes('<p')
            ? parseTtml(json.lyrics, 'betterlyrics')
            : json.lyrics.includes('[')
              ? parseLrc(json.lyrics, 'betterlyrics')
              : parsePlainLyrics(json.lyrics, 'betterlyrics');
        }
      } catch {
        doc = text.includes('<p')
          ? parseTtml(text, 'betterlyrics')
          : text.includes('[')
            ? parseLrc(text, 'betterlyrics')
            : parsePlainLyrics(text, 'betterlyrics');
      }
      if (doc && doc.lines.length > 0) {
        return [
          {
            id: `betterlyrics-${Date.now()}`,
            provider: 'betterlyrics',
            providerLabel: PROVIDER_LABELS.betterlyrics,
            syncKind: doc.syncKind,
            title: q.title,
            artist: q.artist,
            album: q.album,
            durationSec: q.durationSec,
            doc,
          },
        ];
      }
    } catch (e: any) {
      lastErr = e?.message || 'Request failed';
    }
  }
  if (lastErr) throw new Error(lastErr);
  return [];
}

async function searchLrcRed(q: SearchQuery, config: LyricsProviderConfig): Promise<LyricCandidate[]> {
  const base = (config.lrcRedUrl || DEFAULT_LYRICS_CONFIG.lrcRedUrl).replace(/\/+$/, '');
  const candidates: LyricCandidate[] = [];

  // 1) Direct ISRC TTML lookup if known
  if (q.isrc) {
    try {
      const r = await fetchWithTimeout(`${base}/s/${encodeURIComponent(q.isrc.trim())}.ttml`);
      if (r.ok) {
        const xml = await r.text();
        if (xml.includes('<p')) {
          const doc = parseTtml(xml, 'lrcred');
          if (doc.lines.length > 0) {
            candidates.push({
              id: `lrcred-isrc-${q.isrc}`,
              provider: 'lrcred',
              providerLabel: PROVIDER_LABELS.lrcred,
              syncKind: doc.syncKind,
              title: q.title,
              artist: q.artist,
              album: q.album,
              durationSec: q.durationSec,
              doc,
            });
            return candidates;
          }
        }
      }
    } catch {
      // Fall through to search endpoint
    }
  }

  // 2) Metadata search (lrc.red uses /search.json returning { hits: [...] })
  const keyword = `${q.title} ${q.artist}`.trim();
  const searchUrls = [
    `${base}/search.json?q=${encodeURIComponent(keyword)}`,
    `${base}/api/search?q=${encodeURIComponent(keyword)}`,
  ];

  let lastErr = '';
  for (const url of searchUrls) {
    try {
      const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json, text/xml, text/plain' } });
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      const raw = await res.text();
      if (raw.includes('<tt') || raw.includes('<p ')) {
        const doc = parseTtml(raw, 'lrcred');
        if (doc.lines.length > 0) {
          return [
            {
              id: `lrcred-direct`,
              provider: 'lrcred',
              providerLabel: PROVIDER_LABELS.lrcred,
              syncKind: doc.syncKind,
              title: q.title,
              artist: q.artist,
              doc,
            },
          ];
        }
      }
      const json = JSON.parse(raw);
      const list: any[] = Array.isArray(json)
        ? json
        : Array.isArray(json?.hits)
          ? json.hits
          : Array.isArray(json?.results)
            ? json.results
            : Array.isArray(json?.data)
              ? json.data
              : [];

      const qTitle = norm(q.title);
      const qArtist = norm(q.artist);
      const scored = list
        .slice(0, 12)
        .map((item) => {
          const t = norm(item.title || item.name || item.trackName);
          const a = norm(item.artist || item.artistName);
          const dur = Number(item.duration || item.durationSec || 0);
          const durDiff = q.durationSec && dur ? Math.abs(dur - q.durationSec) : 0;
          let score = 0;
          if (t && qTitle && (t.includes(qTitle) || qTitle.includes(t))) score += 4;
          if (a && qArtist && (a.includes(qArtist) || qArtist.includes(a))) score += 3;
          if (durDiff <= 3) score += 2;
          return { item, score };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 4);

      for (const { item } of scored) {
        let ttml = item.ttml || item.lyrics || '';
        const isrc = item.isrc;
        if (!ttml && isrc) {
          const r2 = await fetchWithTimeout(`${base}/s/${encodeURIComponent(isrc)}.ttml`);
          if (r2.ok) ttml = await r2.text();
        }
        if (typeof ttml === 'string' && ttml.trim()) {
          const doc = ttml.includes('<p') ? parseTtml(ttml, 'lrcred') : parseLrc(ttml, 'lrcred');
          if (doc.lines.length > 0) {
            candidates.push({
              id: `lrcred-${isrc || candidates.length}`,
              provider: 'lrcred',
              providerLabel: PROVIDER_LABELS.lrcred,
              syncKind: doc.syncKind,
              title: item.title || item.name || q.title,
              artist: item.artist || item.artistName || q.artist,
              album: item.album,
              durationSec: Number(item.duration || 0) || undefined,
              artworkUrl: item.cover,
              doc,
            });
          }
        }
      }
      if (candidates.length > 0) return candidates;
    } catch (e: any) {
      lastErr = e?.message || 'Request failed';
    }
  }
  if (lastErr && candidates.length === 0) throw new Error(lastErr);
  return candidates;
}

async function searchZarz(q: SearchQuery, config: LyricsProviderConfig): Promise<LyricCandidate[]> {
  const base = (config.zarzUrl || DEFAULT_LYRICS_CONFIG.zarzUrl).replace(/\/+$/, '');
  const tracks = await lookupItunesTracks(q.title, q.artist);
  if (tracks.length === 0) return [];

  const qTitle = norm(q.title);
  const qArtist = norm(q.artist);
  const ranked = [...tracks]
    .sort((a, b) => {
      const sa =
        (norm(a.trackName).includes(qTitle) ? 3 : 0) +
        (norm(a.artistName).includes(qArtist) ? 2 : 0) -
        (q.durationSec && a.trackTimeMillis ? Math.abs(a.trackTimeMillis / 1000 - q.durationSec) / 20 : 0);
      const sb =
        (norm(b.trackName).includes(qTitle) ? 3 : 0) +
        (norm(b.artistName).includes(qArtist) ? 2 : 0) -
        (q.durationSec && b.trackTimeMillis ? Math.abs(b.trackTimeMillis / 1000 - q.durationSec) / 20 : 0);
      return sb - sa;
    })
    .slice(0, 3);

  let lastErr = '';
  for (const track of ranked) {
    try {
      const res = await fetchWithTimeout(`${base}/apple-music/lyrics?id=${track.trackId}&v=1`);
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      const json: any = await res.json();
      const ttml = json?.ttmlContent || json?.data?.ttmlContent || json?.ttml;
      if (typeof ttml === 'string' && ttml.includes('<p')) {
        const doc = parseTtml(ttml, 'zarz');
        if (doc.lines.length > 0) {
          return [
            {
              id: `zarz-${track.trackId}`,
              provider: 'zarz',
              providerLabel: PROVIDER_LABELS.zarz,
              syncKind: doc.syncKind,
              title: track.trackName,
              artist: track.artistName,
              album: track.collectionName,
              durationSec: track.trackTimeMillis ? Math.round(track.trackTimeMillis / 1000) : undefined,
              artworkUrl: upgradeArtwork(track.artworkUrl100),
              doc,
            },
          ];
        }
      }
    } catch (e: any) {
      lastErr = e?.message || 'Request failed';
    }
  }
  if (lastErr) throw new Error(lastErr);
  return [];
}

async function searchAppleMusic(q: SearchQuery, config: LyricsProviderConfig): Promise<LyricCandidate[]> {
  // Direct official Apple Music API if user configured personal tokens
  if (config.appleMusicBearerToken.trim()) {
    const tracks = await lookupItunesTracks(q.title, q.artist);
    const best = tracks[0];
    if (best) {
      const storefront = config.appleMusicStorefront || 'us';
      const url = `https://amp-api.music.apple.com/v1/catalog/${encodeURIComponent(storefront)}/songs/${best.trackId}/syllable-lyrics`;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${config.appleMusicBearerToken.trim()}`,
        Origin: 'https://music.apple.com',
        Referer: 'https://music.apple.com/',
      };
      if (config.appleMusicMediaUserToken.trim()) {
        headers['Media-User-Token'] = config.appleMusicMediaUserToken.trim();
      }
      const res = await fetchWithTimeout(url, { headers });
      if (res.ok) {
        const json: any = await res.json();
        const ttml = json?.data?.[0]?.attributes?.ttml;
        if (typeof ttml === 'string') {
          const doc = parseTtml(ttml, 'applemusic');
          if (doc.lines.length > 0) {
            return [
              {
                id: `applemusic-direct-${best.trackId}`,
                provider: 'applemusic',
                providerLabel: 'Apple Music (Direct)',
                syncKind: doc.syncKind,
                title: best.trackName,
                artist: best.artistName,
                album: best.collectionName,
                durationSec: best.trackTimeMillis ? Math.round(best.trackTimeMillis / 1000) : undefined,
                artworkUrl: upgradeArtwork(best.artworkUrl100),
                doc,
              },
            ];
          }
        }
      }
    }
  }

  // Zero-config fallback: pull Apple Music syllable lyrics through LyricsPlus (source=apple)
  return fetchLyricsPlus(q, config, 'apple', 'applemusic', 'Apple Music');
}

/**
 * Matches NetEase `tlyric` LRC rows to `doc.lines` using nearest-timestamp lookup
 * (tolerance 650 ms) so boundary rounding never drops valid translations.
 */
function attachTranslationsFromLrc(doc: LyricDoc, translationRaw?: string): void {
  if (!translationRaw || !translationRaw.trim()) return;
  const entries: { timeMs: number; text: string; used: boolean }[] = [];
  const tagRe = /\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]/g;
  for (const row of translationRaw.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let m: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(row)) !== null) {
      timestamps.push(parseTimeToMs(m[1]));
    }
    if (timestamps.length === 0) continue;
    const text = row.replace(tagRe, '').trim();
    if (!text || text === '//') continue;
    for (const timeMs of timestamps) {
      entries.push({ timeMs, text, used: false });
    }
  }
  if (entries.length === 0) return;

  // Mark entries already consumed by parseLrc/parseNetEaseYrc so neighbors never duplicate them
  for (const line of doc.lines) {
    const existing = line.translation?.trim();
    if (!existing || existing === '//') continue;
    const matchIdx = entries.findIndex(
      (e) => !e.used && e.text === existing && Math.abs(e.timeMs - line.startMs) <= 650
    );
    if (matchIdx >= 0) entries[matchIdx].used = true;
  }

  for (const line of doc.lines) {
    if (line.translation && line.translation.trim() && line.translation.trim() !== '//') continue;
    let bestIdx = -1;
    let bestDiff = 651;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].used) continue;
      const diff = Math.abs(entries[i].timeMs - line.startMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      entries[bestIdx].used = true;
      line.translation = entries[bestIdx].text;
    } else if (line.translation && line.translation.trim() === '//') {
      line.translation = undefined;
    }
  }
}

async function searchNetEase(q: SearchQuery): Promise<LyricCandidate[]> {
  const term = `${q.artist} ${q.title}`.trim();
  const searchUrl = `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(term)}&type=1&limit=8`;
  const res = await fetchWithTimeout(searchUrl, {
    headers: {
      Referer: 'https://music.163.com/',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: any = await res.json();
  let songs: any[] = data?.result?.songs;
  if (!Array.isArray(songs) || songs.length === 0) {
    // Fallback to legacy unencrypted endpoint
    const r2 = await fetchWithTimeout(
      `https://music.163.com/api/search/get?s=${encodeURIComponent(term)}&type=1&limit=6`,
      { headers: { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' } }
    );
    if (r2.ok) {
      const d2: any = await r2.json();
      songs = d2?.result?.songs;
    }
  }
  if (!Array.isArray(songs) || songs.length === 0) return [];

  const getDurMs = (s: any) => Number(s.dt || s.duration || 0);
  const sorted = [...songs]
    .sort((a, b) => {
      const da = q.durationSec && getDurMs(a) ? Math.abs(getDurMs(a) / 1000 - q.durationSec) : 0;
      const db = q.durationSec && getDurMs(b) ? Math.abs(getDurMs(b) / 1000 - q.durationSec) : 0;
      return da - db;
    })
    .slice(0, 4);

  const candidates: LyricCandidate[] = [];
  for (const song of sorted) {
    try {
      const lyrRes = await fetchWithTimeout(
        `https://music.163.com/api/song/lyric?id=${song.id}&yv=-1&lv=-1&tv=-1`,
        { headers: { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' } },
        6000
      );
      if (!lyrRes.ok) continue;
      const lyr: any = await lyrRes.json();
      const yrcRaw = lyr?.yrc?.lyric;
      const lrcRaw = lyr?.lrc?.lyric;
      const tRaw = lyr?.tlyric?.lyric;
      if (!yrcRaw && !lrcRaw) continue;

      let doc = yrcRaw ? parseNetEaseYrc(yrcRaw, tRaw) : parseLrc(lrcRaw, 'netease', tRaw);
      if (doc.lines.length === 0 && lrcRaw) {
        doc = parseLrc(lrcRaw, 'netease', tRaw);
      }
      if (doc.lines.length === 0) continue;
      attachTranslationsFromLrc(doc, tRaw);

      const arList = song.ar || song.artists;
      const artists = Array.isArray(arList) ? arList.map((a: any) => a.name).join(', ') : q.artist;
      doc.title = song.name || q.title;
      doc.artist = artists;

      candidates.push({
        id: `netease-${song.id}`,
        provider: 'netease',
        providerLabel: PROVIDER_LABELS.netease,
        syncKind: doc.syncKind,
        title: song.name || q.title,
        artist: artists,
        album: song.al?.name || song.album?.name,
        durationSec: getDurMs(song) ? Math.round(getDurMs(song) / 1000) : undefined,
        artworkUrl: song.al?.picUrl || song.album?.picUrl,
        doc,
      });
    } catch {
      // Skip individual failed song lookup
    }
  }
  return candidates;
}

export async function searchAllLyricsProviders(
  query: SearchQuery,
  config: LyricsProviderConfig
): Promise<ProviderSearchResult[]> {
  const ordered = (query.providers && query.providers.length > 0
    ? query.providers
    : config.priority
  ).filter((p) => config.enabled[p] !== false);

  const tasks = ordered.map(async (provider): Promise<ProviderSearchResult> => {
    const start = Date.now();
    const label = PROVIDER_LABELS[provider];
    try {
      let candidates: LyricCandidate[] = [];
      switch (provider) {
        case 'lrclib':
          candidates = await searchLrclib(query);
          break;
        case 'lyricsplus':
          candidates = await fetchLyricsPlus(
            query,
            config,
            'apple,lyricsplus,musixmatch,spotify',
            'lyricsplus',
            PROVIDER_LABELS.lyricsplus
          );
          break;
        case 'betterlyrics':
          candidates = await searchBetterLyrics(query, config);
          break;
        case 'lrcred':
          candidates = await searchLrcRed(query, config);
          break;
        case 'zarz':
          candidates = await searchZarz(query, config);
          break;
        case 'applemusic':
          candidates = await searchAppleMusic(query, config);
          break;
        case 'netease':
          candidates = await searchNetEase(query);
          break;
      }
      return {
        provider,
        label,
        status: candidates.length > 0 ? 'ok' : 'empty',
        candidates,
        elapsedMs: Date.now() - start,
      };
    } catch (err: any) {
      return {
        provider,
        label,
        status: 'error',
        message: err?.name === 'AbortError' ? 'Timed out' : String(err?.message || err),
        candidates: [],
        elapsedMs: Date.now() - start,
      };
    }
  });

  return Promise.all(tasks);
}
