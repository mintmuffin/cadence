import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEFAULT_LYRICS_CONFIG, LyricsProviderConfig } from './lyrics/types';

export interface StoredData {
  songs: any[];
  sessions: any[];
  settings: any;
}

export function getDefaultSettings() {
  return {
    themeMode: 'dark',
    graphicsQuality: 'balanced',
    fallbackSeedColor: '#a88bff',
    dynamicArtColor: true,
    outputDeviceId: 'default',
    defaultTranspose: 0,
    defaultGuideMix: 0.35,
    defaultInstMix: 0.9,
    defaultSynthGuideMix: 0.2,
    mic: {
      deviceId: 'default',
      inputGain: 1.15,
      noiseGateDb: -48,
      latencyOffsetMs: 45,
      monitorEnabled: false,
      monitorVolume: 0.35,
      octaveFold: true,
      centsTolerance: 42,
    },
    lyricsProviders: DEFAULT_LYRICS_CONFIG as LyricsProviderConfig,
    showGuideNotes: true,
    autoSaveTakes: false,
    autoRomanizeJapanese: true,
    romanizeStyle: 'singable',
    showRomanization: true,
    pitchEngine: 'fcpe',
    synthGuideMode: 'exact',
    usdbUsername: '',
    usdbPassword: '',
  };
}

export class LocalStore {
  public readonly rootDir: string;
  public readonly libraryDir: string;
  public readonly recordingsDir: string;
  private readonly dbPath: string;
  private cache: StoredData | null = null;

  constructor() {
    this.rootDir = path.join(app.getPath('userData'), 'cadence-data');
    this.libraryDir = path.join(this.rootDir, 'songs');
    this.recordingsDir = path.join(this.rootDir, 'recordings');
    this.dbPath = path.join(this.rootDir, 'library.json');
    fs.mkdirSync(this.libraryDir, { recursive: true });
    fs.mkdirSync(this.recordingsDir, { recursive: true });
  }

  private load(): StoredData {
    if (this.cache) return this.cache;
    try {
      if (fs.existsSync(this.dbPath)) {
        const raw = fs.readFileSync(this.dbPath, 'utf-8');
        const parsed = JSON.parse(raw);
        const defaults = getDefaultSettings();
        this.cache = {
          songs: Array.isArray(parsed.songs) ? parsed.songs : [],
          sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
          settings: {
            ...defaults,
            ...(parsed.settings || {}),
            mic: { ...defaults.mic, ...(parsed.settings?.mic || {}) },
            lyricsProviders: {
              ...defaults.lyricsProviders,
              ...(parsed.settings?.lyricsProviders || {}),
              enabled: {
                ...defaults.lyricsProviders.enabled,
                ...(parsed.settings?.lyricsProviders?.enabled || {}),
              },
            },
          },
        };
        return this.cache;
      }
    } catch {
      // Corrupt db falls back cleanly
    }
    this.cache = { songs: [], sessions: [], settings: getDefaultSettings() };
    this.persist();
    return this.cache;
  }

  private persist(): void {
    if (!this.cache) return;
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.cache, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.dbPath);
  }

  listSongs(): any[] {
    return [...this.load().songs].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  saveSong(song: any): any {
    const db = this.load();
    const now = Date.now();
    const updated = { ...song, updatedAt: now, createdAt: song.createdAt || now };
    const idx = db.songs.findIndex((s) => s.id === song.id);
    if (idx >= 0) {
      db.songs[idx] = updated;
    } else {
      db.songs.unshift(updated);
    }
    this.persist();
    return updated;
  }

  deleteSong(songId: string): void {
    const db = this.load();
    db.songs = db.songs.filter((s) => s.id !== songId);
    db.sessions = db.sessions.filter((sess) => sess.songId !== songId);
    const songDir = path.join(this.libraryDir, this.safeName(songId));
    if (fs.existsSync(songDir)) {
      fs.rmSync(songDir, { recursive: true, force: true });
    }
    this.persist();
  }

  listSessions(songId?: string): any[] {
    const list = this.load().sessions;
    const filtered = songId ? list.filter((s) => s.songId === songId) : list;
    return [...filtered].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }

  saveSession(session: any): any {
    const db = this.load();
    db.sessions.unshift(session);
    // Keep song bestScore and practiceCount in sync
    const song = db.songs.find((s) => s.id === session.songId);
    if (song) {
      song.practiceCount = (song.practiceCount || 0) + 1;
      song.bestScore = Math.max(song.bestScore || 0, Math.round(session.overallScore || 0));
      song.updatedAt = Date.now();
    }
    this.persist();
    return session;
  }

  getSettings(): any {
    return this.load().settings;
  }

  saveSettings(settings: any): any {
    const db = this.load();
    db.settings = settings;
    this.persist();
    return db.settings;
  }

  safeName(name: string): string {
    return name.replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  getSongDir(songId: string): string {
    const dir = path.join(this.libraryDir, this.safeName(songId));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getRecordingDir(songId: string): string {
    const dir = path.join(this.recordingsDir, this.safeName(songId));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private folderSize(dir: string): number {
    if (!fs.existsSync(dir)) return 0;
    let total = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += this.folderSize(full);
      } else {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
    return total;
  }

  getStorageInfo() {
    const db = this.load();
    return {
      rootDir: this.rootDir,
      bytesUsed: this.folderSize(this.rootDir),
      songCount: db.songs.length,
      recordingCount: db.sessions.filter((s) => Boolean(s.recordingPath)).length,
    };
  }
}
