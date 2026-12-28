import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import {
  AppSettings,
  AssetProgressEvent,
  AssetStatusItem,
  AutoSearchResult,
  CadenceAPI,
  ExtractedMetadata,
  LyricLine,
  NoteBlock,
  OptionalAssetId,
  PitchPoint,
  Playlist,
  PracticeSession,
  SongRecord,
  UpdaterStatus,
  YtCandidate,
} from '../types';
import { DEFAULT_LYRICS_CONFIG } from '../shared/lyricsTypes';
import { searchAllLyricsProviders, searchMetadataArtwork } from '../shared/lyricsProviders';
import { downloadOnlineKaraokeFile, searchOnlineKaraokeFiles } from '../shared/karaokeSearch';
import { romanizeJapaneseKanaLines } from '../shared/kanaRomaji';
import { JpToken, looksLikeJapaneseLines, romanizeLinesFromTokens } from '../shared/jpRomajiCore';
import { looksLikeKoreanLines, romanizeKoreanLines, romanizeKoreanText } from '../shared/hangulRomaji';
import { nativeFetch } from '../shared/capacitorHttp';

const GITHUB_OWNER = 'mintmuffin';
const GITHUB_REPO = 'cadence';
const APP_VERSION = '0.1.2';
const DATA_ROOT = 'cadence-data';
const DB_PATH = `${DATA_ROOT}/library.json`;
const SONGS_DIR = `${DATA_ROOT}/songs`;
const REC_DIR = `${DATA_ROOT}/recordings`;
const ASSETS_DIR = `${DATA_ROOT}/assets`;
const KANJI_RE = /[\u4e00-\u9faf]/;
const JP_CHAR_RE = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]/;
const HANGUL_RE = /[\uac00-\ud7a3]/;

export interface YtDlpInfo {
  version: string;
  sizeBytes: number;
  hasCookies: boolean;
  channel?: string;
}

let ytDlpInfoCache: YtDlpInfo = { version: '', sizeBytes: 0, hasCookies: false };

interface CadenceNativePlugin {
  pickFile(opts: { accept: string; kind: 'audio' | 'text' | 'binary'; title?: string }): Promise<{
    path?: string;
    name?: string;
    content?: string;
    base64?: string;
    canceled?: boolean;
  }>;
  extractMetadata(opts: { path: string }): Promise<ExtractedMetadata>;
  extractSwiftF0(opts: {
    pcmBase64: string;
    instBase64?: string;
    fmin: number;
    fmax: number;
  }): Promise<{ pitch: PitchPoint[]; notes: NoteBlock[]; engine: 'swiftf0' }>;
  searchYouTube(opts: { query: string; kind: 'full' | 'inst'; limit?: number }): Promise<{
    candidates: YtCandidate[];
    engine: string;
  }>;
  downloadYouTubeAudio(opts: { url: string; songId: string; role: 'full' | 'inst' }): Promise<{
    path: string;
    engine: string;
  }>;
  tokenizeJapanese(opts: { text: string }): Promise<{ tokens: JpToken[] }>;
  getYtDlpInfo(): Promise<YtDlpInfo>;
  updateYtDlp(opts: { channel?: 'stable' | 'nightly' }): Promise<{ status: string; version?: string; sizeBytes?: number }>;
  importCookiesTxt(): Promise<{ imported: boolean; name?: string }>;
  clearCookies(): Promise<{ ok: boolean }>;
  downloadAsset(opts: { id: string; url: string; relPath: string; sha256?: string }): Promise<{ path: string; sizeBytes: number }>;
  downloadAndInstallApk(opts: { url: string; fileName: string }): Promise<void>;
  openExternal(opts: { url: string }): Promise<void>;
  saveExportFile(opts: { sourcePath: string; defaultName: string }): Promise<{ saved: boolean; name?: string }>;
  getAppVersion(): Promise<{ versionName: string; versionCode: number }>;
  consumePendingShare(): Promise<{ type?: 'url' | 'audio'; value?: string }>;
  getStorageBytes(): Promise<{ dataBytes: number; cacheBytes: number }>;
  clearCache(): Promise<{ ok: boolean }>;
  getMicPermissionStatus(): Promise<{ granted: boolean }>;
  openAppSettings(): Promise<void>;
  setKeepScreenOn(opts: { enabled: boolean }): Promise<void>;
  haptic(opts: { style: 'light' | 'medium' | 'success' }): Promise<void>;
  copyContentUriToImport(opts: { uri: string }): Promise<{ path: string; name: string }>;
  moveImportedFile(opts: { sourcePath: string; songId: string; role: string }): Promise<{ path: string }>;
  shareFile(opts: { path: string; mime?: string; title?: string }): Promise<void>;
  saveTextExport(opts: { content: string; defaultName: string }): Promise<{ saved: boolean; name?: string }>;
  addListener(
    eventName: 'assetProgress' | 'updateProgress' | 'ytDownloadProgress',
    cb: (data: any) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const CadenceNative = registerPlugin<CadenceNativePlugin>('CadenceNative');

export function isAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function cadenceHaptic(style: 'light' | 'medium' | 'success' = 'light'): void {
  if (!isAndroidApp()) return;
  CadenceNative.haptic({ style }).catch(() => {});
}

export async function cadenceShareFile(path: string, mime = 'audio/*', title = 'Share from Cadence'): Promise<void> {
  if (!isAndroidApp()) return;
  await CadenceNative.shareFile({ path, mime, title });
}

export async function cadenceSaveTextExport(content: string, defaultName: string): Promise<string | null> {
  if (!isAndroidApp()) return null;
  const res = await CadenceNative.saveTextExport({ content, defaultName });
  return res.saved ? res.name || defaultName : null;
}

export function cadenceSetKeepScreenOn(enabled: boolean): void {
  if (!isAndroidApp()) return;
  CadenceNative.setKeepScreenOn({ enabled }).catch(() => {});
}

export async function cadenceGetMicPermission(): Promise<boolean> {
  if (!isAndroidApp()) return true;
  try {
    const res = await CadenceNative.getMicPermissionStatus();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function cadenceOpenAppSettings(): Promise<void> {
  if (!isAndroidApp()) return;
  await CadenceNative.openAppSettings().catch(() => {});
}

export async function cadenceClearCache(): Promise<void> {
  if (!isAndroidApp()) return;
  await CadenceNative.clearCache();
}

export async function cadenceGetCacheBytes(): Promise<number> {
  if (!isAndroidApp()) return 0;
  try {
    const res = await CadenceNative.getStorageBytes();
    return res?.cacheBytes || 0;
  } catch {
    return 0;
  }
}

export async function cadenceCopyContentUriToImport(uri: string): Promise<{ path: string; name: string } | null> {
  if (!isAndroidApp()) return null;
  return CadenceNative.copyContentUriToImport({ uri });
}

export function hasRawKanjiMissingRomaji(lines: LyricLine[]): boolean {
  if (!Array.isArray(lines) || !looksLikeJapaneseLines(lines)) return false;
  return lines.some((l) => KANJI_RE.test(l.text) && (!l.romanization || KANJI_RE.test(l.romanization)));
}

export async function cadenceGetYtDlpInfo(): Promise<YtDlpInfo> {
  if (!isAndroidApp()) return { version: '', sizeBytes: 0, hasCookies: false };
  try {
    const info = await CadenceNative.getYtDlpInfo();
    ytDlpInfoCache = {
      version: info?.version || ytDlpInfoCache.version,
      sizeBytes: info?.sizeBytes && info.sizeBytes > 0 ? info.sizeBytes : ytDlpInfoCache.sizeBytes,
      hasCookies: Boolean(info?.hasCookies),
      channel: info?.channel || ytDlpInfoCache.channel,
    };
    return ytDlpInfoCache;
  } catch {
    return ytDlpInfoCache;
  }
}

export async function cadenceUpdateYtDlp(
  channel?: 'stable' | 'nightly'
): Promise<{ status: string; version?: string; sizeBytes?: number }> {
  if (!isAndroidApp()) return { status: 'unsupported' };
  const res = await CadenceNative.updateYtDlp({ channel });
  if (res?.version) ytDlpInfoCache.version = res.version;
  if (res?.sizeBytes && res.sizeBytes > 0) ytDlpInfoCache.sizeBytes = res.sizeBytes;
  await cadenceGetYtDlpInfo();
  return {
    status: res?.status || 'ok',
    version: res?.version || ytDlpInfoCache.version || undefined,
    sizeBytes: res?.sizeBytes && res.sizeBytes > 0 ? res.sizeBytes : ytDlpInfoCache.sizeBytes || undefined,
  };
}

export async function cadenceImportCookiesTxt(): Promise<{ imported: boolean; name?: string }> {
  if (!isAndroidApp()) return { imported: false };
  const res = await CadenceNative.importCookiesTxt();
  if (res?.imported) ytDlpInfoCache.hasCookies = true;
  return res || { imported: false };
}

export async function cadenceClearCookies(): Promise<{ ok: boolean }> {
  if (!isAndroidApp()) return { ok: false };
  const res = await CadenceNative.clearCookies();
  ytDlpInfoCache.hasCookies = false;
  return res || { ok: true };
}

export async function cadenceGetActiveCookiesStatus(): Promise<boolean> {
  if (!isAndroidApp()) return false;
  const info = await cadenceGetYtDlpInfo();
  return Boolean(info.hasCookies);
}

export async function cadenceConsumePendingShare(): Promise<{ type?: 'url' | 'audio'; value?: string }> {
  if (!isAndroidApp()) return {};
  try {
    return (await CadenceNative.consumePendingShare()) || {};
  } catch {
    return {};
  }
}

function defaultSettings(): AppSettings {
  return {
    themeMode: 'dark',
    graphicsQuality: 'performance',
    fallbackSeedColor: '#a88bff',
    dynamicArtColor: true,
    outputDeviceId: 'default',
    defaultTranspose: 0,
    defaultGuideMix: 0.35,
    defaultInstMix: 0.9,
    defaultSynthGuideMix: 0.2,
    mic: {
      deviceId: 'default',
      inputGain: 1.25,
      noiseGateDb: -48,
      latencyOffsetMs: 160, // sensible Android wired-headphone starting offset (refine with Beep Sync!)
      monitorEnabled: false,
      monitorVolume: 0.25,
      octaveFold: true,
      centsTolerance: 45,
    },
    lyricsProviders: DEFAULT_LYRICS_CONFIG,
    showGuideNotes: true,
    autoSaveTakes: false,
    autoRomanizeJapanese: true,
    romanizeStyle: 'singable',
    showRomanization: true,
    pitchEngine: 'swiftf0',
    synthGuideMode: 'exact',
    usdbUsername: '',
    usdbPassword: '',
    showTranslation: true,
    countdownEnabled: true,
    showComboEffects: true,
    uiLanguage: 'en',
    ytDlpChannel: 'nightly',
    ytDlpHasCookies: false,
  };
}

function safeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

interface StoredDb {
  songs: SongRecord[];
  playlists: Playlist[];
  sessions: PracticeSession[];
  settings: AppSettings;
}

function splitTokensByNewline(tokens: JpToken[], expectedLines: number): JpToken[][] | null {
  const groups: JpToken[][] = [[]];
  for (const tok of tokens) {
    const surface = tok.surface ?? '';
    if (!surface.includes('\n')) {
      groups[groups.length - 1].push(tok);
      continue;
    }
    const parts = surface.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].length > 0) {
        groups[groups.length - 1].push({
          ...tok,
          surface: parts[i],
          reading: parts.length === 1 && tok.reading ? tok.reading : parts[i],
        });
      }
      if (i < parts.length - 1) {
        groups.push([]);
      }
    }
  }
  return groups.length === expectedLines ? groups : null;
}

function createCapacitorCadenceAPI(): CadenceAPI {
  let dbCache: StoredDb | null = null;
  let currentVersion = APP_VERSION;
  let pendingApkUrl: string | undefined;
  let pendingApkName: string | undefined;
  let assetListeners = new Set<(evt: AssetProgressEvent) => void>();
  let updaterListeners = new Set<(st: UpdaterStatus) => void>();

  let updaterState: UpdaterStatus = {
    supported: true,
    currentVersion,
    status: 'idle',
    progress: 0,
  };

  let assetStatuses: Record<string, { installed: boolean; downloading: boolean; pct: number; error?: string }> = {
    fcpe: { installed: false, downloading: false, pct: 0 },
  };
  let ytdlpDownloading = false;
  let ytdlpError: string | undefined;

  const setUpdaterState = (patch: Partial<UpdaterStatus>): UpdaterStatus => {
    updaterState = { ...updaterState, ...patch };
    updaterListeners.forEach((fn) => fn(updaterState));
    return updaterState;
  };

  // Wire native progress events
  CadenceNative.getAppVersion()
    .then((v) => {
      if (v?.versionName) {
        currentVersion = v.versionName;
        setUpdaterState({ currentVersion });
      }
    })
    .catch(() => {});

  CadenceNative.addListener('assetProgress', (evt: AssetProgressEvent) => {
    assetListeners.forEach((fn) => fn(evt));
  }).catch(() => {});

  CadenceNative.addListener('ytDownloadProgress', (data: { role?: string; pct?: number; stage?: string }) => {
    window.dispatchEvent(new CustomEvent('cadence:yt-progress', { detail: data }));
  }).catch(() => {});

  CadenceNative.addListener('updateProgress', (data: { pct?: number; state?: string; error?: string }) => {
    if (data.state === 'downloading') {
      setUpdaterState({ status: 'downloading', progress: data.pct ?? 0 });
    } else if (data.state === 'ready') {
      setUpdaterState({ status: 'ready', progress: 100 });
    } else if (data.state === 'error') {
      setUpdaterState({ status: 'error', error: data.error });
    }
  }).catch(() => {});

  const ensureDirs = async () => {
    for (const p of [DATA_ROOT, SONGS_DIR, REC_DIR, ASSETS_DIR, `${ASSETS_DIR}/models`]) {
      await Filesystem.mkdir({ path: p, directory: Directory.Data, recursive: true }).catch(() => {});
    }
  };

  const loadDb = async (): Promise<StoredDb> => {
    if (dbCache) return dbCache;
    await ensureDirs();
    try {
      const res = await Filesystem.readFile({
        path: DB_PATH,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      const parsed = JSON.parse(String(res.data || '{}'));
      const defs = defaultSettings();
      dbCache = {
        songs: Array.isArray(parsed.songs) ? parsed.songs : [],
        playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        settings: {
          ...defs,
          ...(parsed.settings || {}),
          mic: { ...defs.mic, ...(parsed.settings?.mic || {}) },
          lyricsProviders: {
            ...defs.lyricsProviders,
            ...(parsed.settings?.lyricsProviders || {}),
            enabled: {
              ...defs.lyricsProviders.enabled,
              ...(parsed.settings?.lyricsProviders?.enabled || {}),
            },
          },
        },
      };
    } catch {
      dbCache = { songs: [], playlists: [], sessions: [], settings: defaultSettings() };
    }
    return dbCache;
  };

  const persistDb = async () => {
    if (!dbCache) return;
    await ensureDirs();
    await Filesystem.writeFile({
      path: DB_PATH,
      directory: Directory.Data,
      data: JSON.stringify(dbCache),
      encoding: Encoding.UTF8,
      recursive: true,
    });
  };

  const checkFcpeInstalled = async (): Promise<boolean> => {
    try {
      await Filesystem.stat({ path: `${ASSETS_DIR}/models/fcpe.onnx`, directory: Directory.Data });
      assetStatuses.fcpe.installed = true;
      return true;
    } catch {
      assetStatuses.fcpe.installed = false;
      return false;
    }
  };

  const buildAssetList = async (): Promise<AssetStatusItem[]> => {
    const ytInfo = await cadenceGetYtDlpInfo().catch(() => ytDlpInfoCache);
    return [
      {
        id: 'swiftf0',
        label: 'SwiftF0 Pitch Model (Native)',
        description: 'Fast 132 KB neural pitch tracker powered by ONNX Runtime Android.',
        requiredFor: 'Default mobile pitch extraction (always ready offline)',
        installed: true,
        source: 'bundled',
        sizeBytes: 135090,
        actualBytes: 135090,
        removable: false,
        downloading: false,
        receivedBytes: 0,
        totalBytes: 0,
        pct: 100,
      },
      {
        id: 'ytdlp',
        label: 'yt-dlp Engine (youtubedl-android)',
        description: 'Built into Android APK for YouTube search & audio downloads. Switch to Nightly in Settings if YouTube changes.',
        requiredFor: 'Auto Search & YouTube audio imports',
        installed: true,
        source: 'bundled',
        sizeBytes: ytInfo.sizeBytes,
        actualBytes: ytInfo.sizeBytes > 0 ? ytInfo.sizeBytes : undefined,
        version: ytInfo.version || undefined,
        allowUpdate: true,
        removable: false,
        downloading: ytdlpDownloading,
        receivedBytes: 0,
        totalBytes: ytInfo.sizeBytes,
        pct: ytdlpDownloading ? 50 : 100,
        error: ytdlpError,
      },
    ];
  };

  const toMediaUrl = async (filePath: string): Promise<string> => {
    if (!filePath) return '';
    if (filePath.startsWith('http://') || filePath.startsWith('https://') || filePath.startsWith('data:')) {
      return filePath;
    }
    const uri = filePath.startsWith('file://') || filePath.startsWith('content://')
      ? filePath
      : `file://${filePath}`;
    return Capacitor.convertFileSrc(uri);
  };

  const lookupCanonical = async (query: string): Promise<{
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    coverUrl?: string;
  }> => {
    const fallback = { title: query.trim(), artist: '' };
    if (/^https?:\/\//i.test(query.trim())) return fallback;
    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query.trim())}&media=music&entity=song&limit=1`;
      const res = await nativeFetch(url, { timeoutMs: 7000 });
      if (!res.ok) return fallback;
      const json: any = await res.json();
      const row = json?.results?.[0];
      if (!row) return fallback;
      return {
        title: row.trackName || query.trim(),
        artist: row.artistName || '',
        album: row.collectionName || undefined,
        durationSec: row.trackTimeMillis ? Math.round(row.trackTimeMillis / 1000) : undefined,
        coverUrl: row.artworkUrl100 ? String(row.artworkUrl100).replace('100x100bb', '600x600bb') : undefined,
      };
    } catch {
      return fallback;
    }
  };

  const api: CadenceAPI = {
    windowControls: {
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      onMaximizeChange: () => () => {},
    },
    files: {
      pickAudioFile: async (title) => {
        const res = await CadenceNative.pickFile({ accept: 'audio/*', kind: 'audio', title });
        return res.canceled || !res.path ? null : res.path;
      },
      pickTextFile: async (filters, title) => {
        const accept = filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(',') || 'text/*';
        const res = await CadenceNative.pickFile({ accept, kind: 'text', title });
        if (res.canceled || !res.content) return null;
        return { path: res.path || '', name: res.name || 'file.txt', content: res.content };
      },
      pickBinaryFile: async (filters, title) => {
        const accept = filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(',') || '*/*';
        const res = await CadenceNative.pickFile({ accept, kind: 'binary', title });
        if (res.canceled || !res.base64) return null;
        return { path: res.path || '', name: res.name || 'file.bin', base64: res.base64 };
      },
      readAudioBase64: async (filePath) => {
        const uri = filePath.startsWith('file://') ? filePath : `file://${filePath}`;
        const res = await Filesystem.readFile({ path: uri });
        return String(res.data);
      },
      saveWavBuffer: async (songId, filename, buffer) => {
        await ensureDirs();
        const rel = `${SONGS_DIR}/${safeName(songId)}/${safeName(filename)}`;
        const written = await Filesystem.writeFile({
          path: rel,
          directory: Directory.Data,
          data: bytesToBase64(new Uint8Array(buffer)),
          recursive: true,
        });
        return written.uri.replace(/^file:\/\//, '');
      },
      saveRecording: async (songId, filename, buffer) => {
        await ensureDirs();
        const rel = `${REC_DIR}/${safeName(songId)}/${safeName(filename)}`;
        const written = await Filesystem.writeFile({
          path: rel,
          directory: Directory.Data,
          data: bytesToBase64(new Uint8Array(buffer)),
          recursive: true,
        });
        return written.uri.replace(/^file:\/\//, '');
      },
      importAudioToLibrary: async (songId, sourcePath, role) => {
        const res = await CadenceNative.moveImportedFile({ sourcePath, songId, role });
        return res.path;
      },
      extractMetadata: async (filePath) => {
        try {
          return await CadenceNative.extractMetadata({ path: filePath });
        } catch {
          const base = filePath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'Untitled';
          return { title: base, artist: 'Unknown Artist', durationSec: 0 };
        }
      },
      getMediaUrl: toMediaUrl,
      getStorageInfo: async () => {
        const [db, sizes] = await Promise.all([
          loadDb(),
          CadenceNative.getStorageBytes().catch(() => ({ dataBytes: 0, cacheBytes: 0 })),
        ]);
        return {
          rootDir: 'On-Device App Storage',
          bytesUsed: sizes.dataBytes || 0,
          songCount: db.songs.length,
          recordingCount: db.sessions.filter((s) => Boolean(s.recordingPath)).length,
        };
      },
      openStorageFolder: async () => {},
      showInFolder: async () => {},
      saveFileAs: async (sourcePath, defaultName) => {
        const res = await CadenceNative.saveExportFile({ sourcePath, defaultName });
        return res.saved ? res.name || defaultName : null;
      },
    },
    library: {
      listSongs: async () => {
        const db = await loadDb();
        return [...db.songs].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      },
      saveSong: async (song) => {
        const db = await loadDb();
        const now = Date.now();
        const updated = { ...song, updatedAt: now, createdAt: song.createdAt || now };
        const idx = db.songs.findIndex((s) => s.id === song.id);
        if (idx >= 0) db.songs[idx] = updated;
        else db.songs.unshift(updated);
        await persistDb();
        return updated;
      },
      deleteSong: async (songId) => {
        const db = await loadDb();
        db.songs = db.songs.filter((s) => s.id !== songId);
        db.sessions = db.sessions.filter((s) => s.songId !== songId);
        db.playlists = db.playlists.map((p) => ({
          ...p,
          songIds: p.songIds.filter((id) => id !== songId),
        }));
        await Filesystem.rmdir({
          path: `${SONGS_DIR}/${safeName(songId)}`,
          directory: Directory.Data,
          recursive: true,
        }).catch(() => {});
        await Filesystem.rmdir({
          path: `${REC_DIR}/${safeName(songId)}`,
          directory: Directory.Data,
          recursive: true,
        }).catch(() => {});
        await persistDb();
      },
      listSessions: async (songId) => {
        const db = await loadDb();
        const filtered = songId ? db.sessions.filter((s) => s.songId === songId) : db.sessions;
        return [...filtered].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      },
      saveSession: async (session) => {
        const db = await loadDb();
        db.sessions.unshift(session);
        const song = db.songs.find((s) => s.id === session.songId);
        if (song) {
          song.practiceCount = (song.practiceCount || 0) + 1;
          song.bestScore = Math.max(song.bestScore || 0, Math.round(session.overallScore || 0));
          song.updatedAt = Date.now();
        }
        await persistDb();
        return session;
      },
      deleteSession: async (id) => {
        const db = await loadDb();
        const target = db.sessions.find((s) => s.id === id);
        if (!target) return;
        db.sessions = db.sessions.filter((s) => s.id !== id);
        if (target.recordingPath) {
          const uri = target.recordingPath.startsWith('file://')
            ? target.recordingPath
            : `file://${target.recordingPath}`;
          await Filesystem.deleteFile({ path: uri }).catch(() => {});
        }
        const song = db.songs.find((s) => s.id === target.songId);
        if (song) {
          const remaining = db.sessions.filter((s) => s.songId === target.songId);
          song.practiceCount = remaining.length;
          const maxScore = remaining.reduce(
            (max, s) => Math.max(max, Math.round(s.overallScore || 0)),
            0
          );
          if (remaining.length > 0) song.bestScore = maxScore;
          else delete song.bestScore;
          song.updatedAt = Date.now();
        }
        await persistDb();
      },
      listPlaylists: async () => {
        const db = await loadDb();
        return [...db.playlists].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      },
      savePlaylist: async (playlist) => {
        const db = await loadDb();
        const now = Date.now();
        const updated: Playlist = {
          ...playlist,
          songIds: Array.from(new Set(Array.isArray(playlist.songIds) ? playlist.songIds : [])),
          createdAt: playlist.createdAt || now,
          updatedAt: now,
        };
        const idx = db.playlists.findIndex((p) => p.id === updated.id);
        if (idx >= 0) db.playlists[idx] = updated;
        else db.playlists.unshift(updated);
        await persistDb();
        return updated;
      },
      deletePlaylist: async (id) => {
        const db = await loadDb();
        db.playlists = db.playlists.filter((p) => p.id !== id);
        await persistDb();
      },
      exportBackup: async () => {
        const db = await loadDb();
        const dateStamp = new Date().toISOString().slice(0, 10);
        const defaultName = `cadence-backup-${dateStamp}.cadence`;
        const payload = {
          format: 'cadence-backup',
          version: 1,
          appVersion: currentVersion,
          exportedAt: Date.now(),
          songs: db.songs,
          playlists: db.playlists,
          sessions: db.sessions,
          settings: db.settings,
        };
        const res = await CadenceNative.saveTextExport({
          content: JSON.stringify(payload, null, 2),
          defaultName,
        });
        return res.saved ? res.name || defaultName : null;
      },
      importBackup: async () => {
        const picked = await CadenceNative.pickFile({
          accept: '.cadence,.json,application/json,text/plain',
          kind: 'text',
          title: 'Import Cadence Backup',
        });
        if (picked.canceled || !picked.content) return null;
        const parsed = JSON.parse(picked.content);
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('Invalid backup file format.');
        }
        const inSongs = Array.isArray(parsed.songs) ? parsed.songs : [];
        const inPlaylists = Array.isArray(parsed.playlists) ? parsed.playlists : [];
        const inSessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
        if (
          !Array.isArray(parsed.songs) &&
          !Array.isArray(parsed.playlists) &&
          !Array.isArray(parsed.sessions)
        ) {
          throw new Error('Backup file does not contain songs, playlists, or sessions.');
        }
        const db = await loadDb();
        const existingSongIds = new Set(db.songs.map((s) => s.id));
        let addedSongs = 0;
        for (const s of inSongs) {
          if (!s || typeof s !== 'object' || !s.id || existingSongIds.has(s.id)) continue;
          db.songs.push(s);
          existingSongIds.add(s.id);
          addedSongs++;
        }

        const playlistById = new Map<string, Playlist>(db.playlists.map((p) => [p.id, p]));
        let addedPlaylists = 0;
        for (const p of inPlaylists) {
          if (!p || typeof p !== 'object' || !p.id) continue;
          const incomingIds: string[] = Array.isArray(p.songIds)
            ? p.songIds.filter((x: unknown): x is string => typeof x === 'string')
            : [];
          const existing = playlistById.get(p.id);
          if (existing) {
            const merged = Array.from(new Set([...existing.songIds, ...incomingIds]));
            if (merged.length !== existing.songIds.length) {
              existing.songIds = merged;
              existing.updatedAt = Math.max(existing.updatedAt || 0, p.updatedAt || Date.now());
            }
          } else {
            const created: Playlist = {
              id: p.id,
              name: String(p.name || 'Playlist'),
              songIds: Array.from(new Set(incomingIds)),
              createdAt: p.createdAt || Date.now(),
              updatedAt: p.updatedAt || Date.now(),
            };
            db.playlists.push(created);
            playlistById.set(created.id, created);
            addedPlaylists++;
          }
        }

        const existingSessionIds = new Set(db.sessions.map((s) => s.id));
        let addedSessions = 0;
        const touchedSongIds = new Set<string>();
        for (const sess of inSessions) {
          if (!sess || typeof sess !== 'object' || !sess.id || existingSessionIds.has(sess.id)) continue;
          db.sessions.push(sess);
          existingSessionIds.add(sess.id);
          if (sess.songId) touchedSongIds.add(sess.songId);
          addedSessions++;
        }

        if (touchedSongIds.size > 0) {
          for (const song of db.songs) {
            if (!touchedSongIds.has(song.id)) continue;
            const songSessions = db.sessions.filter((s) => s.songId === song.id);
            song.practiceCount = Math.max(song.practiceCount || 0, songSessions.length);
            const maxScore = songSessions.reduce(
              (m, s) => Math.max(m, Math.round(s.overallScore || 0)),
              0
            );
            if (maxScore > 0) {
              song.bestScore = Math.max(song.bestScore || 0, maxScore);
            }
          }
        }

        await persistDb();
        return { songs: addedSongs, playlists: addedPlaylists, sessions: addedSessions };
      },
      getSettings: async () => (await loadDb()).settings,
      saveSettings: async (settings) => {
        const db = await loadDb();
        db.settings = settings;
        await persistDb();
        return settings;
      },
    },
    lyrics: {
      searchAll: async (query) => {
        const db = await loadDb();
        return searchAllLyricsProviders(query, db.settings.lyricsProviders);
      },
      searchMetadataArtwork: async (query) => searchMetadataArtwork(query.title, query.artist),
      romanizeLines: async (lines, style) => {
        const db = await loadDb();
        const romanizeStyle = style || db.settings.romanizeStyle || 'singable';
        let out = lines;
        const isJpSong = looksLikeJapaneseLines(lines);
        if (isJpSong) {
          try {
            const jpIndices: number[] = [];
            for (let i = 0; i < lines.length; i++) {
              if (JP_CHAR_RE.test(lines[i].text)) jpIndices.push(i);
            }
            if (jpIndices.length > 0) {
              const sanitized = jpIndices.map((idx) => lines[idx].text.replace(/\r?\n/g, ' '));
              const batched = await CadenceNative.tokenizeJapanese({ text: sanitized.join('\n') });
              let grouped = splitTokensByNewline(batched?.tokens || [], jpIndices.length);
              if (!grouped) {
                grouped = await Promise.all(
                  sanitized.map(async (text) => {
                    const r = await CadenceNative.tokenizeJapanese({ text });
                    return r?.tokens || [];
                  })
                );
              }
              const tokensPerLine: JpToken[][] = lines.map(() => []);
              for (let k = 0; k < jpIndices.length; k++) {
                tokensPerLine[jpIndices[k]] = grouped[k] || [];
              }
              out = romanizeLinesFromTokens(lines, tokensPerLine, romanizeStyle);
            }
          } catch {
            out = romanizeJapaneseKanaLines(lines, romanizeStyle);
          }
        }
        if (looksLikeKoreanLines(out)) {
          const koConverted = romanizeKoreanLines(out);
          out = out.map((line, idx) => {
            if (!HANGUL_RE.test(line.text)) return line;
            if (!isJpSong || !JP_CHAR_RE.test(line.text)) return koConverted[idx];
            // Mixed Japanese + Korean line: preserve JP romaji and only romanize remaining Hangul
            return {
              ...line,
              romanization: line.romanization
                ? (HANGUL_RE.test(line.romanization) ? romanizeKoreanText(line.romanization) : line.romanization)
                : koConverted[idx].romanization,
              romanizedWords: line.romanizedWords?.map((w) => ({
                ...w,
                text: HANGUL_RE.test(w.text) ? romanizeKoreanText(w.text) : w.text,
              })),
            };
          });
        }
        return out;
      },
    },
    pitch: {
      extractSwiftF0: async (mono16kBuffer, fmin = 85, fmax = 1100, inst16kBuffer = null) => {
        const pcmBase64 = bytesToBase64(new Uint8Array(mono16kBuffer));
        const instBase64 = inst16kBuffer ? bytesToBase64(new Uint8Array(inst16kBuffer)) : undefined;
        return CadenceNative.extractSwiftF0({ pcmBase64, instBase64, fmin, fmax });
      },
      extractFcpe: async (mono16kBuffer, inst16kBuffer = null, fmin = 80, fmax = 1100) => {
        // On Android, SwiftF0 native ONNX (132 KB) is the fast mobile-optimized engine!
        const pcmBase64 = bytesToBase64(new Uint8Array(mono16kBuffer));
        const instBase64 = inst16kBuffer ? bytesToBase64(new Uint8Array(inst16kBuffer)) : undefined;
        const res = await CadenceNative.extractSwiftF0({ pcmBase64, instBase64, fmin, fmax });
        return { pitch: res.pitch, notes: res.notes, engine: 'swiftf0' };
      },
      getModelsStatus: async () => ({
        swiftf0: true,
        fcpe: false,
        mdx: false,
      }),
    },
    audioAI: {
      separateMdx: async () => {
        throw new Error(
          'Kim_Vocal_2 AI is disabled on mobile for battery & memory safety. Use Phase Inversion (Full + Inst) or Fast Center-Cancel DSP instead.'
        );
      },
      onMdxProgress: () => () => {},
    },
    karaoke: {
      searchOnline: async (title, artist) => {
        const db = await loadDb();
        return searchOnlineKaraokeFiles(title, artist, db.settings.usdbUsername || '', db.settings.usdbPassword || '');
      },
      downloadOnline: async (hit) => {
        const db = await loadDb();
        return downloadOnlineKaraokeFile(hit, db.settings.usdbUsername || '', db.settings.usdbPassword || '');
      },
      openExternal: async (url) => {
        await CadenceNative.openExternal({ url });
      },
    },
    autoSearch: {
      search: async (query): Promise<AutoSearchResult> => {
        const db = await loadDb();
        const canonical = await lookupCanonical(query);
        const term = [canonical.artist, canonical.title].filter(Boolean).join(' ').trim() || query.trim();
        const isUrl = /^https?:\/\/(www\.|music\.)?(youtube\.com|youtu\.be)\//i.test(query.trim());

        let fullErr: string | null = null;
        let instErr: string | null = null;
        const [fullRes, instRes, karaokeRes] = await Promise.all([
          isUrl
            ? Promise.resolve({
                candidates: [
                  {
                    id: 'direct-url',
                    url: query.trim(),
                    title: 'Direct YouTube Link',
                    channel: 'Pasted URL',
                    durationSec: canonical.durationSec || 0,
                    score: 999,
                    kind: 'full' as const,
                  },
                ],
              })
            : CadenceNative.searchYouTube({ query: `${term} official audio`, kind: 'full', limit: 6 }).catch((err: any) => {
                fullErr = String(err?.message || err);
                return { candidates: [] as YtCandidate[] };
              }),
          isUrl
            ? Promise.resolve({ candidates: [] as YtCandidate[] })
            : CadenceNative.searchYouTube({ query: `${term} official instrumental`, kind: 'inst', limit: 6 }).catch((err: any) => {
                instErr = String(err?.message || err);
                return { candidates: [] as YtCandidate[] };
              }),
          searchOnlineKaraokeFiles(canonical.title, canonical.artist, db.settings.usdbUsername || '', db.settings.usdbPassword || '').catch(
            () => ({ hits: [], usdbConfigured: false, usdbError: undefined })
          ),
        ]);

        if (!isUrl && fullRes.candidates.length === 0 && instRes.candidates.length === 0 && (fullErr || instErr)) {
          throw new Error(fullErr || instErr || 'YouTube search failed.');
        }

        return {
          query,
          canonical,
          fullCandidates: fullRes.candidates || [],
          instCandidates: instRes.candidates || [],
          usdbHits: karaokeRes.hits,
          usdbConfigured: karaokeRes.usdbConfigured,
          usdbError: karaokeRes.usdbError,
        };
      },
      hasYtDlp: async () => true,
      downloadYt: async (songId, url, role) => {
        const res = await CadenceNative.downloadYouTubeAudio({ url, songId, role });
        return res.path;
      },
    },
    assets: {
      list: buildAssetList,
      download: async (id: OptionalAssetId) => {
        if (id === 'ytdlp') {
          const db = await loadDb();
          const channel = db.settings.ytDlpChannel || 'nightly';
          ytdlpDownloading = true;
          ytdlpError = undefined;
          assetListeners.forEach((fn) =>
            fn({
              id: 'ytdlp',
              state: 'downloading',
              receivedBytes: 0,
              totalBytes: ytDlpInfoCache.sizeBytes || 0,
              pct: 25,
            })
          );
          try {
            await cadenceUpdateYtDlp(channel);
            db.settings.ytDlpHasCookies = ytDlpInfoCache.hasCookies;
            await persistDb();
            ytdlpDownloading = false;
            ytdlpError = undefined;
            assetListeners.forEach((fn) =>
              fn({
                id: 'ytdlp',
                state: 'done',
                receivedBytes: ytDlpInfoCache.sizeBytes || 0,
                totalBytes: ytDlpInfoCache.sizeBytes || 0,
                pct: 100,
              })
            );
            return buildAssetList();
          } catch (err: any) {
            ytdlpDownloading = false;
            ytdlpError = String(err?.message || err);
            assetListeners.forEach((fn) =>
              fn({
                id: 'ytdlp',
                state: 'error',
                receivedBytes: 0,
                totalBytes: 0,
                pct: 0,
                error: ytdlpError,
              })
            );
            throw err;
          }
        }
        if (id === 'fcpe') {
          assetStatuses.fcpe = { ...assetStatuses.fcpe, downloading: true, pct: 0, error: undefined };
          await CadenceNative.downloadAsset({
            id: 'fcpe',
            url: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/models-v1/fcpe.onnx`,
            relPath: `${ASSETS_DIR}/models/fcpe.onnx`,
            sha256: 'b7e4f3871b10641869b7ac5a2d56ed94deb37552c0336d77e17ad6e66760adf0',
          });
          assetStatuses.fcpe = { installed: true, downloading: false, pct: 100 };
        }
        return buildAssetList();
      },
      cancel: async () => {},
      remove: async (id: OptionalAssetId) => {
        if (id === 'fcpe') {
          await Filesystem.deleteFile({ path: `${ASSETS_DIR}/models/fcpe.onnx`, directory: Directory.Data }).catch(() => {});
          assetStatuses.fcpe = { installed: false, downloading: false, pct: 0 };
        }
        return buildAssetList();
      },
      onProgress: (cb) => {
        assetListeners.add(cb);
        return () => assetListeners.delete(cb);
      },
    },
    updater: {
      getStatus: async () => updaterState,
      check: async () => {
        setUpdaterState({ status: 'checking', error: undefined, progress: 0 });
        try {
          const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
          const res = await nativeFetch(url, {
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': `CadenceAndroid/${currentVersion}` },
            timeoutMs: 9000,
          });
          if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
          const rel: any = await res.json();
          const tag = String(rel?.tag_name || '');
          const apkAsset = (Array.isArray(rel?.assets) ? rel.assets : []).find((a: any) =>
            String(a?.name || '').toLowerCase().endsWith('.apk')
          );
          if (apkAsset && compareSemver(tag, currentVersion) > 0) {
            pendingApkUrl = apkAsset.browser_download_url;
            pendingApkName = apkAsset.name;
            const rawDigest = typeof apkAsset.digest === 'string' ? apkAsset.digest.trim() : '';
            const sha256 = rawDigest.toLowerCase().startsWith('sha256:')
              ? rawDigest.slice(7).trim().toLowerCase()
              : undefined;
            return setUpdaterState({
              status: 'available',
              availableVersion: tag.replace(/^v/i, ''),
              releaseNotes: rel?.body || undefined,
              sha256,
              lastCheckedAt: Date.now(),
            });
          }
          pendingApkUrl = undefined;
          pendingApkName = undefined;
          return setUpdaterState({
            status: 'up-to-date',
            availableVersion: undefined,
            sha256: undefined,
            lastCheckedAt: Date.now(),
          });
        } catch (err: any) {
          return setUpdaterState({ status: 'error', error: String(err?.message || err), lastCheckedAt: Date.now() });
        }
      },
      download: async () => {
        if (!pendingApkUrl || !pendingApkName) return updaterState;
        setUpdaterState({ status: 'downloading', progress: 0, error: undefined });
        try {
          await CadenceNative.downloadAndInstallApk({ url: pendingApkUrl, fileName: pendingApkName });
          return setUpdaterState({ status: 'ready', progress: 100 });
        } catch (err: any) {
          return setUpdaterState({ status: 'error', error: String(err?.message || err) });
        }
      },
      applyAndRestart: async () => {
        if (pendingApkUrl && pendingApkName) {
          await CadenceNative.downloadAndInstallApk({ url: pendingApkUrl, fileName: pendingApkName });
        }
      },
      onStatus: (cb) => {
        updaterListeners.add(cb);
        return () => updaterListeners.delete(cb);
      },
    },
  };

  // Setup Android hardware back button (system bars & insets handled natively by SystemBars + MainActivity)
  CapApp.addListener('backButton', ({ canGoBack }) => {
    const handled = !window.dispatchEvent(new CustomEvent('cadence:android-back', { cancelable: true }));
    if (!handled && !canGoBack) {
      CapApp.minimizeApp().catch(() => {});
    }
  }).catch(() => {});

  // Quiet startup update check after 4s
  setTimeout(() => {
    api.updater.check().catch(() => {});
  }, 4000);

  return api;
}

export function initCadencePlatform(): void {
  if (isAndroidApp()) {
    document.documentElement.classList.add('is-mobile');
  }
  if (!window.cadence && isAndroidApp()) {
    window.cadence = createCapacitorCadenceAPI();
  }
}
