import React, { useState } from 'react';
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
} from 'lucide-react';
import { SongRecord } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { runSmartPhaseInversion } from '../audio/phaseInvert';
import { extractMelodyFromAcapella } from '../audio/yin';
import { runMdxCleanVocals } from '../audio/aiHelpers';
import { parseKaraokeMidi, parseUltraStarTxt } from '../audio/karaokeImport';
import { formatTime, uid } from '../utils/music';
import { M3ELoadingIndicator, ShapeBadge } from './ExpressiveShapes';

interface LibraryViewProps {
  songs: SongRecord[];
  activeSongId: string;
  onSelectSong: (song: SongRecord) => void;
  onSaveSong: (song: SongRecord) => Promise<void>;
  onDeleteSong: (songId: string) => Promise<void>;
  onOpenLyrics: (song: SongRecord) => void;
  onOpenSyncLab: (song: SongRecord) => void;
  showAddModal: boolean;
  onCloseAddModal: () => void;
  onOpenAddModal: () => void;
  pitchEngine: 'fcpe' | 'swiftf0';
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  songs,
  activeSongId,
  onSelectSong,
  onSaveSong,
  onDeleteSong,
  onOpenLyrics,
  onOpenSyncLab,
  showAddModal,
  onCloseAddModal,
  onOpenAddModal,
  pitchEngine,
}) => {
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
  const [manualNudgeMs, setManualNudgeMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState('');

  // Re-phase existing song lab modal
  const [labSong, setLabSong] = useState<SongRecord | null>(null);
  const [labNudgeMs, setLabNudgeMs] = useState(0);
  const [labHighPass, setLabHighPass] = useState(true);
  const [labBusy, setLabBusy] = useState(false);
  const [labMsg, setLabMsg] = useState('');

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
    setManualNudgeMs(0);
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
          manualOffsetMs: manualNudgeMs,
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
        // Standalone single-song AI separation via Kim_Vocal_2.onnx!
        setProgressMsg('Separating vocals + instrumental (Kim_Vocal_2 AI)…');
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
        setProgressMsg(`Extracting singing pitch (${pitchEngine.toUpperCase()} AI + SNR gate)…`);
        const extracted = await extractMelodyFromAcapella(
          guideBuf,
          (p) => setProgressPct(75 + Math.round(p * 0.22)),
          { engine: pitchEngine, instBuffer: alignedInstBuf, instOffsetMs: phaseMeta?.offsetMs ?? 0 }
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

  const handleRerunPhaseLab = async () => {
    if (!labSong || !labSong.fullAudioPath || !labSong.instAudioPath) return;
    setLabBusy(true);
    setLabMsg('Re-running alignment & phase inversion…');
    try {
      const [fUrl, iUrl] = await Promise.all([
        window.cadence.files.getMediaUrl(labSong.fullAudioPath),
        window.cadence.files.getMediaUrl(labSong.instAudioPath),
      ]);
      const [fBuf, iBuf] = await Promise.all([
        audioEngine.decodeFromMediaUrl(fUrl),
        audioEngine.decodeFromMediaUrl(iUrl),
      ]);
      const res = await runSmartPhaseInversion(fBuf, iBuf, {
        manualOffsetMs: labNudgeMs,
        highPassHz: labHighPass ? 75 : 0,
        mode: 'full-minus-inst',
        onProgress: (m) => setLabMsg(m),
      });
      const guidePath = await window.cadence.files.saveWavBuffer(labSong.id, 'guide_phase_inverted.wav', res.wavBuffer);
      setLabMsg('Updating melody pitch curve (YIN)…');
      const extracted = await extractMelodyFromAcapella(res.audioBuffer);

      const updated: SongRecord = {
        ...labSong,
        guideAudioPath: guidePath,
        guideSource: 'phase-inversion',
        phaseMeta: res.meta,
        referencePitch: extracted.pitch,
        noteBlocks: labSong.noteSource === 'ultrastar' || labSong.noteSource === 'midi' ? labSong.noteBlocks : extracted.notes,
        noteSource: labSong.noteSource === 'ultrastar' || labSong.noteSource === 'midi' ? labSong.noteSource : extracted.engine,
        updatedAt: Date.now(),
      };
      await onSaveSong(updated);
      onSelectSong(updated);
      setLabSong(updated);
      setLabMsg(`Updated! Null Quality: ${res.meta.nullQuality}% (offset ${res.meta.offsetMs} ms)`);
    } catch (e: any) {
      setLabMsg(`Error: ${e?.message || e}`);
    } finally {
      setLabBusy(false);
    }
  };

  return (
    <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 14 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 34, fontWeight: 800, letterSpacing: '-0.03em' }}>Your Song Library</h1>
          <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--md-on-surface-variant)' }}>
            Pair songs with instrumentals for automatic phase-inverted guides, or drop in UltraStar / MIDI notes.
          </p>
        </div>
        <button className="btn-primary" onClick={onOpenAddModal}>
          <Plus size={18} /> Add Song + Instrumental
        </button>
      </div>

      {/* Song Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 16 }}>
        {songs.map((song) => {
          const isCurrent = song.id === activeSongId;
          const cover = song.coverDataUrl || song.coverUrl;
          return (
            <motion.div
              key={song.id}
              layout
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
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
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                    {song.guideSource === 'hybrid-mdx' && (
                      <span className="chip hit"><Sparkles size={11} /> Hybrid MDX</span>
                    )}
                    {song.guideSource === 'ai-mdx' && (
                      <span className="chip hit"><Sparkles size={11} /> MDX AI</span>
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
                <button className="btn-primary" style={{ flex: 1, padding: '9px 14px', fontSize: 13 }} onClick={() => onSelectSong(song)}>
                  <Play size={14} fill="currentColor" /> Sing
                </button>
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
                  <button className="btn-glass" style={{ padding: '9px 11px', fontSize: 12, color: 'var(--pitch-miss)' }} onClick={() => onDeleteSong(song.id)} title="Delete song">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Add Song + Instrumental Modal */}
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
                <div>
                  <h2 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>Add Song & Extract Vocal Guide</h2>
                  <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                    Pair Full + Instrumental for instant Smart Phase Inversion (`Full − α·Inst`)
                  </p>
                </div>
                <button className="btn-icon" disabled={busy} onClick={onCloseAddModal}>
                  <X size={18} />
                </button>
              </div>

              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {error && <div className="chip miss" style={{ padding: '10px 14px', fontSize: 12 }}>{error}</div>}

                {/* File Drop/Picker Slots */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <button
                    className="expressive-card"
                    style={{
                      textAlign: 'left',
                      cursor: 'pointer',
                      padding: 16,
                      borderColor: fullPath ? 'var(--pitch-hit)' : 'var(--md-glass-border)',
                    }}
                    onClick={() => pickFile('full')}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 13 }}>
                      {fullPath ? <CheckCircle2 size={16} color="var(--pitch-hit)" /> : <Upload size={16} color="var(--md-primary)" />}
                      Full Song (with vocals)
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 6, wordBreak: 'break-all' }}>
                      {fullPath ? fullPath.split(/[\\/]/).pop() : 'Click to pick MP3, WAV, FLAC, M4A, OGG'}
                    </div>
                  </button>

                  <button
                    className="expressive-card"
                    style={{
                      textAlign: 'left',
                      cursor: 'pointer',
                      padding: 16,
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
                  {acapellaPath
                    ? `Using Acapella: ${acapellaPath.split(/[\\/]/).pop()}`
                    : 'Or provide a ready Acapella / Vocal Stem directly (optional)'}
                </button>

                {/* Metadata */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <input className="m3-input" placeholder="Song Title" value={title} onChange={(e) => setTitle(e.target.value)} />
                  <input className="m3-input" placeholder="Artist Name" value={artist} onChange={(e) => setArtist(e.target.value)} />
                  <input className="m3-input" placeholder="Album (optional)" value={album} onChange={(e) => setAlbum(e.target.value)} />
                  <input className="m3-input" placeholder="ISRC (optional, helps lrc.red)" value={isrc} onChange={(e) => setIsrc(e.target.value)} />
                </div>

                {/* Phase Inversion DSP toggles */}
                <div className="expressive-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 700 }}>75 Hz High-Pass Cleanup (cuts kick-drum bleed)</span>
                    <button
                      className={`connected-btn ${highPass ? 'active' : ''}`}
                      style={{ borderRadius: 99, padding: '4px 12px' }}
                      onClick={() => setHighPass((v) => !v)}
                    >
                      {highPass ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 700 }}>Auto-extract Pitch Notes ({pitchEngine.toUpperCase()} AI — local, studio accuracy)</span>
                    <button
                      className={`connected-btn ${runYin ? 'active' : ''}`}
                      style={{ borderRadius: 99, padding: '4px 12px' }}
                      onClick={() => setRunYin((v) => !v)}
                    >
                      {runYin ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>

                {busy && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 14px', borderRadius: 18, background: 'var(--md-primary-soft)' }}>
                    <M3ELoadingIndicator size={34} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{progressMsg}</div>
                      <div style={{ height: 6, marginTop: 6, borderRadius: 99, background: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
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
      </AnimatePresence>

      {/* Phase Inversion Fine-Tune Lab Modal */}
      <AnimatePresence>
        {labSong && (
          <div className="modal-backdrop" onClick={() => !labBusy && setLabSong(null)}>
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: 'spring', stiffness: 360, damping: 26 }}
              className="modal-sheet glass-strong"
              onClick={(e) => e.stopPropagation()}
              style={{ width: 'min(540px, 94vw)' }}
            >
              <div className="modal-header">
                <div>
                  <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>Phase Inversion Lab</h2>
                  <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>{labSong.title}</p>
                </div>
                <button className="btn-icon" onClick={() => setLabSong(null)}>
                  <X size={18} />
                </button>
              </div>

              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {labSong.phaseMeta && (
                  <div className="expressive-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Null Quality</div>
                      <div className="tabular" style={{ fontSize: 28, fontWeight: 900, color: labSong.phaseMeta.nullQuality >= 60 ? 'var(--pitch-hit)' : 'var(--pitch-close)' }}>
                        {labSong.phaseMeta.nullQuality}%
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                      <div className="tabular">Detected offset: {labSong.phaseMeta.offsetMs} ms</div>
                      <div className="tabular">Gain L/R: {labSong.phaseMeta.gainLeft} / {labSong.phaseMeta.gainRight}</div>
                    </div>
                  </div>
                )}

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Fine-Nudge Offset (on top of auto-align)</span>
                    <span className="chip primary tabular">{labNudgeMs > 0 ? `+${labNudgeMs}` : labNudgeMs} ms</span>
                  </div>
                  <input
                    className="m3-slider"
                    type="range"
                    min={-40}
                    max={40}
                    step={0.5}
                    value={labNudgeMs}
                    onChange={(e) => setLabNudgeMs(parseFloat(e.target.value))}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>75 Hz High-Pass Filter</span>
                  <button
                    className={`connected-btn ${labHighPass ? 'active' : ''}`}
                    style={{ borderRadius: 99, padding: '5px 14px' }}
                    onClick={() => setLabHighPass((v) => !v)}
                  >
                    {labHighPass ? 'ON' : 'OFF'}
                  </button>
                </div>

                {labMsg && <div className="chip primary" style={{ padding: '8px 12px' }}>{labMsg}</div>}

                <button className="btn-primary" disabled={labBusy} onClick={handleRerunPhaseLab}>
                  {labBusy ? 'Re-inverting…' : 'Re-render Acapella Guide'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
