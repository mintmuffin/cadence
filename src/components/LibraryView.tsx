import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus,
  Play,
  Trash2,
  Waves,
  FileAudio,
  FileText,
  Sparkles,
  Search,
  CheckCircle2,
  X,
  Upload,
  Wand2,
  ListMusic,
  ListPlus,
  BarChart3,
  Check,
  FolderPlus,
} from 'lucide-react';
import { Playlist, PracticeSession, SongRecord } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { runSmartPhaseInversion } from '../audio/phaseInvert';
import { extractMelodyFromAcapella } from '../audio/yin';
import { runMdxCleanVocals } from '../audio/aiHelpers';
import { parseKaraokeMidi, parseUltraStarTxt } from '../audio/karaokeImport';
import { formatTime, uid } from '../utils/music';
import { M3ELoadingIndicator, ShapeBadge } from './ExpressiveShapes';
import { isAndroidApp } from '../platform/cadenceBridge';

interface LibraryViewProps {
  songs: SongRecord[];
  activeSongId: string;
  playlists?: Playlist[];
  sessions?: PracticeSession[];
  queueIds?: string[];
  onSelectSong: (song: SongRecord) => void;
  onSaveSong: (song: SongRecord) => Promise<void>;
  onDeleteSong: (songId: string) => Promise<void>;
  onSavePlaylist?: (playlist: Playlist) => Promise<void>;
  onDeletePlaylist?: (playlistId: string) => Promise<void>;
  onToggleQueue?: (song: SongRecord) => void;
  onClearQueue?: () => void;
  onOpenStats?: (song: SongRecord) => void;
  onOpenLyrics: (song: SongRecord) => void;
  onOpenSyncLab: (song: SongRecord) => void;
  showAddModal: boolean;
  onCloseAddModal: () => void;
  onOpenAddModal: () => void;
  onOpenAutoSearch?: () => void;
  initialAudioPath?: string | null;
  pitchEngine: 'fcpe' | 'swiftf0';
}

type SortKey = 'recent' | 'best' | 'alpha' | 'mostSung';

export const LibraryView: React.FC<LibraryViewProps> = ({
  songs,
  activeSongId,
  playlists = [],
  sessions = [],
  queueIds = [],
  onSelectSong,
  onSaveSong,
  onDeleteSong,
  onSavePlaylist,
  onDeletePlaylist,
  onToggleQueue,
  onClearQueue,
  onOpenStats,
  onOpenLyrics,
  onOpenSyncLab,
  showAddModal,
  onCloseAddModal,
  onOpenAddModal,
  onOpenAutoSearch,
  initialAudioPath,
  pitchEngine,
}) => {
  const mobile = isAndroidApp();
  const [filterText, setFilterText] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('all');
  const [confirmDelete, setConfirmDelete] = useState<SongRecord | null>(null);
  const [confirmDeletePlaylist, setConfirmDeletePlaylist] = useState<Playlist | null>(null);
  const [showCreatePlaylist, setShowCreatePlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [playlistModalSong, setPlaylistModalSong] = useState<SongRecord | null>(null);

  // Add song wizard state
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [isrc, setIsrc] = useState('');
  const [durationSec, setDurationSec] = useState(0);
  const [coverDataUrl, setCoverDataUrl] = useState<string | undefined>();
  const [fullPath, setFullPath] = useState<string | null>(null);
  const [instPath, setInstPath] = useState<string | null>(null);
  const [acapellaPath, setAcapellaPath] = useState<string | null>(null);
  const [highPass, setHighPass] = useState(true);
  const [runYin, setRunYin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState('');

  // Prefill full song path when shared from Android ACTION_SEND
  useEffect(() => {
    if (!initialAudioPath) return;
    setFullPath(initialAudioPath);
    window.cadence.files.extractMetadata(initialAudioPath).then((meta) => {
      setTitle(meta.title || '');
      setArtist(meta.artist || '');
      if (meta.album) setAlbum(meta.album);
      if (meta.isrc) setIsrc(meta.isrc);
      if (meta.durationSec) setDurationSec(meta.durationSec);
      if (meta.coverDataUrl) setCoverDataUrl(meta.coverDataUrl);
    }).catch(() => {});
  }, [initialAudioPath]);

  const resetForm = () => {
    setTitle('');
    setArtist('');
    setAlbum('');
    setIsrc('');
    setDurationSec(0);
    setCoverDataUrl(undefined);
    setFullPath(null);
    setInstPath(null);
    setAcapellaPath(null);
    setError('');
    setProgressMsg('');
    setProgressPct(0);
  };

  const pickFile = async (role: 'full' | 'inst' | 'acapella') => {
    const picked = await window.cadence.files.pickAudioFile(
      role === 'full'
        ? 'Select Full Song (with vocals)'
        : role === 'inst'
          ? 'Select Instrumental / Karaoke Track'
          : 'Select Acapella / Vocal Stem'
    );
    if (!picked) return;
    if (role === 'full') {
      setFullPath(picked);
      const meta = await window.cadence.files.extractMetadata(picked);
      if (!title) setTitle(meta.title);
      if (!artist) setArtist(meta.artist);
      if (!album && meta.album) setAlbum(meta.album);
      if (!isrc && meta.isrc) setIsrc(meta.isrc);
      if (meta.durationSec) setDurationSec(meta.durationSec);
      if (meta.coverDataUrl) setCoverDataUrl(meta.coverDataUrl);
    } else if (role === 'inst') {
      setInstPath(picked);
      if (!fullPath) {
        const meta = await window.cadence.files.extractMetadata(picked);
        if (!title) setTitle(meta.title);
        if (!artist) setArtist(meta.artist);
        if (meta.durationSec) setDurationSec(meta.durationSec);
        if (meta.coverDataUrl) setCoverDataUrl(meta.coverDataUrl);
      }
    } else {
      setAcapellaPath(picked);
    }
  };

  const handleCreateSong = async () => {
    if (!fullPath && !instPath) {
      setError('Please pick at least a Full Song or an Instrumental file.');
      return;
    }
    setBusy(true);
    setError('');
    const songId = uid('song');
    try {
      setProgressMsg('Copying audio to local library…');
      setProgressPct(10);

      let storedFull: string | undefined;
      let storedInst: string | undefined;
      let storedGuide: string | undefined;
      let guideSource: SongRecord['guideSource'] = 'none';
      let phaseMeta: SongRecord['phaseMeta'];
      let guideBuf: AudioBuffer | null = null;
      let dur = durationSec;

      if (fullPath) {
        storedFull = await window.cadence.files.importAudioToLibrary(songId, fullPath, 'full');
      }
      if (instPath) {
        storedInst = await window.cadence.files.importAudioToLibrary(songId, instPath, 'inst');
      }
      if (acapellaPath) {
        storedGuide = await window.cadence.files.importAudioToLibrary(songId, acapellaPath, 'guide');
        guideSource = 'provided-acapella';
        const gUrl = await window.cadence.files.getMediaUrl(storedGuide);
        guideBuf = await audioEngine.decodeFromMediaUrl(gUrl);
        dur = dur || Math.round(guideBuf.duration);
      }

      // Smart H(f) Phase Inversion when we have BOTH Full + Instrumental!
      let alignedInstBuf: AudioBuffer | null = null;
      if (storedFull && storedInst && !storedGuide) {
        setProgressMsg('Decoding waveforms for Spectral H(f) Phase Inversion…');
        setProgressPct(22);
        const [fUrl, iUrl] = await Promise.all([
          window.cadence.files.getMediaUrl(storedFull),
          window.cadence.files.getMediaUrl(storedInst),
        ]);
        const [fBuf, iBuf] = await Promise.all([
          audioEngine.decodeFromMediaUrl(fUrl),
          audioEngine.decodeFromMediaUrl(iUrl),
        ]);
        alignedInstBuf = iBuf;
        dur = Math.round(Math.max(fBuf.duration, iBuf.duration));

        const res = await runSmartPhaseInversion(fBuf, iBuf, {
          manualOffsetMs: 0,
          highPassHz: highPass ? 75 : 0,
          useSpectralMatch: true,
          mode: 'full-minus-inst',
          onProgress: (msg, pct) => {
            setProgressMsg(msg);
            setProgressPct(22 + Math.round(pct * 0.48));
          },
        });

        storedGuide = await window.cadence.files.saveWavBuffer(songId, 'guide_phase_inverted.wav', res.wavBuffer);
        guideSource = 'phase-inversion';
        phaseMeta = res.meta;
        guideBuf = res.audioBuffer;
      } else if (storedFull && !storedInst && !storedGuide) {
        // On Android, fast Center-Cancel DSP; on Desktop, Kim_Vocal_2.onnx!
        setProgressMsg(mobile ? 'Extracting vocal guide (Fast Center-Cancel DSP)…' : 'Separating vocals + instrumental (Kim_Vocal_2 AI)…');
        setProgressPct(20);
        const fUrl = await window.cadence.files.getMediaUrl(storedFull);
        const fBuf = await audioEngine.decodeFromMediaUrl(fUrl);
        dur = Math.round(fBuf.duration);
        const sep = await runMdxCleanVocals(fBuf, (pct, stage) => {
          setProgressMsg(stage);
          setProgressPct(20 + Math.round(pct * 0.55));
        });
        storedGuide = await window.cadence.files.saveWavBuffer(songId, 'guide_ai_mdx.wav', sep.wavBuffer);
        if (sep.instWavBuffer) {
          storedInst = await window.cadence.files.saveWavBuffer(songId, 'inst_ai_mdx.wav', sep.instWavBuffer);
        }
        guideSource = 'ai-mdx';
        guideBuf = sep.audioBuffer;
      }

      // Neural singing-voice pitch extraction (FCPE or SwiftF0 + V/I SNR gating!)
      let referencePitch: SongRecord['referencePitch'];
      let noteBlocks: SongRecord['noteBlocks'];
      let noteSource: SongRecord['noteSource'] = 'none';

      if (guideBuf && runYin) {
        setProgressMsg(mobile ? 'Extracting singing pitch (SwiftF0 AI)…' : `Extracting singing pitch (${pitchEngine.toUpperCase()} AI + SNR gate)…`);
        const extracted = await extractMelodyFromAcapella(
          guideBuf,
          (p) => setProgressPct(75 + Math.round(p * 0.22)),
          { engine: mobile ? 'swiftf0' : pitchEngine, instBuffer: alignedInstBuf, instOffsetMs: phaseMeta?.offsetMs ?? 0 }
        );
        referencePitch = extracted.pitch;
        noteBlocks = extracted.notes;
        noteSource = extracted.engine;
      }

      // Fetch artwork automatically via iTunes Search if embedded cover wasn't present
      let coverUrl: string | undefined;
      if (!coverDataUrl && title.trim()) {
        try {
          const found = await window.cadence.lyrics.searchMetadataArtwork({
            title: title.trim(),
            artist: artist.trim(),
          });
          if (found) coverUrl = found;
        } catch {
          // offline fine
        }
      }

      const now = Date.now();
      const record: SongRecord = {
        id: songId,
        title: title.trim() || 'Untitled Song',
        artist: artist.trim() || 'Unknown Artist',
        album: album.trim() || undefined,
        isrc: isrc.trim() || undefined,
        durationSec: dur || 180,
        coverDataUrl,
        coverUrl,
        createdAt: now,
        updatedAt: now,
        fullAudioPath: storedFull,
        instAudioPath: storedInst,
        guideAudioPath: storedGuide,
        instOffsetMs: phaseMeta?.offsetMs ?? 0,
        guideSource,
        phaseMeta,
        referencePitch,
        noteBlocks,
        noteSource,
        practiceCount: 0,
      };

      await onSaveSong(record);
      onSelectSong(record);
      resetForm();
      onCloseAddModal();
    } catch (e: any) {
      setError(e?.message || 'Failed to add song.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportKaraokeNotes = async (song: SongRecord) => {
    const pick = await window.cadence.files.pickBinaryFile(
      [{ name: 'Karaoke Notes (UltraStar / MIDI)', extensions: ['txt', 'kar', 'mid', 'midi'] }],
      'Import UltraStar .txt or Karaoke MIDI (.kar/.mid)'
    );
    if (!pick) return;
    try {
      const ext = pick.name.split('.').pop()?.toLowerCase() || '';
      const rawBytes = Uint8Array.from(atob(pick.base64), (c) => c.charCodeAt(0));
      const data =
        ext === 'txt'
          ? parseUltraStarTxt(new TextDecoder('utf-8').decode(rawBytes))
          : parseKaraokeMidi(rawBytes.buffer);

      const updated: SongRecord = {
        ...song,
        noteBlocks: data.notes,
        referencePitch: data.pitch,
        noteSource: data.source,
        lyrics: data.lyrics.lines.length > 0 ? data.lyrics : song.lyrics,
        updatedAt: Date.now(),
      };
      await onSaveSong(updated);
      onSelectSong(updated);
    } catch (e: any) {
      alert(`Could not import karaoke file: ${e?.message || e}`);
    }
  };

  // Reset active playlist filter if that playlist was removed
  useEffect(() => {
    if (selectedPlaylistId !== 'all' && !playlists.some((p) => p.id === selectedPlaylistId)) {
      setSelectedPlaylistId('all');
    }
  }, [playlists, selectedPlaylistId]);

  const statsBySong = useMemo(() => {
    const map = new Map<string, { bestScore: number; count: number }>();
    for (const s of sessions) {
      const cur = map.get(s.songId) || { bestScore: 0, count: 0 };
      cur.count += 1;
      if (s.overallScore > cur.bestScore) cur.bestScore = s.overallScore;
      map.set(s.songId, cur);
    }
    return map;
  }, [sessions]);

  const selectedPlaylist = playlists.find((p) => p.id === selectedPlaylistId) || null;

  const visibleSongs = useMemo(() => {
    const term = filterText.trim().toLowerCase();
    const list = songs.filter((s) => {
      if (selectedPlaylist && !selectedPlaylist.songIds.includes(s.id)) return false;
      if (!term) return true;
      return `${s.title} ${s.artist}`.toLowerCase().includes(term);
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      const sa = statsBySong.get(a.id);
      const sb = statsBySong.get(b.id);
      if (sortBy === 'alpha') {
        return a.title.localeCompare(b.title);
      }
      if (sortBy === 'best') {
        const ba = sa ? sa.bestScore : (a.bestScore ?? 0);
        const bb = sb ? sb.bestScore : (b.bestScore ?? 0);
        if (bb !== ba) return bb - ba;
        return a.title.localeCompare(b.title);
      }
      if (sortBy === 'mostSung') {
        const ca = Math.max(sa?.count ?? 0, a.practiceCount ?? 0);
        const cb = Math.max(sb?.count ?? 0, b.practiceCount ?? 0);
        if (cb !== ca) return cb - ca;
        return b.updatedAt - a.updatedAt;
      }
      // recent
      return b.updatedAt - a.updatedAt;
    });
    return sorted;
  }, [songs, selectedPlaylist, filterText, sortBy, statsBySong]);

  const handleCreatePlaylist = async () => {
    const clean = newPlaylistName.trim();
    if (!clean || !onSavePlaylist) return;
    const now = Date.now();
    const created: Playlist = {
      id: uid('pl'),
      name: clean,
      songIds: playlistModalSong ? [playlistModalSong.id] : [],
      createdAt: now,
      updatedAt: now,
    };
    await onSavePlaylist(created);
    setNewPlaylistName('');
    setShowCreatePlaylist(false);
    if (!playlistModalSong) {
      setSelectedPlaylistId(created.id);
    }
  };

  const handleToggleSongInPlaylist = async (pl: Playlist, songId: string) => {
    if (!onSavePlaylist) return;
    const exists = pl.songIds.includes(songId);
    const nextIds = exists ? pl.songIds.filter((id) => id !== songId) : [...pl.songIds, songId];
    await onSavePlaylist({ ...pl, songIds: nextIds, updatedAt: Date.now() });
  };

  return (
    <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: mobile ? 14 : 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 34, fontWeight: 800, letterSpacing: '-0.03em' }}>Your Song Library</h1>
          {!mobile && (
            <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--md-on-surface-variant)' }}>
              Pair songs with instrumentals for automatic phase-inverted guides, organize setlists, or drop in UltraStar / MIDI notes.
            </p>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', width: mobile ? '100%' : 'auto' }}>
          {onOpenAutoSearch && (
            <button className="btn-primary" style={{ flex: mobile ? 1 : undefined }} onClick={onOpenAutoSearch}>
              <Wand2 size={17} /> Auto Search
            </button>
          )}
          <button
            className={onOpenAutoSearch ? 'btn-tonal' : 'btn-primary'}
            style={{ flex: mobile ? 1 : undefined }}
            onClick={onOpenAddModal}
          >
            <Plus size={18} /> {mobile ? 'Add Audio' : 'Add Song + Instrumental'}
          </button>
        </div>
      </div>

      {/* Playlists / Setlists Chip Bar */}
      {(onSavePlaylist || playlists.length > 0 || queueIds.length > 0) && (
        <div className="playlist-bar" role="tablist" aria-label="Playlists">
          <button
            type="button"
            className={`playlist-chip ${selectedPlaylistId === 'all' ? 'active' : ''}`}
            onClick={() => setSelectedPlaylistId('all')}
          >
            All Songs <span className="tabular playlist-count">{songs.length}</span>
          </button>
          {playlists.map((pl) => {
            const active = selectedPlaylistId === pl.id;
            const liveCount = pl.songIds.filter((id) => songs.some((s) => s.id === id)).length;
            return (
              <div key={pl.id} className={`playlist-chip-wrap ${active ? 'active' : ''}`}>
                <button
                  type="button"
                  className={`playlist-chip ${active ? 'active' : ''}`}
                  onClick={() => setSelectedPlaylistId(pl.id)}
                >
                  <ListMusic size={12} />
                  <span>{pl.name}</span>
                  <span className="tabular playlist-count">{liveCount}</span>
                </button>
                {active && onDeletePlaylist && (
                  <button
                    type="button"
                    className="playlist-chip-del"
                    title={`Delete playlist "${pl.name}"`}
                    onClick={() => setConfirmDeletePlaylist(pl)}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
          {onSavePlaylist && (
            <button
              type="button"
              className="playlist-chip create"
              onClick={() => {
                setNewPlaylistName('');
                setShowCreatePlaylist(true);
              }}
            >
              <FolderPlus size={13} /> Create Playlist
            </button>
          )}
          {queueIds.length > 0 && (
            <div className="playlist-queue-pill">
              <ListPlus size={12} />
              <span className="tabular">Up Next: {queueIds.length}</span>
              {onClearQueue && (
                <button type="button" className="playlist-chip-del" title="Clear queue" onClick={onClearQueue}>
                  <X size={12} />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Filter + Sort Row */}
      {songs.length > 1 && (
        <div className="library-controls-row">
          <input
            className="m3-input"
            style={{ flex: 1, minWidth: 160 }}
            placeholder="Filter library by title or artist…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <select
            className="m3-select library-sort-select"
            aria-label="Sort songs"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
          >
            <option value="recent">Sort: Recent</option>
            <option value="best">Sort: Best Score</option>
            <option value="alpha">Sort: A–Z</option>
            <option value="mostSung">Sort: Most Sung</option>
          </select>
        </div>
      )}

      {/* Song Grid */}
      {visibleSongs.length === 0 ? (
        <div className="expressive-card" style={{ textAlign: 'center', padding: 34, color: 'var(--md-on-surface-variant)' }}>
          {selectedPlaylist
            ? `No songs in "${selectedPlaylist.name}" yet — tap the Playlist icon on any song card to add it.`
            : 'No songs match your filter.'}
        </div>
      ) : (
      <div className="song-grid">
        {visibleSongs.map((song) => {
          const isCurrent = song.id === activeSongId;
          const cover = song.coverDataUrl || song.coverUrl;
          const qIdx = queueIds.indexOf(song.id);
          const isQueued = qIdx >= 0;
          const songStats = statsBySong.get(song.id);
          const displayBest = songStats ? Math.round(songStats.bestScore) : song.bestScore ? Math.round(song.bestScore) : null;
          const memberCount = playlists.filter((p) => p.songIds.includes(song.id)).length;
          return (
            <div
              key={song.id}
              className="expressive-card interactive"
              style={{
                padding: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
                borderColor: isCurrent ? 'var(--md-primary)' : undefined,
                boxShadow: isCurrent ? '0 0 0 1px var(--md-primary), 0 12px 30px rgba(0,0,0,0.3)' : undefined,
              }}
            >
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                {cover ? (
                  <img
                    src={cover}
                    alt={song.title}
                    style={{ width: 64, height: 64, borderRadius: 20, objectFit: 'cover', flexShrink: 0 }}
                  />
                ) : (
                  <ShapeBadge shape={song.isDemo ? 'clover4' : 'cookie7'} size={64} fill="var(--md-primary-container)">
                    <FileAudio size={24} color="var(--md-on-primary-container)" />
                  </ShapeBadge>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {song.title}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
                    {song.artist} · <span className="tabular">{formatTime(song.durationSec)}</span>
                    {displayBest !== null && (
                      <> · <span className="tabular" style={{ color: 'var(--pitch-hit)', fontWeight: 700 }}>Best {displayBest}</span></>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {song.guideSource === 'hybrid-mdx' && (
                      <span className="chip hit"><Sparkles size={11} /> Hybrid MDX</span>
                    )}
                    {song.guideSource === 'ai-mdx' && (
                      <span className="chip hit"><Sparkles size={11} /> {mobile ? 'Center-Cancel' : 'MDX AI'}</span>
                    )}
                    {song.guideSource === 'phase-inversion' && song.phaseMeta && (
                      <span className={`chip ${song.phaseMeta.nullQuality >= 60 ? 'hit' : 'close'}`}>
                        <Waves size={11} /> Null {song.phaseMeta.nullQuality}%
                      </span>
                    )}
                    {song.guideSource === 'provided-acapella' && <span className="chip hit">Acapella</span>}
                    {song.lyrics && (
                      <span className="chip primary">
                        {song.lyrics.syncKind === 'word' ? 'Word Sync' : 'Synced'}
                      </span>
                    )}
                    {song.noteSource && song.noteSource !== 'none' && (
                      <span className={`chip ${song.noteSource === 'fcpe' || song.noteSource === 'swiftf0' ? 'hit' : ''}`}>
                        {song.noteSource === 'ultrastar'
                          ? 'UltraStar Notes'
                          : song.noteSource === 'midi'
                            ? 'MIDI Notes'
                            : song.noteSource === 'fcpe'
                              ? `FCPE AI (${song.noteBlocks?.length || 0})`
                              : song.noteSource === 'swiftf0'
                                ? `SwiftF0 AI (${song.noteBlocks?.length || 0})`
                                : song.noteSource === 'demo'
                                  ? 'Demo Notes'
                                  : `${song.noteBlocks?.length || 0} YIN Notes`}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn-primary" style={{ flex: 1, minWidth: 88, padding: '9px 14px', fontSize: 13 }} onClick={() => onSelectSong(song)}>
                  <Play size={14} fill="currentColor" /> Sing
                </button>
                {onToggleQueue && (
                  <button
                    className={`btn-glass ${isQueued ? 'active' : ''}`}
                    style={{ padding: '9px 11px', fontSize: 12 }}
                    onClick={() => onToggleQueue(song)}
                    title={isQueued ? `Remove from queue (#${qIdx + 1})` : 'Add to Up Next queue'}
                  >
                    {isQueued ? <Check size={13} /> : <ListPlus size={14} />}
                    {isQueued ? `#${qIdx + 1}` : '+ Queue'}
                  </button>
                )}
                {onOpenStats && (
                  <button
                    className="btn-glass"
                    style={{ padding: '9px 11px', fontSize: 12 }}
                    onClick={() => onOpenStats(song)}
                    title="Song Stats & History"
                  >
                    <BarChart3 size={14} />
                  </button>
                )}
                {onSavePlaylist && (
                  <button
                    className={`btn-glass ${memberCount > 0 ? 'active' : ''}`}
                    style={{ padding: '9px 11px', fontSize: 12 }}
                    onClick={() => setPlaylistModalSong(song)}
                    title="Add / remove from playlists"
                  >
                    <ListMusic size={14} />
                    {memberCount > 0 ? memberCount : ''}
                  </button>
                )}
                <button className="btn-glass" style={{ padding: '9px 12px', fontSize: 12 }} onClick={() => onOpenLyrics(song)} title="Search lyrics on all 7 platforms">
                  <Search size={14} /> Lyrics
                </button>
                <button className="btn-glass" style={{ padding: '9px 12px', fontSize: 12 }} onClick={() => handleImportKaraokeNotes(song)} title="Import UltraStar .txt or Karaoke MIDI">
                  <FileText size={14} />
                </button>
                {song.fullAudioPath && song.instAudioPath && (
                  <button
                    className="btn-glass"
                    style={{ padding: '9px 12px', fontSize: 12 }}
                    onClick={() => onOpenSyncLab(song)}
                    title="Auto-align or manually sync Official + Instrumental"
                  >
                    <Waves size={14} /> Sync
                  </button>
                )}
                {!song.isDemo && (
                  <button className="btn-glass" style={{ padding: '9px 11px', fontSize: 12, color: 'var(--pitch-miss)' }} onClick={() => setConfirmDelete(song)} title="Delete song">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Add Song + Instrumental Modal — portaled to document.body so bottom nav can NEVER overlap it! */}
      {createPortal(
        <AnimatePresence>
          {showAddModal && (
            <div className="modal-backdrop" onClick={() => !busy && onCloseAddModal()}>
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 18 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 360, damping: 26 }}
                className="modal-sheet glass-strong"
                onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(680px, 94vw)' }}
              >
                <div className="modal-header">
                  <div className="modal-header-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <h2 style={{ margin: 0, fontSize: mobile ? 18 : 21, fontWeight: 800 }}>Add Song &amp; Vocal Guide</h2>
                      <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                        Pair Full + Instrumental for instant Smart Phase Inversion
                      </p>
                    </div>
                    <button className="btn-icon" style={{ flexShrink: 0 }} disabled={busy} onClick={onCloseAddModal}>
                      <X size={18} />
                    </button>
                  </div>
                </div>

                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {error && <div className="chip miss" style={{ padding: '10px 14px', fontSize: 12, borderRadius: 14, whiteSpace: 'pre-wrap' }}>{error}</div>}

                  {/* File Picker Slots */}
                  <div className="grid-2">
                    <button
                      className="expressive-card"
                      style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        padding: 14,
                        borderColor: fullPath ? 'var(--pitch-hit)' : 'var(--md-glass-border)',
                      }}
                      onClick={() => pickFile('full')}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 13 }}>
                        {fullPath ? <CheckCircle2 size={16} color="var(--pitch-hit)" /> : <Upload size={16} color="var(--md-primary)" />}
                        Full Song (with vocals)
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 6, wordBreak: 'break-all' }}>
                        {fullPath ? fullPath.split(/[\\/]/).pop() : `${mobile ? 'Tap' : 'Click'} to pick MP3, WAV, FLAC, M4A, OGG`}
                      </div>
                    </button>

                    <button
                      className="expressive-card"
                      style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        padding: 14,
                        borderColor: instPath ? 'var(--pitch-hit)' : 'var(--md-glass-border)',
                      }}
                      onClick={() => pickFile('inst')}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 13 }}>
                        {instPath ? <CheckCircle2 size={16} color="var(--pitch-hit)" /> : <Waves size={16} color="var(--md-tertiary)" />}
                        Instrumental Track
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 6, wordBreak: 'break-all' }}>
                        {instPath ? instPath.split(/[\\/]/).pop() : 'Optional — enables automatic phase inversion'}
                      </div>
                    </button>
                  </div>

                  <button
                    className="btn-glass"
                    style={{ justifyContent: 'flex-start', padding: '10px 14px' }}
                    onClick={() => pickFile('acapella')}
                  >
                    <Sparkles size={15} color="var(--md-primary)" />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {acapellaPath
                        ? `Using Acapella: ${acapellaPath.split(/[\\/]/).pop()}`
                        : 'Or pick a ready Acapella / Vocal Stem (optional)'}
                    </span>
                  </button>

                  {/* Metadata */}
                  <div className="grid-2">
                    <input className="m3-input" placeholder="Song Title" value={title} onChange={(e) => setTitle(e.target.value)} />
                    <input className="m3-input" placeholder="Artist Name" value={artist} onChange={(e) => setArtist(e.target.value)} />
                    <input className="m3-input" placeholder="Album (optional)" value={album} onChange={(e) => setAlbum(e.target.value)} />
                    <input className="m3-input" placeholder="ISRC (optional, helps lrc.red)" value={isrc} onChange={(e) => setIsrc(e.target.value)} />
                  </div>

                  {/* Phase Inversion DSP toggles */}
                  <div className="expressive-card" style={{ padding: 13, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700 }}>75 Hz High-Pass (cuts kick-drum bleed)</span>
                      <button
                        className={`connected-btn ${highPass ? 'active' : ''}`}
                        style={{ borderRadius: 99, padding: '5px 13px', flexShrink: 0 }}
                        onClick={() => setHighPass((v) => !v)}
                      >
                        {highPass ? 'ON' : 'OFF'}
                      </button>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                        Auto-extract Pitch Notes ({mobile ? 'SwiftF0 AI' : `${pitchEngine.toUpperCase()} AI`})
                      </span>
                      <button
                        className={`connected-btn ${runYin ? 'active' : ''}`}
                        style={{ borderRadius: 99, padding: '5px 13px', flexShrink: 0 }}
                        onClick={() => setRunYin((v) => !v)}
                      >
                        {runYin ? 'ON' : 'OFF'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Sticky non-scrolling footer so Save button is ALWAYS clickable above the safe area */}
                <div className="modal-footer">
                  {busy && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 16, background: 'var(--md-primary-soft)' }}>
                      <M3ELoadingIndicator size={28} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{progressMsg}</div>
                        <div style={{ height: 5, marginTop: 5, borderRadius: 99, background: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
                          <div style={{ width: `${progressPct}%`, height: '100%', background: 'var(--md-primary)', transition: 'width 0.2s ease' }} />
                        </div>
                      </div>
                    </div>
                  )}
                  <button className="btn-primary" style={{ width: '100%' }} disabled={busy} onClick={handleCreateSong}>
                    {busy ? 'Processing…' : 'Save to Library & Generate Guide'}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Confirm Delete Modal — portaled to document.body */}
      {createPortal(
        <AnimatePresence>
          {confirmDelete && (
            <div className="modal-backdrop" onClick={() => setConfirmDelete(null)}>
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="modal-sheet glass-strong"
                onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(420px, 94vw)' }}
              >
                <div className="modal-header">
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Delete Song?</h2>
                  <button className="btn-icon" onClick={() => setConfirmDelete(null)}>
                    <X size={17} />
                  </button>
                </div>
                <div className="modal-body" style={{ fontSize: 13.5, color: 'var(--md-on-surface-variant)' }}>
                  Remove <strong>{confirmDelete.title}</strong> and its audio files and recordings from this device?
                </div>
                <div className="modal-footer" style={{ flexDirection: 'row', gap: 10 }}>
                  <button className="btn-glass" style={{ flex: 1 }} onClick={() => setConfirmDelete(null)}>
                    Cancel
                  </button>
                  <button
                    className="btn-primary"
                    style={{ flex: 1, background: '#e54865', color: '#fff', boxShadow: 'none' }}
                    onClick={() => {
                      const id = confirmDelete.id;
                      setConfirmDelete(null);
                      onDeleteSong(id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Create Playlist Modal — portaled to document.body */}
      {createPortal(
        <AnimatePresence>
          {showCreatePlaylist && (
            <div className="modal-backdrop" onClick={() => setShowCreatePlaylist(false)}>
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="modal-sheet glass-strong"
                onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(420px, 94vw)' }}
              >
                <div className="modal-header">
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Create Playlist</h2>
                  <button className="btn-icon" onClick={() => setShowCreatePlaylist(false)}>
                    <X size={17} />
                  </button>
                </div>
                <div className="modal-body">
                  <input
                    className="m3-input"
                    autoFocus
                    placeholder="Setlist name (e.g. Friday Karaoke, Warmups)"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newPlaylistName.trim()) handleCreatePlaylist();
                    }}
                  />
                </div>
                <div className="modal-footer" style={{ flexDirection: 'row', gap: 10 }}>
                  <button className="btn-glass" style={{ flex: 1 }} onClick={() => setShowCreatePlaylist(false)}>
                    Cancel
                  </button>
                  <button
                    className="btn-primary"
                    style={{ flex: 1 }}
                    disabled={!newPlaylistName.trim()}
                    onClick={handleCreatePlaylist}
                  >
                    Create
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Confirm Delete Playlist Modal — portaled to document.body */}
      {createPortal(
        <AnimatePresence>
          {confirmDeletePlaylist && (
            <div className="modal-backdrop" onClick={() => setConfirmDeletePlaylist(null)}>
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="modal-sheet glass-strong"
                onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(420px, 94vw)' }}
              >
                <div className="modal-header">
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Delete Playlist?</h2>
                  <button className="btn-icon" onClick={() => setConfirmDeletePlaylist(null)}>
                    <X size={17} />
                  </button>
                </div>
                <div className="modal-body" style={{ fontSize: 13.5, color: 'var(--md-on-surface-variant)' }}>
                  Delete setlist <strong>{confirmDeletePlaylist.name}</strong>? Your songs will stay safely in your library.
                </div>
                <div className="modal-footer" style={{ flexDirection: 'row', gap: 10 }}>
                  <button className="btn-glass" style={{ flex: 1 }} onClick={() => setConfirmDeletePlaylist(null)}>
                    Cancel
                  </button>
                  <button
                    className="btn-primary"
                    style={{ flex: 1, background: '#e54865', color: '#fff', boxShadow: 'none' }}
                    onClick={async () => {
                      const id = confirmDeletePlaylist.id;
                      setConfirmDeletePlaylist(null);
                      await onDeletePlaylist?.(id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Manage Song Playlists Modal — portaled to document.body */}
      {createPortal(
        <AnimatePresence>
          {playlistModalSong && (
            <div className="modal-backdrop" onClick={() => setPlaylistModalSong(null)}>
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                className="modal-sheet glass-strong"
                onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(440px, 94vw)' }}
              >
                <div className="modal-header">
                  <div style={{ minWidth: 0 }}>
                    <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Playlists</h2>
                    <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {playlistModalSong.title}
                    </p>
                  </div>
                  <button className="btn-icon" onClick={() => setPlaylistModalSong(null)}>
                    <X size={17} />
                  </button>
                </div>
                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {playlists.length === 0 ? (
                    <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', textAlign: 'center', padding: '12px 0' }}>
                      No playlists yet — create one below!
                    </div>
                  ) : (
                    playlists.map((pl) => {
                      const inPl = pl.songIds.includes(playlistModalSong.id);
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          className={`btn-glass ${inPl ? 'active' : ''}`}
                          style={{ justifyContent: 'space-between', width: '100%', padding: '11px 14px' }}
                          onClick={() => handleToggleSongInPlaylist(pl, playlistModalSong.id)}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <ListMusic size={15} /> {pl.name}
                          </span>
                          {inPl && <Check size={16} />}
                        </button>
                      );
                    })
                  )}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                    <input
                      className="m3-input"
                      style={{ flex: 1 }}
                      placeholder="New playlist name…"
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newPlaylistName.trim()) handleCreatePlaylist();
                      }}
                    />
                    <button
                      type="button"
                      className="btn-tonal"
                      disabled={!newPlaylistName.trim()}
                      onClick={handleCreatePlaylist}
                    >
                      <Plus size={15} /> Add
                    </button>
                  </div>
                </div>
                <div className="modal-footer">
                  <button className="btn-primary" style={{ width: '100%' }} onClick={() => setPlaylistModalSong(null)}>
                    Done
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
};
