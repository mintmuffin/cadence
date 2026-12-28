import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  Upload,
  X,
  Check,
  Sparkles,
  Clock,
  AlertCircle,
  Download,
  Keyboard,
  ExternalLink,
  FileMusic,
  Languages,
} from 'lucide-react';
import { LyricCandidate, LyricDoc, OnlineKaraokeHit, ProviderSearchResult, SongRecord } from '../types';
import { M3ELoadingIndicator } from './ExpressiveShapes';
import { exportLrc, formatTime, parseLocalLyricFile } from '../utils/music';
import { parseKaraokeMidi, parseUltraStarTxt, ImportedKaraokeData } from '../audio/karaokeImport';
import { audioEngine } from '../audio/audioEngine';
import { cadenceHaptic, cadenceSaveTextExport, isAndroidApp } from '../platform/cadenceBridge';

interface LyricsModalProps {
  song: SongRecord;
  onApply: (lyrics: LyricDoc, alignNotes: boolean) => void;
  onApplyKaraokeData?: (data: ImportedKaraokeData) => void;
  onClose: () => void;
}

export const LyricsModal: React.FC<LyricsModalProps> = ({ song, onApply, onApplyKaraokeData, onClose }) => {
  const mobile = isAndroidApp();
  const [tab, setTab] = useState<'search' | 'sync' | 'karaoke'>('search');
  const [exportNotice, setExportNotice] = useState('');
  const [kSearching, setKSearcing] = useState(false);
  const [kHits, setKHits] = useState<OnlineKaraokeHit[]>([]);
  const [kUsdbReady, setKUsdbReady] = useState(false);
  const [kStatus, setKStatus] = useState('');
  const [kBusyId, setKBusyId] = useState<string | null>(null);
  const [title, setTitle] = useState(song.title.replace(/\s*\(Demo Warmup\)/i, ''));
  const [artist, setArtist] = useState(song.artist === 'Cadence Studio' ? '' : song.artist);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<ProviderSearchResult[]>([]);
  const [selected, setSelected] = useState<LyricCandidate | null>(null);
  const [offsetMs, setOffsetMs] = useState(song.lyrics?.offsetMs || 0);
  const [autoAlignNotes, setAutoAlignNotes] = useState(true);

  // Tap-to-sync state
  const [syncLines, setSyncLines] = useState(song.lyrics?.lines || []);
  const [syncIdx, setSyncIdx] = useState(0);
  const [syncActive, setSyncActive] = useState(false);
  const [rawPaste, setRawPaste] = useState('');

  const handleSearch = async () => {
    if (!title.trim() && !artist.trim()) return;
    setSearching(true);
    setSelected(null);
    try {
      const res = await window.cadence.lyrics.searchAll({
        title: title.trim(),
        artist: artist.trim(),
        album: song.album,
        durationSec: song.durationSec,
        isrc: song.isrc,
      });
      setResults(res);
      // Pre-select first word-synced candidate if available
      const allCands = res.flatMap((r) => r.candidates);
      const wordMatch = allCands.find((c) => c.syncKind === 'word');
      const lineMatch = allCands.find((c) => c.syncKind === 'line');
      setSelected(wordMatch || lineMatch || allCands[0] || null);
    } finally {
      setSearching(false);
    }
  };

  const handleImportFile = async () => {
    const picked = await window.cadence.files.pickTextFile(
      [
        { name: 'Lyrics Files', extensions: ['lrc', 'elrc', 'ttml', 'srt', 'txt'] },
      ],
      'Import lyrics file'
    );
    if (!picked) return;
    const doc = parseLocalLyricFile(picked.content, picked.name);
    onApply(doc, autoAlignNotes);
    onClose();
  };

  const handleDownloadLrc = async () => {
    const targetDoc = selected?.doc || song.lyrics;
    if (!targetDoc) return;
    const text = exportLrc({ ...targetDoc, offsetMs });
    const fileName = `${song.artist} - ${song.title}.lrc`;
    if (mobile) {
      try {
        const saved = await cadenceSaveTextExport(text, fileName);
        if (saved) setExportNotice(`Saved to ${saved}`);
      } catch (e: any) {
        setExportNotice(e?.message || 'Could not export .lrc');
      }
      return;
    }
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stampNextLine = () => {
    cadenceHaptic('light');
    const nowMs = Math.round(audioEngine.getCurrentTimeSec() * 1000);
    setSyncLines((prev) => {
      const next = [...prev];
      if (syncIdx < next.length) {
        next[syncIdx] = { ...next[syncIdx], startMs: nowMs };
        if (syncIdx > 0) {
          next[syncIdx - 1] = {
            ...next[syncIdx - 1],
            endMs: Math.max(next[syncIdx - 1].startMs + 400, nowMs),
          };
        }
      }
      return next;
    });
    setSyncIdx((i) => Math.min(syncLines.length, i + 1));
  };

  // Tap-to-sync keyboard listener
  useEffect(() => {
    if (!syncActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        const nowMs = Math.round(audioEngine.getCurrentTimeSec() * 1000);
        setSyncLines((prev) => {
          const next = [...prev];
          if (syncIdx < next.length) {
            next[syncIdx] = { ...next[syncIdx], startMs: nowMs };
            if (syncIdx > 0) {
              next[syncIdx - 1] = {
                ...next[syncIdx - 1],
                endMs: Math.max(next[syncIdx - 1].startMs + 400, nowMs),
              };
            }
          }
          return next;
        });
        setSyncIdx((i) => Math.min(syncLines.length, i + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [syncActive, syncIdx, syncLines.length]);

  const startTapSync = async () => {
    if (syncLines.length === 0 && rawPaste.trim()) {
      const parsed = parseLocalLyricFile(rawPaste, 'paste.txt');
      setSyncLines(parsed.lines);
    }
    setSyncIdx(0);
    setSyncActive(true);
    await audioEngine.play(0);
  };

  const applyTapSync = () => {
    audioEngine.pause();
    setSyncActive(false);
    const fixed = syncLines.map((l, idx, arr) => ({
      ...l,
      endMs: arr[idx + 1] ? Math.max(l.startMs + 400, arr[idx + 1].startMs) : l.startMs + 4000,
    }));
    onApply(
      {
        provider: 'manual',
        syncKind: 'line',
        offsetMs,
        lines: fixed,
        title: song.title,
        artist: song.artist,
        fetchedAt: Date.now(),
      },
      autoAlignNotes
    );
    onClose();
  };

  const handleSearchKaraokeFiles = async () => {
    setKSearcing(true);
    setKStatus('');
    try {
      const res = await window.cadence.karaoke.searchOnline(title.trim(), artist.trim());
      setKHits(res.hits);
      setKUsdbReady(res.usdbConfigured);
      if (res.usdbError) setKStatus(`USDB: ${res.usdbError}`);
      else if (res.hits.length === 0) {
        setKStatus(
          res.usdbConfigured
            ? 'No matches found yet — try shortening the title or use the browser links below.'
            : 'No public Archive.org matches — add a free USDB account in Settings to search 100k+ UltraStar files!'
        );
      }
    } catch (e: any) {
      setKStatus(e?.message || 'Search failed.');
    } finally {
      setKSearcing(false);
    }
  };

  const handleDownloadKaraokeHit = async (hit: OnlineKaraokeHit) => {
    if (!onApplyKaraokeData) return;
    setKBusyId(hit.id);
    setKStatus(`Downloading ${hit.title}…`);
    try {
      const file = await window.cadence.karaoke.downloadOnline(hit);
      let data: ImportedKaraokeData;
      if (file.format === 'ultrastar') {
        data = parseUltraStarTxt(file.text || new TextDecoder('utf-8').decode(Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))));
      } else {
        const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
        data = parseKaraokeMidi(bytes.buffer);
      }
      if (data.notes.length === 0) {
        setKStatus('Downloaded file contained no melody notes — try another match.');
        return;
      }
      onApplyKaraokeData(data);
      onClose();
    } catch (e: any) {
      setKStatus(`Import failed: ${e?.message || e}`);
    } finally {
      setKBusyId(null);
    }
  };

  const handlePickLocalKaraoke = async () => {
    if (!onApplyKaraokeData) return;
    const pick = await window.cadence.files.pickBinaryFile(
      [{ name: 'Karaoke Notes (UltraStar / MIDI)', extensions: ['txt', 'kar', 'mid', 'midi'] }],
      'Import UltraStar .txt or Karaoke MIDI (.kar/.mid)'
    );
    if (!pick) return;
    try {
      const ext = pick.name.split('.').pop()?.toLowerCase() || '';
      const bytes = Uint8Array.from(atob(pick.base64), (c) => c.charCodeAt(0));
      const data = ext === 'txt' ? parseUltraStarTxt(new TextDecoder('utf-8').decode(bytes)) : parseKaraokeMidi(bytes.buffer);
      onApplyKaraokeData(data);
      onClose();
    } catch (e: any) {
      setKStatus(`Could not parse file: ${e?.message || e}`);
    }
  };

  const allCandidates = results.flatMap((r) => r.candidates);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ type: 'spring', stiffness: 360, damping: 26 }}
        className="modal-sheet glass-strong lyrics-modal-sheet"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(940px, 95vw)', height: '84dvh' }}
      >
        <div className="modal-header">
          <div className="modal-header-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: mobile ? 18 : 20, fontWeight: 800 }}>Lyrics &amp; Sync Studio</h2>
              <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                {mobile ? '7 lyrics platforms · UltraStar / MIDI · Tap-to-Sync' : 'Searching LyricsPlus, Apple Music, lrc.red, Zarz-LRC, BetterLyrics, NetEase & LRCLIB'}
              </p>
            </div>
            <button className="btn-icon" style={{ flexShrink: 0 }} onClick={onClose}>
              <X size={18} />
            </button>
          </div>

          <div className="connected-group" style={{ width: mobile ? '100%' : 'auto', justifyContent: mobile ? 'space-between' : undefined }}>
            <button className={`connected-btn ${tab === 'search' ? 'active' : ''}`} style={{ flex: mobile ? 1 : undefined }} onClick={() => setTab('search')}>
              {mobile ? 'Lyrics' : 'Lyrics (7)'}
            </button>
            <button className={`connected-btn ${tab === 'karaoke' ? 'active' : ''}`} style={{ flex: mobile ? 1 : undefined }} onClick={() => setTab('karaoke')}>
              {mobile ? 'Karaoke' : 'Karaoke Files'}
            </button>
            <button className={`connected-btn ${tab === 'sync' ? 'active' : ''}`} style={{ flex: mobile ? 1 : undefined }} onClick={() => setTab('sync')}>
              {mobile ? 'Sync' : 'Sync & Offset'}
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {tab === 'search' ? (
            <>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <input
                  className="m3-input"
                  style={{ flex: 1.4, minWidth: 180 }}
                  placeholder="Song title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                />
                <input
                  className="m3-input"
                  style={{ flex: 1.1, minWidth: 150 }}
                  placeholder="Artist"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                />
                <button className="btn-primary" onClick={handleSearch} disabled={searching}>
                  <Search size={16} />
                  {searching ? 'Searching…' : 'Search All 7'}
                </button>
                <button className="btn-glass" onClick={handleImportFile}>
                  <Upload size={16} />
                  Import .lrc / .ttml
                </button>
              </div>

              {/* Provider live status row */}
              {results.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {results.map((r) => (
                    <span
                      key={r.provider}
                      className={`chip ${r.status === 'ok' ? 'hit' : r.status === 'error' ? 'miss' : ''}`}
                      title={r.message || `${r.candidates.length} match(es) in ${r.elapsedMs}ms`}
                    >
                      {r.status === 'ok' ? <Check size={12} /> : r.status === 'error' ? <AlertCircle size={12} /> : null}
                      {r.label}
                      {r.status === 'ok' ? ` (${r.candidates.length})` : r.status === 'error' ? ' · unavailable' : ' · none'}
                    </span>
                  ))}
                </div>
              )}

              {searching ? (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, minHeight: 240 }}>
                  <M3ELoadingIndicator size={52} />
                  <span style={{ color: 'var(--md-on-surface-variant)', fontSize: 14 }}>
                    Querying all 7 lyrics platforms in parallel…
                  </span>
                </div>
              ) : (
                <div className="grid-2" style={{ flex: 1, minHeight: 0 }}>
                  {/* Candidate List */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', paddingRight: 4 }}>
                    {allCandidates.length === 0 && (
                      <div className="expressive-card" style={{ textAlign: 'center', color: 'var(--md-on-surface-variant)', padding: 30 }}>
                        {results.length === 0
                          ? 'Click "Search All 7" to fetch word-synced TTML/YRC or LRC lyrics from your enabled providers.'
                          : 'No matches found. Try shortening the title (remove "Remastered" / "Official Video"), or import a local .lrc / .ttml file.'}
                      </div>
                    )}
                    {allCandidates.map((cand) => {
                      const isSel = selected?.id === cand.id;
                      const hasTrans = cand.doc.lines.some((l) => Boolean(l.translation));
                      return (
                        <button
                          key={cand.id}
                          onClick={() => setSelected(cand)}
                          style={{
                            textAlign: 'left',
                            padding: '12px 14px',
                            borderRadius: 20,
                            cursor: 'pointer',
                            border: isSel ? '2px solid var(--md-primary)' : '1px solid var(--md-glass-border)',
                            background: isSel ? 'var(--md-primary-soft)' : 'rgba(255,255,255,0.03)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                            transition: 'background 0.2s ease, transform 0.2s ease',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <strong style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {cand.title}
                            </strong>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                              {hasTrans && (
                                <span className="chip primary" style={{ fontSize: 10, padding: '2px 7px' }}>
                                  <Languages size={11} /> TRANS
                                </span>
                              )}
                              <span className={`chip ${cand.syncKind === 'word' ? 'hit' : cand.syncKind === 'line' ? 'primary' : ''}`}>
                                {cand.syncKind === 'word' && <Sparkles size={11} />}
                                {cand.syncKind === 'word' ? 'WORD SYNC' : cand.syncKind === 'line' ? 'LINE SYNC' : 'PLAIN'}
                              </span>
                            </div>
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', display: 'flex', justifyContent: 'space-between' }}>
                            <span>{cand.artist} · {cand.providerLabel}</span>
                            <span className="tabular">
                              {cand.durationSec ? formatTime(cand.durationSec) : `${cand.doc.lines.length} lines`}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Preview Panel */}
                  <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, padding: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                      <strong style={{ fontSize: 13 }}>
                        {selected ? `Preview · ${selected.providerLabel}` : 'Lyric Preview'}
                      </strong>
                      {selected && (
                        <button className="btn-glass" style={{ padding: '5px 11px', fontSize: 11 }} onClick={handleDownloadLrc}>
                          <Download size={13} /> Export .lrc
                        </button>
                      )}
                    </div>
                    {exportNotice && <div className="chip hit" style={{ marginBottom: 8, fontSize: 11 }}>{exportNotice}</div>}
                    <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 7, paddingRight: 4 }}>
                      {selected ? (
                        selected.doc.lines.slice(0, 60).map((l) => (
                          <div key={l.id} style={{ display: 'flex', gap: 10, fontSize: 13 }}>
                            <span className="tabular" style={{ color: 'var(--md-primary)', fontSize: 11, minWidth: 42, flexShrink: 0, paddingTop: 1 }}>
                              {formatTime(l.startMs / 1000)}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div>{l.text}</div>
                              {l.translation && (
                                <div className="lyrics-trans-preview">{l.translation}</div>
                              )}
                            </div>
                          </div>
                        ))
                      ) : (
                        <span style={{ color: 'var(--md-on-surface-variant)', fontSize: 13 }}>
                          Select a result on the left to inspect its timing and words.
                        </span>
                      )}
                    </div>
                    {selected && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                        {song.referencePitch && song.referencePitch.length > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                            <span style={{ color: 'var(--md-on-surface-variant)' }}>
                              Clean &amp; label pitch notes to these lyrics
                            </span>
                            <button
                              className={`connected-btn ${autoAlignNotes ? 'active' : ''}`}
                              style={{ borderRadius: 99, padding: '3px 11px', fontSize: 11 }}
                              onClick={() => setAutoAlignNotes((v) => !v)}
                            >
                              {autoAlignNotes ? 'ON' : 'OFF'}
                            </button>
                          </div>
                        )}
                        <button
                          className="btn-primary"
                          style={{ width: '100%' }}
                          onClick={() => {
                            onApply({ ...selected.doc, offsetMs }, autoAlignNotes);
                            onClose();
                          }}
                        >
                          <Check size={17} /> Apply Lyrics{autoAlignNotes && song.referencePitch?.length ? ' & Align Notes' : ''}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : tab === 'karaoke' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, flex: 1, minHeight: 0 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <input
                  className="m3-input"
                  style={{ flex: 1.4, minWidth: 180 }}
                  placeholder="Song title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearchKaraokeFiles()}
                />
                <input
                  className="m3-input"
                  style={{ flex: 1.1, minWidth: 150 }}
                  placeholder="Artist"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearchKaraokeFiles()}
                />
                <button className="btn-primary" onClick={handleSearchKaraokeFiles} disabled={kSearching}>
                  <Search size={16} /> {kSearching ? 'Searching…' : 'Search Online'}
                </button>
                <button className="btn-glass" onClick={handlePickLocalKaraoke}>
                  <Upload size={16} /> Import Local .txt / .kar
                </button>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className={`chip ${kUsdbReady ? 'hit' : ''}`}>
                  USDB: {kUsdbReady ? 'Connected' : 'Add account in Settings'}
                </span>
                <span className="chip primary">Internet Archive: Ready (no login)</span>
                <button
                  className="btn-glass"
                  style={{ padding: '5px 11px', fontSize: 11 }}
                  onClick={() =>
                    window.cadence.karaoke.openExternal(
                      `https://usdb.animux.de/?link=list&interpret=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`
                    )
                  }
                >
                  <ExternalLink size={12} /> Browse USDB
                </button>
                <button
                  className="btn-glass"
                  style={{ padding: '5px 11px', fontSize: 11 }}
                  onClick={() =>
                    window.cadence.karaoke.openExternal(
                      `https://bitmidi.com/search?q=${encodeURIComponent(`${artist} ${title}`.trim())}`
                    )
                  }
                >
                  <ExternalLink size={12} /> Browse BitMidi
                </button>
              </div>

              {kStatus && <div className="chip primary" style={{ padding: '8px 12px' }}>{kStatus}</div>}

              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {kSearching ? (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                    <M3ELoadingIndicator size={46} />
                    <span style={{ fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
                      Searching Internet Archive{kUsdbReady ? ' & USDB' : ''} for ready-made karaoke note files…
                    </span>
                  </div>
                ) : kHits.length === 0 ? (
                  <div className="expressive-card" style={{ textAlign: 'center', color: 'var(--md-on-surface-variant)', padding: 28 }}>
                    Search for ready-made <strong>UltraStar .txt</strong> or <strong>Karaoke MIDI (.kar / .mid)</strong> files as a fallback for handcrafted note pitches &amp; syllable sync!
                  </div>
                ) : (
                  kHits.map((hit) => (
                    <div
                      key={hit.id}
                      className="expressive-card"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        padding: '12px 14px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                        <FileMusic size={20} color="var(--md-primary)" style={{ flexShrink: 0 }} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {hit.title}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                            {hit.artist} · {hit.subtitle}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <span className="chip hit" style={{ textTransform: 'uppercase' }}>{hit.format}</span>
                        <button
                          className="btn-primary"
                          style={{ padding: '7px 14px', fontSize: 12 }}
                          disabled={kBusyId !== null}
                          onClick={() => handleDownloadKaraokeHit(hit)}
                        >
                          {kBusyId === hit.id ? 'Importing…' : 'Use Notes'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, flex: 1, minHeight: 0 }}>
              {/* Global offset */}
              <div className="expressive-card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Clock size={16} color="var(--md-primary)" /> Global Timing Offset
                  </span>
                  <span className="chip primary tabular">{offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms</span>
                </div>
                <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                  Negative makes lyrics appear earlier; positive delays them (great when an intro differs by a beat).
                </p>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <input
                    className="m3-slider"
                    style={{ flex: 1, minWidth: 140 }}
                    type="range"
                    min={-4000}
                    max={4000}
                    step={50}
                    value={offsetMs}
                    onChange={(e) => setOffsetMs(parseInt(e.target.value, 10))}
                  />
                  {song.lyrics && (
                    <button
                      className="btn-primary"
                      style={{ flexShrink: 0 }}
                      onClick={() => {
                        onApply({ ...song.lyrics!, offsetMs }, autoAlignNotes);
                        onClose();
                      }}
                    >
                      Save Offset
                    </button>
                  )}
                </div>
              </div>

              {/* Tap-to-Sync */}
              <div className="expressive-card" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Keyboard size={16} color="var(--md-tertiary)" /> Tap-to-Sync Editor
                    </strong>
                    <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                      Play the song and tap <strong>Spacebar</strong> or <strong>Tap Line</strong> as each lyric line begins.
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn-tonal" onClick={startTapSync}>
                      {syncActive ? 'Restart Sync' : 'Start Tap-to-Sync'}
                    </button>
                    {syncLines.length > 0 && (
                      <button className="btn-primary" onClick={applyTapSync}>
                        Save Timestamps
                      </button>
                    )}
                  </div>
                </div>

                {syncLines.length === 0 ? (
                  <textarea
                    className="m3-textarea"
                    style={{ flex: 1, resize: 'none' }}
                    placeholder="Paste plain lyrics (one line per row), then click Start Tap-to-Sync…"
                    value={rawPaste}
                    onChange={(e) => setRawPaste(e.target.value)}
                  />
                ) : (
                  <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {syncLines.map((l, idx) => (
                      <div
                        key={l.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '9px 14px',
                          borderRadius: 14,
                          background: idx === syncIdx && syncActive ? 'var(--md-primary-container)' : 'rgba(255,255,255,0.03)',
                          border: idx === syncIdx && syncActive ? '1px solid var(--md-primary)' : '1px solid transparent',
                          color: idx < syncIdx ? 'var(--pitch-hit)' : 'var(--md-on-surface)',
                        }}
                      >
                        <span className="tabular" style={{ minWidth: 50, fontSize: 12, opacity: 0.8 }}>
                          {formatTime(l.startMs / 1000)}
                        </span>
                        <span style={{ fontWeight: idx === syncIdx ? 800 : 500 }}>{l.text}</span>
                      </div>
                    ))}
                  </div>
                )}

                {syncActive && syncLines.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, paddingTop: 6 }}>
                    <button
                      className="btn-glass"
                      style={{ flexShrink: 0 }}
                      onClick={() => {
                        const t = Math.max(0, audioEngine.getCurrentTimeSec() - 2);
                        audioEngine.seek(t);
                        setSyncIdx((i) => Math.max(0, i - 1));
                      }}
                    >
                      Undo / −2s
                    </button>
                    <button
                      className="btn-primary"
                      style={{ flex: 1, minHeight: 50, fontSize: 15 }}
                      disabled={syncIdx >= syncLines.length}
                      onClick={stampNextLine}
                    >
                      {syncIdx >= syncLines.length ? 'All Lines Synced!' : `TAP NEXT LINE (${syncIdx + 1}/${syncLines.length})`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
