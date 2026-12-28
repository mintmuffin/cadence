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

export interface PitchPoint {
  timeMs: number;
  midi: number; // fractional MIDI note number (60 = C4, 69 = A4)
  freq: number;
  confidence: number;
  rms?: number; // normalized vocal loudness envelope 0..1
}

export interface NoteBlock {
  id: string;
  startMs: number;
  endMs: number;
  midi: number; // integer MIDI note
  text?: string;
  type?: 'normal' | 'golden' | 'freestyle';
}

export interface PhaseInversionMeta {
  offsetSamples: number;
  offsetMs: number;
  gainLeft: number;
  gainRight: number;
  nullQuality: number; // 0..100 (% RMS cancellation estimate)
  sampleRate: number;
  mode: 'full-minus-inst' | 'full-minus-acapella';
}

export interface LineScore {
  lineId: string;
  text: string;
  startMs: number;
  endMs: number;
  accuracy: number; // 0..100
  avgCentError: number; // signed: negative = flat, positive = sharp
  hitRatio: number; // 0..1
}

export interface Playlist {
  id: string;
  name: string;
  songIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface PracticeSession {
  id: string;
  songId: string;
  timestamp: number;
  overallScore: number;
  pitchScore: number;
  timingScore: number;
  stabilityScore: number;
  avgCentBias: number; // signed tendency across song
  transposeSemitones: number;
  octaveFold: boolean;
  lineScores: LineScore[];
  recordingPath?: string;
}

export interface SongRecord {
  id: string;
  title: string;
  artist: string;
  album?: string;
  isrc?: string;
  durationSec: number;
  coverDataUrl?: string;
  coverUrl?: string;
  seedColor?: string;
  isDemo?: boolean;
  createdAt: number;
  updatedAt: number;
  // Local relative/absolute managed file paths
  fullAudioPath?: string;
  instAudioPath?: string;
  guideAudioPath?: string;
  /** Playback offset in ms applied to instrumental relative to full/guide (+ = inst starts earlier so delay it) */
  instOffsetMs?: number;
  guideSource?: 'phase-inversion' | 'hybrid-mdx' | 'ai-mdx' | 'provided-acapella' | 'demo-synth' | 'none';
  phaseMeta?: PhaseInversionMeta;
  lyrics?: LyricDoc | null;
  referencePitch?: PitchPoint[];
  noteBlocks?: NoteBlock[];
  noteSource?: 'ultrastar' | 'midi' | 'fcpe' | 'swiftf0' | 'yin-extract' | 'demo' | 'none';
  bestScore?: number;
  practiceCount?: number;
}

export interface MicSettings {
  deviceId: string;
  inputGain: number; // 0..2
  noiseGateDb: number; // -70..-20
  latencyOffsetMs: number; // -200..400
  monitorEnabled: boolean;
  monitorVolume: number; // 0..1
  octaveFold: boolean;
  centsTolerance: number; // 25..65
}

export interface AppSettings {
  themeMode: 'dark' | 'light' | 'auto';
  graphicsQuality?: 'high' | 'balanced' | 'performance';
  fallbackSeedColor: string;
  dynamicArtColor: boolean;
  outputDeviceId: string;
  defaultTranspose: number;
  defaultGuideMix: number;
  defaultInstMix: number;
  defaultSynthGuideMix: number;
  mic: MicSettings;
  lyricsProviders: LyricsProviderConfig;
  vocalRangeLowMidi?: number;
  vocalRangeHighMidi?: number;
  showGuideNotes: boolean;
  autoSaveTakes: boolean;
  autoRomanizeJapanese: boolean;
  romanizeStyle: 'singable' | 'macron';
  showRomanization: boolean;
  pitchEngine: 'fcpe' | 'swiftf0';
  synthGuideMode: 'exact' | 'notes';
  usdbUsername?: string;
  usdbPassword?: string;
  showTranslation?: boolean;
  countdownEnabled?: boolean;
  showComboEffects?: boolean;
  uiLanguage?: 'en' | 'es' | 'ja' | 'ko' | 'ru';
  ytDlpChannel?: 'stable' | 'nightly';
  ytDlpHasCookies?: boolean;
}

export interface OnlineKaraokeHit {
  id: string;
  source: 'archive' | 'usdb';
  format: 'ultrastar' | 'midi' | 'kar';
  title: string;
  artist: string;
  subtitle?: string;
  downloadUrl: string;
  usdbSongId?: string;
}

export interface YtCandidate {
  id: string;
  url: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail?: string;
  score: number;
  kind: 'full' | 'inst';
}

export interface AutoSearchResult {
  query: string;
  canonical: {
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    coverUrl?: string;
  };
  fullCandidates: YtCandidate[];
  instCandidates: YtCandidate[];
  usdbHits: OnlineKaraokeHit[];
  usdbConfigured: boolean;
  usdbError?: string;
}

export interface SongFileInput {
  filePath: string;
  role: 'full' | 'inst' | 'acapella';
}

export interface ExtractedMetadata {
  title: string;
  artist: string;
  album?: string;
  isrc?: string;
  durationSec: number;
  coverDataUrl?: string;
}

export type OptionalAssetId = 'fcpe' | 'mdx' | 'ytdlp';

export interface AssetStatusItem {
  id: OptionalAssetId | 'swiftf0';
  label: string;
  description: string;
  requiredFor: string;
  installed: boolean;
  source: 'user' | 'bundled' | 'missing';
  sizeBytes: number;
  actualBytes?: number;
  version?: string;
  allowUpdate?: boolean;
  removable: boolean;
  downloading: boolean;
  receivedBytes: number;
  totalBytes: number;
  pct: number;
  error?: string;
}

export interface AssetProgressEvent {
  id: OptionalAssetId;
  state: 'downloading' | 'verifying' | 'done' | 'error' | 'cancelled';
  receivedBytes: number;
  totalBytes: number;
  pct: number;
  error?: string;
}

export interface UpdaterStatus {
  supported: boolean;
  currentVersion: string;
  status: 'idle' | 'dev' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'error';
  availableVersion?: string;
  releaseNotes?: string;
  progress: number;
  sha256?: string;
  error?: string;
  lastCheckedAt?: number;
}

export interface CadenceAPI {
  windowControls: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizeChange: (cb: (isMax: boolean) => void) => () => void;
  };
  files: {
    pickAudioFile: (title?: string) => Promise<string | null>;
    pickTextFile: (filters: { name: string; extensions: string[] }[], title?: string) => Promise<{ path: string; name: string; content: string } | null>;
    pickBinaryFile: (filters: { name: string; extensions: string[] }[], title?: string) => Promise<{ path: string; name: string; base64: string } | null>;
    readAudioBase64: (filePath: string) => Promise<string>;
    saveWavBuffer: (songId: string, filename: string, buffer: ArrayBuffer) => Promise<string>;
    saveRecording: (songId: string, filename: string, buffer: ArrayBuffer) => Promise<string>;
    importAudioToLibrary: (songId: string, sourcePath: string, role: 'full' | 'inst' | 'guide') => Promise<string>;
    extractMetadata: (filePath: string) => Promise<ExtractedMetadata>;
    getMediaUrl: (filePath: string) => Promise<string>;
    getStorageInfo: () => Promise<{ rootDir: string; bytesUsed: number; songCount: number; recordingCount: number }>;
    openStorageFolder: () => Promise<void>;
    showInFolder: (filePath: string) => Promise<void>;
    saveFileAs: (sourcePath: string, defaultName: string) => Promise<string | null>;
  };
  library: {
    listSongs: () => Promise<SongRecord[]>;
    saveSong: (song: SongRecord) => Promise<SongRecord>;
    deleteSong: (songId: string) => Promise<void>;
    listSessions: (songId?: string) => Promise<PracticeSession[]>;
    saveSession: (session: PracticeSession) => Promise<PracticeSession>;
    deleteSession: (id: string) => Promise<void>;
    listPlaylists: () => Promise<Playlist[]>;
    savePlaylist: (playlist: Playlist) => Promise<Playlist>;
    deletePlaylist: (id: string) => Promise<void>;
    exportBackup: () => Promise<string | null>;
    importBackup: () => Promise<{ songs: number; playlists: number; sessions: number } | null>;
    getSettings: () => Promise<AppSettings>;
    saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  };
  lyrics: {
    searchAll: (query: {
      title: string;
      artist: string;
      album?: string;
      durationSec?: number;
      isrc?: string;
      providers?: LyricsProviderId[];
    }) => Promise<ProviderSearchResult[]>;
    searchMetadataArtwork: (query: { title: string; artist: string }) => Promise<string | null>;
    romanizeLines: (lines: LyricLine[], style?: 'singable' | 'macron') => Promise<LyricLine[]>;
  };
  pitch: {
    extractSwiftF0: (
      mono16kBuffer: ArrayBuffer,
      fmin?: number,
      fmax?: number,
      inst16kBuffer?: ArrayBuffer | null
    ) => Promise<{ pitch: PitchPoint[]; notes: NoteBlock[]; engine: 'swiftf0' }>;
    extractFcpe: (
      mono16kBuffer: ArrayBuffer,
      inst16kBuffer?: ArrayBuffer | null,
      fmin?: number,
      fmax?: number
    ) => Promise<{ pitch: PitchPoint[]; notes: NoteBlock[]; engine: 'fcpe' | 'swiftf0' }>;
    getModelsStatus: () => Promise<{ fcpe: boolean; swiftf0: boolean; mdx: boolean }>;
  };
  audioAI: {
    separateMdx: (leftBuf: ArrayBuffer, rightBuf: ArrayBuffer) => Promise<{ left: ArrayBuffer; right: ArrayBuffer }>;
    onMdxProgress: (cb: (data: { pct: number; stage: string }) => void) => () => void;
  };
  karaoke: {
    searchOnline: (
      title: string,
      artist: string
    ) => Promise<{ hits: OnlineKaraokeHit[]; usdbConfigured: boolean; usdbError?: string }>;
    downloadOnline: (
      hit: OnlineKaraokeHit
    ) => Promise<{ format: 'ultrastar' | 'midi' | 'kar'; base64: string; text?: string }>;
    openExternal: (url: string) => Promise<void>;
  };
  autoSearch: {
    search: (query: string) => Promise<AutoSearchResult>;
    hasYtDlp: () => Promise<boolean>;
    downloadYt: (songId: string, url: string, role: 'full' | 'inst') => Promise<string>;
  };
  assets: {
    list: () => Promise<AssetStatusItem[]>;
    download: (id: OptionalAssetId) => Promise<AssetStatusItem[]>;
    cancel: (id: OptionalAssetId) => Promise<void>;
    remove: (id: OptionalAssetId) => Promise<AssetStatusItem[]>;
    onProgress: (cb: (evt: AssetProgressEvent) => void) => () => void;
  };
  updater: {
    getStatus: () => Promise<UpdaterStatus>;
    check: () => Promise<UpdaterStatus>;
    download: () => Promise<UpdaterStatus>;
    applyAndRestart: () => Promise<void>;
    onStatus: (cb: (status: UpdaterStatus) => void) => () => void;
  };
}

declare global {
  interface Window {
    cadence: CadenceAPI;
  }
}
