import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Search, X, Sparkles, CheckCircle2, Music, Disc3, FileMusic, Wand2 } from 'lucide-react';
import { AutoSearchResult, LyricDoc, OnlineKaraokeHit, SongRecord, YtCandidate } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { runSmartPhaseInversion } from '../audio/phaseInvert';
import { runMdxCleanVocals } from '../audio/aiHelpers';
import { extractMelodyFromAcapella } from '../audio/yin';
import { alignNotesToLyrics } from '../audio/alignNotesToLyrics';
import { parseKaraokeMidi, parseUltraStarTxt } from '../audio/karaokeImport';
import { formatTime, uid } from '../utils/music';
import { M3ELoadingIndicator } from './ExpressiveShapes';
import { AssetDownloadBanner } from './AssetDownloadBanner';

interface AutoSearchModalProps {
  pitchEngine: 'fcpe' | 'swiftf0';
  autoRomanize: boolean;
  romanizeStyle: 'singable' | 'macron';
  showRomanization: boolean;
  onCreated: (song: SongRecord) => Promise<void>;
  onClose: () => void;
}

export const AutoSearchModal: React.FC<AutoSearchModalProps> = ({
  pitchEngine,
  autoRomanize,
  romanizeStyle,
  showRomanization,
  onCreated,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<AutoSearchResult | null>(null);
  const [selectedFull, setSelectedFull] = useState<YtCandidate | null>(null);
  const [selectedInst, setSelectedInst] = useState<YtCandidate | null>(null);
  const [useAiSep, setUseAiSep] = useState(false);
  const [selectedKaraoke, setSelectedKaraoke] = useState<OnlineKaraokeHit | null>(null);

  const [building, setBuilding] = useState(false);
  const [stepMsg, setStepMsg] = useState('');
  const [pct, setPct] = useState(0);
  const [error, setError] = useState('');

  const handleSearch = async () => {
    if (!query.trim()) return;
    setSearching(true);
    setError('');
    setResult(null);
    setSelectedFull(null);
    setSelectedInst(null);
    setSelectedKaraoke(null);
    try {
      const res = await window.cadence.autoSearch.search(query.trim());
      setResult(res);
      setSelectedFull(res.fullCandidates[0] || null);
      const topInst = res.instCandidates[0] || null;
      setSelectedInst(topInst);
      setUseAiSep(!topInst);
      setSelectedKaraoke(res.usdbHits[0] || null);
    } catch (e: any) {
      setError(e?.message || 'Auto search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleBuild = async () => {
    if (!result || !selectedFull) return;
    setBuilding(true);
    setError('');
    const songId = uid('song');
    const title = result.canonical.title || query.trim();
    const artist = result.canonical.artist || 'Unknown Artist';

    try {
      // 1) Download Full Song via yt-dlp
      setStepMsg('Downloading full song audio (yt-dlp)…');
      setPct(10);
      const storedFull = await window.cadence.autoSearch.downloadYt(songId, selectedFull.url, 'full');

      // 2) Download Instrumental (unless AI separation selected)
      let storedInst: string | undefined;
      if (!useAiSep && selectedInst) {
        setStepMsg('Downloading instrumental audio (yt-dlp)…');
        setPct(26);
        storedInst = await window.cadence.autoSearch.downloadYt(songId, selectedInst.url, 'inst');
      }

      // 3) Search all 7 lyrics providers in parallel & pick best word-synced match
      setStepMsg('Searching all 7 lyrics platforms…');
      setPct(40);
      let lyrics: LyricDoc | null = null;
      try {
        const provRes = await window.cadence.lyrics.searchAll({
          title,
          artist,
          album: result.canonical.album,
          durationSec: result.canonical.durationSec || selectedFull.durationSec,
        });
        const all = provRes.flatMap((r) => r.candidates);
        const pick =
          all.find((c) => c.syncKind === 'word') ||
          all.find((c) => c.syncKind === 'line') ||
          all[0];
        if (pick) {
          lyrics = pick.doc;
          if (
            autoRomanize &&
            lyrics.lines.some((l) => /[\u3040-\u309f\u30a0-\u30ff]/.test(l.text))
          ) {
            const romLines = await window.cadence.lyrics.romanizeLines(lyrics.lines, romanizeStyle);
            lyrics = { ...lyrics, lines: romLines };
          }
        }
      } catch {
        // non-fatal — continue with audio
      }

      // 4) Decode audio & build clean acapella guide
      setStepMsg('Decoding downloaded audio streams…');
      setPct(50);
      const fUrl = await window.cadence.files.getMediaUrl(storedFull);
      const fBuf = await audioEngine.decodeFromMediaUrl(fUrl);
      const dur = Math.round(fBuf.duration || result.canonical.durationSec || selectedFull.durationSec);

      let storedGuide: string | undefined;
      let guideBuf: AudioBuffer;
      let instBuf: AudioBuffer | null = null;
      let guideSource: SongRecord['guideSource'] = 'phase-inversion';
      let phaseMeta: SongRecord['phaseMeta'];

      if (storedInst) {
        const iUrl = await window.cadence.files.getMediaUrl(storedInst);
        instBuf = await audioEngine.decodeFromMediaUrl(iUrl);
        const inv = await runSmartPhaseInversion(fBuf, instBuf, {
          highPassHz: 75,
          useSpectralMatch: true,
          mode: 'full-minus-inst',
          onProgress: (msg, p) => {
            setStepMsg(`Spectral H(f) phase inversion: ${msg}`);
            setPct(52 + Math.round(p * 0.2));
          },
        });
        storedGuide = await window.cadence.files.saveWavBuffer(songId, 'guide_phase_inverted.wav', inv.wavBuffer);
        guideBuf = inv.audioBuffer;
        phaseMeta = inv.meta;
      } else {
        setStepMsg('Separating vocals + instrumental (Kim_Vocal_2 AI)…');
        const sep = await runMdxCleanVocals(fBuf, (p, stage) => {
          setStepMsg(stage);
          setPct(52 + Math.round(p * 0.28));
        });
        storedGuide = await window.cadence.files.saveWavBuffer(songId, 'guide_ai_mdx.wav', sep.wavBuffer);
        if (sep.instWavBuffer) {
          storedInst = await window.cadence.files.saveWavBuffer(songId, 'inst_ai_mdx.wav', sep.instWavBuffer);
        }
        guideBuf = sep.audioBuffer;
        guideSource = 'ai-mdx';
      }

      // 5) Load USDB/Archive karaoke notes if selected, else run FCPE + SwiftF0 Ensemble!
      let referencePitch: SongRecord['referencePitch'];
      let noteBlocks: SongRecord['noteBlocks'];
      let noteSource: SongRecord['noteSource'] = 'none';

      if (selectedKaraoke) {
        setStepMsg(`Importing ${selectedKaraoke.format.toUpperCase()} karaoke notes…`);
        setPct(84);
        try {
          const dl = await window.cadence.karaoke.downloadOnline(selectedKaraoke);
          const data =
            dl.format === 'ultrastar'
              ? parseUltraStarTxt(dl.text || '')
              : parseKaraokeMidi(Uint8Array.from(atob(dl.base64), (c) => c.charCodeAt(0)).buffer);
          if (data.notes.length > 0) {
            referencePitch = data.pitch;
            noteBlocks = data.notes;
            noteSource = data.source;
            if (!lyrics && data.lyrics.lines.length > 0) lyrics = data.lyrics;
          }
        } catch {
          // fall back to neural extraction below
        }
      }

      if (!noteBlocks || noteBlocks.length === 0) {
        setStepMsg(`Extracting singing pitch (${pitchEngine.toUpperCase()} + SwiftF0 ensemble)…`);
        setPct(82);
        const extracted = await extractMelodyFromAcapella(guideBuf, undefined, {
          engine: pitchEngine,
          instBuffer: instBuf,
          instOffsetMs: phaseMeta?.offsetMs ?? 0,
        });
        referencePitch = extracted.pitch;
        noteBlocks = extracted.notes;
        noteSource = extracted.engine;

        if (lyrics && lyrics.lines.length > 0) {
          setStepMsg('Snapping & cleaning notes to lyrics…');
          setPct(94);
          const aligned = alignNotesToLyrics(referencePitch, noteBlocks, lyrics, {
            preferRomajiLabels: showRomanization,
          });
          referencePitch = aligned.pitch;
          noteBlocks = aligned.notes;
        }
      }

      const now = Date.now();
      const song: SongRecord = {
        id: songId,
        title,
        artist,
        album: result.canonical.album,
        durationSec: dur,
        coverUrl: result.canonical.coverUrl || selectedFull.thumbnail,
        createdAt: now,
        updatedAt: now,
        fullAudioPath: storedFull,
        instAudioPath: storedInst,
        guideAudioPath: storedGuide,
        instOffsetMs: phaseMeta?.offsetMs ?? 0,
        guideSource,
        phaseMeta,
        lyrics,
        referencePitch,
        noteBlocks,
        noteSource,
        practiceCount: 0,
      };

      setPct(100);
      setStepMsg('Ready to sing!');
      await onCreated(song);
      onClose();
    } catch (e: any) {
      const msg = String(e?.message || 'Failed to build karaoke song.')
        .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
      setError(msg);
    } finally {
      setBuilding(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !building && onClose()}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ type: 'spring', stiffness: 360, damping: 26 }}
        className="modal-sheet glass-strong"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(920px, 95vw)', maxHeight: '88vh' }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 16,
                background: 'var(--md-primary-soft)',
                color: 'var(--md-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Wand2 size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>Auto Search &amp; Build</h2>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Searches YouTube (yt-dlp), USDB, Archive.org, iTunes art &amp; all 7 lyrics platforms in one click
              </p>
            </div>
          </div>
          <button className="btn-icon" disabled={building} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <AssetDownloadBanner ids={['ytdlp', 'mdx']} compact />
          <div style={{ display: 'flex', gap: 10 }}>
            <input
              className="m3-input"
              placeholder="Type song name & artist (e.g. Avril Lavigne What The Hell)"
              value={query}
              autoFocus
              disabled={building}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !searching && !building && handleSearch()}
            />
            <button className="btn-primary" disabled={searching || building} onClick={handleSearch}>
              <Search size={16} /> {searching ? 'Searching…' : 'Search'}
            </button>
          </div>

          {error && <div className="chip miss" style={{ padding: '10px 14px', fontSize: 12 }}>{error}</div>}

          {searching && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '42px 0' }}>
              <M3ELoadingIndicator size={48} />
              <span style={{ fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
                Searching YouTube, USDB &amp; iTunes metadata…
              </span>
            </div>
          )}

          {result && !searching && (
            <>
              {/* Canonical Track Banner */}
              <div className="expressive-card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14 }}>
                {result.canonical.coverUrl ? (
                  <img
                    src={result.canonical.coverUrl}
                    alt={result.canonical.title}
                    style={{ width: 58, height: 58, borderRadius: 16, objectFit: 'cover' }}
                  />
                ) : (
                  <Disc3 size={42} color="var(--md-primary)" />
                )}
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 800 }}>{result.canonical.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                    {result.canonical.artist}
                    {result.canonical.album ? ` · ${result.canonical.album}` : ''}
                    {result.canonical.durationSec ? ` · ${formatTime(result.canonical.durationSec)}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <span className="chip primary">7 Lyrics Providers</span>
                  <span className={`chip ${result.usdbHits.length > 0 ? 'hit' : ''}`}>
                    Karaoke Files: {result.usdbHits.length}
                  </span>
                </div>
              </div>

              {/* YouTube Full & Instrumental Pickers */}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Music size={14} color="var(--md-primary)" /> Full Song (yt-dlp)
                  </div>
                  {result.fullCandidates.map((c) => {
                    const active = selectedFull?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        disabled={building}
                        onClick={() => setSelectedFull(c)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 16,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          border: active ? '2px solid var(--md-primary)' : '1px solid var(--md-glass-border)',
                          background: active ? 'var(--md-primary-soft)' : 'rgba(255,255,255,0.03)',
                        }}
                      >
                        <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                          <span className="tabular" style={{ opacity: 0.75, flexShrink: 0 }}>{formatTime(c.durationSec)}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>{c.channel}</div>
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Disc3 size={14} color="var(--md-tertiary)" /> Instrumental
                    </span>
                    <button
                      className={`connected-btn ${useAiSep ? 'active' : ''}`}
                      style={{ borderRadius: 99, padding: '3px 10px', fontSize: 10.5 }}
                      onClick={() => setUseAiSep((v) => !v)}
                    >
                      {useAiSep ? 'AI Separate ON' : 'Use AI Separate'}
                    </button>
                  </div>

                  {!useAiSep && result.instCandidates.map((c) => {
                    const active = selectedInst?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        disabled={building}
                        onClick={() => setSelectedInst(c)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 16,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          border: active ? '2px solid var(--md-tertiary)' : '1px solid var(--md-glass-border)',
                          background: active ? 'var(--md-tertiary-soft)' : 'rgba(255,255,255,0.03)',
                        }}
                      >
                        <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                          <span className="tabular" style={{ opacity: 0.75, flexShrink: 0 }}>{formatTime(c.durationSec)}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>{c.channel}</div>
                      </button>
                    );
                  })}

                  {useAiSep && (
                    <div className="expressive-card" style={{ padding: 14, fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                      <Sparkles size={15} color="var(--md-primary)" style={{ marginBottom: 6 }} />
                      <div>
                        Will download only the <strong>Full Song</strong> and cleanly separate Vocals + Instrumental locally using <strong>Kim_Vocal_2 AI</strong> (~2 min on CPU).
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Optional USDB / Archive.org karaoke notes */}
              {result.usdbHits.length > 0 && (
                <div className="expressive-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <FileMusic size={14} color="var(--pitch-hit)" /> Ready Karaoke Note File Found (optional)
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {result.usdbHits.slice(0, 4).map((h) => {
                      const act = selectedKaraoke?.id === h.id;
                      return (
                        <button
                          key={h.id}
                          className={`btn-glass ${act ? 'active' : ''}`}
                          style={{ fontSize: 11, padding: '5px 10px' }}
                          onClick={() => setSelectedKaraoke(act ? null : h)}
                        >
                          {act && <CheckCircle2 size={12} />} {h.title} ({h.format.toUpperCase()})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {building && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderRadius: 20, background: 'var(--md-primary-soft)' }}>
                  <M3ELoadingIndicator size={34} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{stepMsg}</div>
                    <div style={{ height: 6, marginTop: 6, borderRadius: 99, background: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: 'var(--md-primary)', transition: 'width 0.25s ease' }} />
                    </div>
                  </div>
                </div>
              )}

              <button
                className="btn-primary"
                style={{ width: '100%', padding: '14px 20px', fontSize: 15 }}
                disabled={building || !selectedFull}
                onClick={handleBuild}
              >
                <Wand2 size={18} />
                {building ? 'Building Karaoke Song…' : 'Download & Build Karaoke Song'}
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
