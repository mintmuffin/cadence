import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Search, X, Sparkles, CheckCircle2, Music, Disc3, FileMusic, Wand2, Copy, Check } from 'lucide-react';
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
import { isAndroidApp } from '../platform/cadenceBridge';

interface AutoSearchModalProps {
  pitchEngine: 'fcpe' | 'swiftf0';
  autoRomanize: boolean;
  romanizeStyle: 'singable' | 'macron';
  showRomanization: boolean;
  initialQuery?: string;
  onCreated: (song: SongRecord) => Promise<void>;
  onClose: () => void;
}

export const AutoSearchModal: React.FC<AutoSearchModalProps> = ({
  pitchEngine,
  autoRomanize,
  romanizeStyle,
  showRomanization,
  initialQuery = '',
  onCreated,
  onClose,
}) => {
  const mobile = isAndroidApp();
  const [query, setQuery] = useState(initialQuery);
  const autoRanRef = useRef(false);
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
  const [copiedError, setCopiedError] = useState(false);

  const handleCopyError = async () => {
    if (!error) return;
    try {
      await navigator.clipboard.writeText(error);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = error;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopiedError(true);
    window.setTimeout(() => setCopiedError(false), 2000);
  };

  // Live download progress from Android NewPipe / yt-dlp
  useEffect(() => {
    const onYtProg = (evt: Event) => {
      const detail = (evt as CustomEvent<{ role?: string; pct?: number; stage?: string }>).detail;
      if (!detail) return;
      const base = detail.role === 'inst' ? 22 : 6;
      const span = detail.role === 'inst' ? 16 : 16;
      if (typeof detail.pct === 'number') {
        setPct((prev) => Math.max(prev, Math.min(40, base + Math.round((detail.pct! / 100) * span))));
      }
      if (detail.stage) setStepMsg(detail.stage);
    };
    window.addEventListener('cadence:yt-progress', onYtProg);
    return () => window.removeEventListener('cadence:yt-progress', onYtProg);
  }, []);

  const runSearch = async (termRaw: string) => {
    if (!termRaw.trim()) return;
    setSearching(true);
    setError('');
    setResult(null);
    setSelectedFull(null);
    setSelectedInst(null);
    setSelectedKaraoke(null);
    try {
      const res = await window.cadence.autoSearch.search(termRaw.trim());
      setResult(res);
      setSelectedFull(res.fullCandidates[0] || null);
      const topInst = res.instCandidates[0] || null;
      setSelectedInst(topInst);
      setUseAiSep(!topInst);
      setSelectedKaraoke(res.usdbHits[0] || null);
    } catch (e: any) {
      setError(String(e?.message || 'Auto search failed.'));
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (initialQuery.trim() && !autoRanRef.current) {
      autoRanRef.current = true;
      runSearch(initialQuery.trim());
    }
  }, [initialQuery]);

  const handleSearch = () => runSearch(query);

  const handleBuild = async () => {
    if (!result || !selectedFull) return;
    setBuilding(true);
    setError('');
    const songId = uid('song');
    const title = result.canonical.title || query.trim();
    const artist = result.canonical.artist || 'Unknown Artist';

    try {
      // 1) Download Full Song
      setStepMsg(mobile ? 'Downloading full song from YouTube…' : 'Downloading full song audio (yt-dlp)…');
      setPct(8);
      const storedFull = await window.cadence.autoSearch.downloadYt(songId, selectedFull.url, 'full');

      // 2) Download Instrumental (unless single-track separation selected)
      let storedInst: string | undefined;
      if (!useAiSep && selectedInst) {
        setStepMsg(mobile ? 'Downloading instrumental from YouTube…' : 'Downloading instrumental audio (yt-dlp)…');
        setPct(24);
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
        setStepMsg(mobile ? 'Extracting vocal guide (Fast Center-Cancel DSP)…' : 'Separating vocals + instrumental (Kim_Vocal_2 AI)…');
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

      // 5) Load USDB/Archive karaoke notes if selected, else run pitch extraction!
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
        setStepMsg(mobile ? 'Extracting singing pitch (SwiftF0 AI)…' : `Extracting singing pitch (${pitchEngine.toUpperCase()} + SwiftF0 ensemble)…`);
        setPct(82);
        const extracted = await extractMelodyFromAcapella(guideBuf, undefined, {
          engine: mobile ? 'swiftf0' : pitchEngine,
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
        style={{ width: 'min(920px, 95vw)', maxHeight: '88dvh' }}
      >
        <div className="modal-header">
          <div className="modal-header-top" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div
                style={{
                  width: mobile ? 38 : 44,
                  height: mobile ? 38 : 44,
                  borderRadius: 14,
                  background: 'var(--md-primary-soft)',
                  color: 'var(--md-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Wand2 size={mobile ? 19 : 22} />
              </div>
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, fontSize: mobile ? 18 : 21, fontWeight: 800 }}>Auto Search &amp; Build</h2>
                <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                  {mobile ? 'YouTube, karaoke notes, cover art & 7 lyrics sources' : 'Searches YouTube (yt-dlp), USDB, Archive.org, iTunes art & all 7 lyrics platforms in one click'}
                </p>
              </div>
            </div>
            <button className="btn-icon" style={{ flexShrink: 0 }} disabled={building} onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <AssetDownloadBanner ids={['ytdlp', 'mdx']} compact />
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="m3-input"
              style={{ flex: 1, minWidth: 0 }}
              placeholder={mobile ? 'Song name or YouTube URL…' : 'Type song name & artist (e.g. Avril Lavigne What The Hell)'}
              value={query}
              disabled={building}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !searching && !building && handleSearch()}
            />
            <button className="btn-primary" style={{ flexShrink: 0, padding: mobile ? '10px 14px' : '12px 20px' }} disabled={searching || building} onClick={handleSearch}>
              <Search size={16} /> {searching ? '…' : 'Search'}
            </button>
          </div>

          {error && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 16,
                background: 'rgba(255, 123, 148, 0.14)',
                border: '1px solid rgba(255, 123, 148, 0.35)',
                color: 'var(--pitch-miss)',
                fontSize: 12,
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div>{error}</div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-glass"
                  style={{
                    padding: '5px 11px',
                    minHeight: 30,
                    fontSize: 11.5,
                    borderColor: 'rgba(255, 123, 148, 0.38)',
                    color: copiedError ? 'var(--pitch-hit)' : 'var(--md-on-surface)',
                  }}
                  onClick={handleCopyError}
                >
                  {copiedError ? <Check size={13} /> : <Copy size={13} />}
                  {copiedError ? 'Copied!' : 'Copy Error'}
                </button>
              </div>
            </div>
          )}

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
              <div className="expressive-card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14, flexWrap: 'wrap' }}>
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
              <div className="grid-2">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Music size={14} color="var(--md-primary)" /> Full Song {mobile ? '(YouTube)' : '(yt-dlp)'}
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
                          padding: '8px 10px',
                          borderRadius: 16,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          border: active ? '2px solid var(--md-primary)' : '1px solid var(--md-glass-border)',
                          background: active ? 'var(--md-primary-soft)' : 'rgba(255,255,255,0.03)',
                        }}
                      >
                        {c.thumbnail && (
                          <img src={c.thumbnail} alt="" style={{ width: 52, height: 32, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                            <span className="tabular" style={{ opacity: 0.75, flexShrink: 0 }}>{formatTime(c.durationSec)}</span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.channel}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Disc3 size={14} color="var(--md-tertiary)" /> Instrumental
                    </span>
                    <button
                      className={`connected-btn ${useAiSep ? 'active' : ''}`}
                      style={{ borderRadius: 99, padding: '3px 10px', fontSize: 10.5 }}
                      onClick={() => setUseAiSep((v) => !v)}
                    >
                      {mobile ? (useAiSep ? 'Center-Cancel ON' : 'Use Center-Cancel') : (useAiSep ? 'AI Separate ON' : 'Use AI Separate')}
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
                          padding: '8px 10px',
                          borderRadius: 16,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          border: active ? '2px solid var(--md-tertiary)' : '1px solid var(--md-glass-border)',
                          background: active ? 'var(--md-tertiary-soft)' : 'rgba(255,255,255,0.03)',
                        }}
                      >
                        {c.thumbnail && (
                          <img src={c.thumbnail} alt="" style={{ width: 52, height: 32, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }} />
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                            <span className="tabular" style={{ opacity: 0.75, flexShrink: 0 }}>{formatTime(c.durationSec)}</span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.channel}</div>
                        </div>
                      </button>
                    );
                  })}

                  {useAiSep && (
                    <div className="expressive-card" style={{ padding: 14, fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                      <Sparkles size={15} color="var(--md-primary)" style={{ marginBottom: 6 }} />
                      <div>
                        {mobile ? (
                          <>Will download only the <strong>Full Song</strong> and isolate vocals instantly using <strong>Fast Center-Cancel DSP</strong>.</>
                        ) : (
                          <>Will download only the <strong>Full Song</strong> and cleanly separate Vocals + Instrumental locally using <strong>Kim_Vocal_2 AI</strong> (~2 min on CPU).</>
                        )}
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

            </>
          )}
        </div>

        {result && !searching && (
          <div className="modal-footer">
            {building && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 16, background: 'var(--md-primary-soft)' }}>
                <M3ELoadingIndicator size={28} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stepMsg}</div>
                  <div style={{ height: 5, marginTop: 5, borderRadius: 99, background: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: 'var(--md-primary)', transition: 'width 0.25s ease' }} />
                  </div>
                </div>
                <span className="tabular" style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--md-primary)' }}>{pct}%</span>
              </div>
            )}
            <button
              className="btn-primary"
              style={{ width: '100%', padding: '13px 20px', fontSize: 14.5 }}
              disabled={building || !selectedFull}
              onClick={handleBuild}
            >
              <Wand2 size={17} />
              {building ? 'Building Karaoke Song…' : 'Download & Build Karaoke Song'}
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
};
