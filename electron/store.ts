import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEFAULT_LYRICS_CONFIG, LyricsProviderConfig } from './lyrics/types';

export interface StoredData {
  songs: any[];
  playlists: any[];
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
    showTranslation: true,
    countdownEnabled: true,
    showComboEffects: true,
    uiLanguage: 'en',
    ytDlpChannel: 'stable',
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
          playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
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
    this.cache = { songs: [], playlists: [], sessions: [], settings: getDefaultSettings() };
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
    db.playlists = db.playlists.map((p) => ({
      ...p,
      songIds: Array.isArray(p.songIds) ? p.songIds.filter((id: string) => id !== songId) : [],
    }));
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

  deleteSession(sessionId: string): void {
    const db = this.load();
    const target = db.sessions.find((s) => s.id === sessionId);
    if (!target) return;
    db.sessions = db.sessions.filter((s) => s.id !== sessionId);
    if (target.recordingPath && typeof target.recordingPath === 'string') {
      try {
        if (fs.existsSync(target.recordingPath)) {
          const resolvedTarget = path.resolve(target.recordingPath);
          const resolvedRecRoot = path.resolve(this.recordingsDir);
          if (resolvedTarget.startsWith(resolvedRecRoot + path.sep)) {
            fs.unlinkSync(resolvedTarget);
          }
        }
      } catch {
        // ignore missing/locked recording file
      }
    }
    const song = db.songs.find((s) => s.id === target.songId);
    if (song) {
      const remaining = db.sessions.filter((s) => s.songId === target.songId);
      song.practiceCount = remaining.length;
      song.bestScore = remaining.reduce(
        (max, s) => Math.max(max, Math.round(s.overallScore || 0)),
        0
      );
      if (remaining.length === 0) {
        delete song.bestScore;
      }
      song.updatedAt = Date.now();
    }
    this.persist();
  }

  listPlaylists(): any[] {
    return [...this.load().playlists].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  savePlaylist(playlist: any): any {
    const db = this.load();
    const now = Date.now();
    const updated = {
      ...playlist,
      songIds: Array.isArray(playlist.songIds) ? Array.from(new Set(playlist.songIds)) : [],
      createdAt: playlist.createdAt || now,
      updatedAt: now,
    };
    const idx = db.playlists.findIndex((p) => p.id === updated.id);
    if (idx >= 0) {
      db.playlists[idx] = updated;
    } else {
      db.playlists.unshift(updated);
    }
    this.persist();
    return updated;
  }

  deletePlaylist(id: string): void {
    const db = this.load();
    db.playlists = db.playlists.filter((p) => p.id !== id);
    this.persist();
  }

  buildBackupPayload() {
    const db = this.load();
    return {
      format: 'cadence-backup',
      version: 1,
      appVersion: app.getVersion(),
      exportedAt: Date.now(),
      songs: db.songs,
      playlists: db.playlists,
      sessions: db.sessions,
      settings: db.settings,
    };
  }

  mergeBackupPayload(payload: any): { songs: number; playlists: number; sessions: number } {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid backup file format.');
    }
    const inSongs = Array.isArray(payload.songs) ? payload.songs : [];
    const inPlaylists = Array.isArray(payload.playlists) ? payload.playlists : [];
    const inSessions = Array.isArray(payload.sessions) ? payload.sessions : [];
    if (!inSongs.length && !inPlaylists.length && !inSessions.length) {
      if (
        !Array.isArray(payload.songs) &&
        !Array.isArray(payload.playlists) &&
        !Array.isArray(payload.sessions)
      ) {
        throw new Error('Backup file does not contain songs, playlists, or sessions.');
      }
    }

    const db = this.load();
    const existingSongIds = new Set(db.songs.map((s) => s.id));
    let addedSongs = 0;
    for (const s of inSongs) {
      if (!s || typeof s !== 'object' || !s.id || existingSongIds.has(s.id)) continue;
      db.songs.push(s);
      existingSongIds.add(s.id);
      addedSongs++;
    }

    const playlistById = new Map<string, any>(db.playlists.map((p) => [p.id, p]));
    let addedPlaylists = 0;
    for (const p of inPlaylists) {
      if (!p || typeof p !== 'object' || !p.id) continue;
      const incomingIds = Array.isArray(p.songIds) ? p.songIds.filter((x: any) => typeof x === 'string') : [];
      const existing = playlistById.get(p.id);
      if (existing) {
        const merged = Array.from(new Set([...(Array.isArray(existing.songIds) ? existing.songIds : []), ...incomingIds]));
        if (merged.length !== (existing.songIds?.length || 0)) {
          existing.songIds = merged;
          existing.updatedAt = Math.max(existing.updatedAt || 0, p.updatedAt || Date.now());
        }
      } else {
        const created = {
          ...p,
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
        const maxScore = songSessions.reduce((m, s) => Math.max(m, Math.round(s.overallScore || 0)), 0);
        if (maxScore > 0) {
          song.bestScore = Math.max(song.bestScore || 0, maxScore);
        }
      }
    }

    this.persist();
    return { songs: addedSongs, playlists: addedPlaylists, sessions: addedSessions };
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
