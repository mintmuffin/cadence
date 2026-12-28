import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Repeat, TrendingUp, Award, Play, Pause, Share2 } from 'lucide-react';
import { LineScore, PracticeSession, SongRecord } from '../types';
import { ShapeBadge } from './ExpressiveShapes';
import { formatTime } from '../utils/music';
import { cadenceShareFile, isAndroidApp } from '../platform/cadenceBridge';

interface ReportModalProps {
  song: SongRecord;
  session: PracticeSession;
  outputDeviceId?: string;
  onLoopLine: (line: LineScore) => void;
  onClose: () => void;
}

export const ReportModal: React.FC<ReportModalProps> = ({ song, session, outputDeviceId, onLoopLine, onClose }) => {
  const mobile = isAndroidApp();
  const [takeUrl, setTakeUrl] = useState<string | null>(null);
  const [playingTake, setPlayingTake] = useState(false);
  const [shareErr, setShareErr] = useState('');
  const takeAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setTakeUrl(null);
    setPlayingTake(false);
    setShareErr('');
    if (session.recordingPath) {
      window.cadence.files.getMediaUrl(session.recordingPath).then(setTakeUrl).catch(() => {});
    }
    return () => {
      takeAudioRef.current?.pause();
      takeAudioRef.current = null;
    };
  }, [session.recordingPath]);

  const toggleTake = () => {
    if (!takeUrl) return;
    if (playingTake && takeAudioRef.current) {
      takeAudioRef.current.pause();
      setPlayingTake(false);
      return;
    }
    const el = takeAudioRef.current || new Audio(takeUrl);
    const elAny = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof elAny.setSinkId === 'function') {
      elAny.setSinkId(!outputDeviceId || outputDeviceId === 'default' ? '' : outputDeviceId).catch(() => {});
    }
    el.onended = () => setPlayingTake(false);
    takeAudioRef.current = el;
    el.play().catch(() => setPlayingTake(false));
    setPlayingTake(true);
  };

  const handleShareTake = async () => {
    if (!session.recordingPath) return;
    setShareErr('');
    try {
      await cadenceShareFile(session.recordingPath, 'audio/*', `${song.title} — Practice Take`);
    } catch (e: any) {
      setShareErr(String(e?.message || e || 'Could not share take.'));
    }
  };

  const biasText =
    Math.abs(session.avgCentBias) < 8
      ? 'Super centered intonation overall — right in the pocket!'
      : session.avgCentBias < 0
        ? `Tendency to sit ~${Math.abs(Math.round(session.avgCentBias))}¢ flat. Try slightly brighter vowel placement & breath support.`
        : `Tendency to push ~${Math.round(session.avgCentBias)}¢ sharp. Relax jaw tension on high sustained notes.`;

  const scoreColor =
    session.overallScore >= 82
      ? 'var(--pitch-hit)'
      : session.overallScore >= 62
        ? 'var(--pitch-close)'
        : 'var(--pitch-miss)';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ type: 'spring', stiffness: 360, damping: 24 }}
        className="modal-sheet glass-strong"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(740px, 94vw)' }}
      >
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>Practice Breakdown</h2>
            <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
              {song.title} · {song.artist}
            </p>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Hero Score Card */}
          <div
            className="expressive-card report-hero"
            style={{
              background: 'var(--md-primary-soft)',
            }}
          >
            <ShapeBadge shape="cookie9" size={96} fill={scoreColor}>
              <div style={{ textAlign: 'center', color: '#14111d' }}>
                <div className="tabular" style={{ fontSize: 30, fontWeight: 900, lineHeight: 1 }}>
                  {Math.round(session.overallScore)}
                </div>
                <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                  SCORE
                </div>
              </div>
            </ShapeBadge>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
              <div className="report-stats-grid">
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 16, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>Pitch</div>
                  <div className="tabular" style={{ fontSize: 20, fontWeight: 800 }}>{Math.round(session.pitchScore)}%</div>
                </div>
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 16, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>Timing</div>
                  <div className="tabular" style={{ fontSize: 20, fontWeight: 800 }}>{Math.round(session.timingScore)}%</div>
                </div>
                <div style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 16, padding: '10px 12px' }}>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>Stability</div>
                  <div className="tabular" style={{ fontSize: 20, fontWeight: 800 }}>{Math.round(session.stabilityScore)}%</div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <TrendingUp size={16} color="var(--md-primary)" />
                <span>{biasText}</span>
              </div>
            </div>
          </div>

          {/* Recorded Take Playback */}
          {takeUrl && (
            <div className="expressive-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 14, flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Award size={18} color="var(--md-tertiary)" />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>Your Recorded Take</div>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                    Saved locally so you can listen back objectively
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn-primary" onClick={toggleTake}>
                  {playingTake ? <Pause size={15} /> : <Play size={15} />}
                  {playingTake ? 'Pause Take' : 'Play Take'}
                </button>
                {mobile && session.recordingPath && (
                  <button className="btn-tonal" onClick={handleShareTake}>
                    <Share2 size={15} /> Share Take
                  </button>
                )}
              </div>
              {shareErr && <span className="chip miss" style={{ width: '100%' }}>{shareErr}</span>}
            </div>
          )}

          {/* Line-by-line Heatmap */}
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
              Line-by-Line Accuracy Heatmap — click any line to A-B loop it on Stage
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {session.lineScores.length === 0 ? (
                <div className="expressive-card" style={{ fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
                  No scored lyric phrases captured yet. Enable the mic and sing along to a song with notes/lyrics!
                </div>
              ) : (
                session.lineScores.map((ls) => {
                  const col =
                    ls.accuracy >= 80
                      ? 'var(--pitch-hit)'
                      : ls.accuracy >= 55
                        ? 'var(--pitch-close)'
                        : 'var(--pitch-miss)';
                  return (
                    <button
                      key={ls.lineId}
                      onClick={() => {
                        onLoopLine(ls);
                        onClose();
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        padding: '11px 14px',
                        borderRadius: 18,
                        border: '1px solid var(--md-glass-border)',
                        background: 'rgba(255,255,255,0.04)',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      <span className="tabular" style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', minWidth: 38 }}>
                        {formatTime(ls.startMs / 1000)}
                      </span>
                      <span style={{ flex: '1 1 140px', fontSize: 13, fontWeight: 600 }}>{ls.text}</span>
                      <div style={{ width: 64, height: 8, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden', flexShrink: 0 }}>
                        <div style={{ width: `${Math.round(ls.accuracy)}%`, height: '100%', background: col, borderRadius: 99 }} />
                      </div>
                      <span className="tabular" style={{ fontSize: 12, fontWeight: 800, color: col, minWidth: 38, textAlign: 'right' }}>
                        {Math.round(ls.accuracy)}%
                      </span>
                      <Repeat size={14} color="var(--md-primary)" />
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
