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
  NoteBlock,
  OptionalAssetId,
  PitchPoint,
  PracticeSession,
  SongRecord,
  UpdaterStatus,
  YtCandidate,
} from '../types';
import { DEFAULT_LYRICS_CONFIG } from '../shared/lyricsTypes';
import { searchAllLyricsProviders, searchMetadataArtwork } from '../shared/lyricsProviders';
import { downloadOnlineKaraokeFile, searchOnlineKaraokeFiles } from '../shared/karaokeSearch';
import { romanizeJapaneseKanaLines } from '../shared/kanaRomaji';
import { nativeFetch } from '../shared/capacitorHttp';

const GITHUB_OWNER = 'mintmuffin';
const GITHUB_REPO = 'cadence';
const APP_VERSION = '0.1.1';
const DATA_ROOT = 'cadence-data';
const DB_PATH = `${DATA_ROOT}/library.json`;
const SONGS_DIR = `${DATA_ROOT}/songs`;
const REC_DIR = `${DATA_ROOT}/recordings`;
const ASSETS_DIR = `${DATA_ROOT}/assets`;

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
  updateYtDlp(): Promise<{ status: string }>;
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
  sessions: PracticeSession[];
  settings: AppSettings;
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
      dbCache = { songs: [], sessions: [], settings: defaultSettings() };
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
        label: 'YouTube Engine (NewPipe + yt-dlp)',
        description: 'Built into Android APK. Fast native NewPipe search/download with automatic yt-dlp fallback.',
        requiredFor: 'Auto Search & YouTube audio imports',
        installed: true,
        source: 'bundled',
        sizeBytes: 0,
        allowUpdate: true,
        removable: false,
        downloading: false,
        receivedBytes: 0,
        totalBytes: 0,
        pct: 100,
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
        return romanizeJapaneseKanaLines(lines, style || db.settings.romanizeStyle || 'singable');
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
          await CadenceNative.updateYtDlp();
          return buildAssetList();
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
            return setUpdaterState({
              status: 'available',
              availableVersion: tag.replace(/^v/i, ''),
              releaseNotes: rel?.body || undefined,
              lastCheckedAt: Date.now(),
            });
          }
          pendingApkUrl = undefined;
          pendingApkName = undefined;
          return setUpdaterState({
            status: 'up-to-date',
            availableVersion: undefined,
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
