import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { X, Play, Pause, Share2, Trash2, TrendingUp, BarChart3, Award, Clock } from 'lucide-react';
import { PracticeSession, SongRecord } from '../types';
import { ShapeBadge } from './ExpressiveShapes';
import { cadenceShareFile, isAndroidApp } from '../platform/cadenceBridge';

interface SongStatsModalProps {
  song: SongRecord;
  sessions: PracticeSession[];
  outputDeviceId?: string;
  onPlaySong: () => void;
  onDeleteSession: (id: string) => void;
  onClose: () => void;
}

function scoreColorFor(score: number): string {
  if (score >= 82) return 'var(--pitch-hit)';
  if (score >= 62) return 'var(--pitch-close)';
  return 'var(--pitch-miss)';
}

function scoreChipClass(score: number): string {
  if (score >= 82) return 'hit';
  if (score >= 62) return 'close';
  return 'miss';
}

function formatDateShort(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function formatDateFull(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatBiasLabel(bias: number): string {
  const rounded = Math.round(bias);
  if (Math.abs(rounded) < 5) return 'Centered';
  if (rounded < 0) return `${Math.abs(rounded)}¢ flat`;
  return `+${rounded}¢ sharp`;
}

export const SongStatsModal: React.FC<SongStatsModalProps> = ({
  song,
  sessions,
  outputDeviceId,
  onPlaySong,
  onDeleteSession,
  onClose,
}) => {
  const mobile = isAndroidApp();
  const rawId = useId();
  const sparkGradId = `cadenceSparkFill-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingTakeId, setLoadingTakeId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedbackErr, setFeedbackErr] = useState<string>('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const takeUrlCacheRef = useRef<Map<string, string>>(new Map());

  const songSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.songId === song.id)
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)),
    [sessions, song.id]
  );

  const chronological = useMemo(() => [...songSessions].reverse(), [songSessions]);

  const stats = useMemo(() => {
    const count = songSessions.length;
    const best =
      count > 0
        ? Math.max(...songSessions.map((s) => Math.round(s.overallScore || 0)))
        : song.bestScore != null
          ? Math.round(song.bestScore)
          : null;
    const avg =
      count > 0
        ? Math.round(songSessions.reduce((sum, s) => sum + (s.overallScore || 0), 0) / count)
        : null;
    const delta =
      chronological.length >= 2
        ? Math.round(chronological[chronological.length - 1].overallScore) - Math.round(chronological[0].overallScore)
        : null;
    const practiceCount = count > 0 ? count : song.practiceCount || 0;
    return { best, avg, delta, practiceCount };
  }, [songSessions, chronological, song.bestScore, song.practiceCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [onClose]);

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingId(null);
  };

  const toggleTake = async (session: PracticeSession) => {
    if (!session.recordingPath) return;
    setFeedbackErr('');
    if (playingId === session.id && audioRef.current) {
      stopPlayback();
      return;
    }
    stopPlayback();
    setLoadingTakeId(session.id);
    try {
      let url = takeUrlCacheRef.current.get(session.recordingPath);
      if (!url) {
        url = await window.cadence.files.getMediaUrl(session.recordingPath);
        takeUrlCacheRef.current.set(session.recordingPath, url);
      }
      const el = new Audio(url);
      const elAny = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof elAny.setSinkId === 'function') {
        elAny.setSinkId(!outputDeviceId || outputDeviceId === 'default' ? '' : outputDeviceId).catch(() => {});
      }
      el.onended = () => setPlayingId(null);
      el.onerror = () => {
        setPlayingId(null);
        setFeedbackErr('Could not play this recorded take — the audio file may have been removed.');
      };
      audioRef.current = el;
      await el.play();
      setPlayingId(session.id);
    } catch (e: any) {
      setPlayingId(null);
      setFeedbackErr(String(e?.message || e || 'Could not play recorded take.'));
    } finally {
      setLoadingTakeId(null);
    }
  };

  const handleShareTake = async (session: PracticeSession) => {
    if (!session.recordingPath) return;
    setFeedbackErr('');
    try {
      await cadenceShareFile(session.recordingPath, 'audio/*', `${song.title} — Practice Take`);
    } catch (e: any) {
      setFeedbackErr(String(e?.message || e || 'Could not share recorded take.'));
    }
  };

  const handleDeleteClick = (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    if (playingId === id) stopPlayback();
    setConfirmDeleteId(null);
    onDeleteSession(id);
  };

  // Build SVG sparkline coordinates
  const spark = useMemo(() => {
    const width = 460;
    const height = 120;
    const padX = 24;
    const padY = 16;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;
    const pts = chronological.map((s, idx) => {
      const score = Math.max(0, Math.min(100, s.overallScore || 0));
      const x =
        chronological.length === 1
          ? width / 2
          : padX + (idx / (chronological.length - 1)) * plotW;
      const y = padY + ((100 - score) / 100) * plotH;
      return { x, y, score: Math.round(score), timestamp: s.timestamp, id: s.id };
    });
    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaPath =
      pts.length >= 2
        ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
        : '';
    return { width, height, padX, padY, plotH, pts, linePath, areaPath };
  }, [chronological]);

  const bestColor = stats.best != null ? scoreColorFor(stats.best) : 'var(--md-primary-container)';

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 360, damping: 24 }}
        className="modal-sheet glass-strong"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(760px, 95vw)' }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 14,
                background: 'var(--md-primary-soft)',
                color: 'var(--md-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <BarChart3 size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {song.title}
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                {song.artist || 'Unknown Artist'} · Performance History
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              className="btn-primary"
              style={{ padding: '9px 16px', fontSize: 13 }}
              onClick={() => {
                onPlaySong();
                onClose();
              }}
            >
              <Play size={14} /> Sing Song
            </button>
            <button className="btn-icon" onClick={onClose} aria-label="Close stats dialog">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Hero KPI Summary */}
          <div className="expressive-card report-hero" style={{ background: 'var(--md-primary-soft)' }}>
            <ShapeBadge shape="cookie9" size={96} fill={bestColor}>
              <div style={{ textAlign: 'center', color: stats.best != null ? '#14111d' : 'var(--md-on-primary-container)' }}>
                <div className="tabular" style={{ fontSize: 30, fontWeight: 900, lineHeight: 1 }}>
                  {stats.best != null ? stats.best : '—'}
                </div>
                <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', marginTop: 2 }}>
                  BEST
                </div>
              </div>
            </ShapeBadge>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <div className="report-stats-grid">
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 16, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>Practice Count</div>
                  <div className="tabular" style={{ fontSize: 22, fontWeight: 800 }}>{stats.practiceCount}</div>
                </div>
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 16, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>Average Score</div>
                  <div className="tabular" style={{ fontSize: 22, fontWeight: 800 }}>
                    {stats.avg != null ? stats.avg : '—'}
                  </div>
                </div>
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 16, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>Trend</div>
                  <div
                    className="tabular"
                    style={{
                      fontSize: 22,
                      fontWeight: 800,
                      color:
                        stats.delta == null
                          ? 'var(--md-on-surface)'
                          : stats.delta > 0
                            ? 'var(--pitch-hit)'
                            : stats.delta < 0
                              ? 'var(--pitch-miss)'
                              : 'var(--md-on-surface)',
                    }}
                  >
                    {stats.delta == null ? '—' : stats.delta > 0 ? `+${stats.delta}` : `${stats.delta}`}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Score Trend Sparkline */}
          <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
                <TrendingUp size={16} color="var(--md-primary)" /> Score Trend
              </strong>
              {stats.delta != null && (
                <span className={`chip ${stats.delta >= 0 ? 'hit' : 'miss'}`}>
                  {stats.delta >= 0 ? `+${stats.delta}` : stats.delta} pts since first attempt
                </span>
              )}
            </div>

            {chronological.length === 0 ? (
              <div style={{ padding: '22px 12px', textAlign: 'center', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
                No recorded attempts yet. Sing this song on Stage to start tracking your vocal progress!
              </div>
            ) : (
              <div>
                <svg
                  viewBox={`0 0 ${spark.width} ${spark.height}`}
                  style={{ width: '100%', height: 120, display: 'block', overflow: 'visible' }}
                  role="img"
                  aria-label={`Score trend across ${chronological.length} attempts`}
                >
                  <defs>
                    <linearGradient id={sparkGradId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--md-primary)" stopOpacity="0.34" />
                      <stop offset="100%" stopColor="var(--md-primary)" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  {[100, 82, 50].map((val) => {
                    const y = spark.padY + ((100 - val) / 100) * spark.plotH;
                    return (
                      <g key={val}>
                        <line
                          x1={spark.padX}
                          y1={y}
                          x2={spark.width - spark.padX}
                          y2={y}
                          stroke="rgba(255,255,255,0.1)"
                          strokeDasharray={val === 82 ? '4 4' : '2 4'}
                          strokeWidth="1"
                        />
                        <text
                          x={spark.padX - 6}
                          y={y + 3}
                          textAnchor="end"
                          fontSize="9"
                          fill="var(--md-on-surface-variant)"
                        >
                          {val}
                        </text>
                      </g>
                    );
                  })}
                  {spark.areaPath && (
                    <path d={spark.areaPath} fill={`url(#${sparkGradId})`} />
                  )}
                  {spark.pts.length >= 2 && (
                    <path
                      d={spark.linePath}
                      fill="none"
                      stroke="var(--md-primary)"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {spark.pts.map((p) => (
                    <circle
                      key={p.id}
                      cx={p.x}
                      cy={p.y}
                      r={spark.pts.length === 1 ? 6 : 4.5}
                      fill={scoreColorFor(p.score)}
                      stroke="var(--md-surface-lowest)"
                      strokeWidth="2"
                    >
                      <title>{`${formatDateShort(p.timestamp)}: ${p.score}`}</title>
                    </circle>
                  ))}
                </svg>
                {chronological.length === 1 ? (
                  <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
                    Sing another take to plot your score trend over time.
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 11,
                      color: 'var(--md-on-surface-variant)',
                      padding: '0 18px',
                      marginTop: 2,
                    }}
                  >
                    <span>{formatDateShort(chronological[0].timestamp)}</span>
                    <span>{formatDateShort(chronological[chronological.length - 1].timestamp)}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {feedbackErr && <div className="chip miss">{feedbackErr}</div>}

          {/* Attempt History */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <strong style={{ fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Award size={16} color="var(--md-tertiary)" /> Attempt History
              </strong>
              <span className="chip">{songSessions.length} saved</span>
            </div>

            {songSessions.length === 0 ? (
              <div className="expressive-card" style={{ fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
                No saved practice sessions for this song yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {songSessions.map((s) => {
                  const isPlaying = playingId === s.id;
                  const isLoading = loadingTakeId === s.id;
                  const isConfirming = confirmDeleteId === s.id;
                  const score = Math.round(s.overallScore || 0);
                  const shift = s.transposeSemitones || 0;
                  return (
                    <div
                      key={s.id}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 18,
                        background: 'rgba(255,255,255,0.035)',
                        border: '1px solid var(--md-glass-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 9,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0 }}>
                          <span className={`chip ${scoreChipClass(score)} tabular`} style={{ fontSize: 12.5, padding: '5px 11px' }}>
                            {score}
                          </span>
                          <span style={{ fontSize: 12.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Clock size={12} color="var(--md-on-surface-variant)" />
                            {formatDateFull(s.timestamp)}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {s.recordingPath && (
                            <button
                              className={isPlaying ? 'btn-primary' : 'btn-tonal'}
                              style={{ padding: '6px 12px', fontSize: 12 }}
                              disabled={isLoading}
                              onClick={() => toggleTake(s)}
                            >
                              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                              {isLoading ? 'Loading…' : isPlaying ? 'Pause' : 'Play Take'}
                            </button>
                          )}
                          {mobile && s.recordingPath && (
                            <button
                              className="btn-glass"
                              style={{ padding: '6px 11px', fontSize: 12 }}
                              onClick={() => handleShareTake(s)}
                              title="Share recorded take"
                            >
                              <Share2 size={13} /> Share Take
                            </button>
                          )}
                          {isConfirming ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <button
                                className="btn-glass"
                                style={{ padding: '6px 10px', fontSize: 11.5, color: 'var(--pitch-miss)', borderColor: 'var(--pitch-miss)' }}
                                onClick={() => handleDeleteClick(s.id)}
                              >
                                Delete?
                              </button>
                              <button
                                className="btn-glass"
                                style={{ padding: '6px 8px', fontSize: 11.5 }}
                                onClick={() => setConfirmDeleteId(null)}
                                aria-label="Cancel delete"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ) : (
                            <button
                              className="btn-glass"
                              style={{ padding: '6px 9px', fontSize: 12, color: 'var(--pitch-miss)' }}
                              onClick={() => handleDeleteClick(s.id)}
                              title="Delete attempt"
                              aria-label="Delete attempt"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', fontSize: 11.5 }}>
                        <span className="chip tabular">Pitch {Math.round(s.pitchScore || 0)}%</span>
                        <span className="chip tabular">Timing {Math.round(s.timingScore || 0)}%</span>
                        <span className="chip tabular">Stability {Math.round(s.stabilityScore || 0)}%</span>
                        <span className="chip">{formatBiasLabel(s.avgCentBias || 0)}</span>
                        <span className="chip primary tabular">
                          {shift === 0 ? 'Key 0' : `Key ${shift > 0 ? '+' : ''}${shift}`}
                        </span>
                        {s.octaveFold && <span className="chip">Octave fold</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>,
    document.body
  );
};
