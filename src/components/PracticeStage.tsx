import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  SlidersHorizontal,
  Repeat,
  Minus,
  Plus,
  Mic2,
  BarChart3,
  Circle,
  Square,
  Sparkles,
  FileAudio,
  MoreVertical,
  Languages,
  Flame,
  HelpCircle,
  TrendingUp,
} from 'lucide-react';
import { SongRecord } from '../types';
import { PitchRibbon, LiveTrailPoint } from './PitchRibbon';
import { CueTicker } from './CueTicker';
import { MorphPlayButton, WavyProgressBar, ShapeBadge } from './ExpressiveShapes';
import { findActiveLineIndex, formatTime, midiToNoteName } from '../utils/music';
import { cadenceHaptic, isAndroidApp } from '../platform/cadenceBridge';

interface PracticeStageProps {
  song: SongRecord | null;
  isPlaying: boolean;
  visible?: boolean;
  themeKey?: string;
  currentTimeSec: number;
  durationSec: number;
  liveTrail: LiveTrailPoint[];
  liveTrailRef?: React.MutableRefObject<LiveTrailPoint[]>;
  liveMidi: number;
  targetMidi: number | null;
  liveCentError: number | null;
  micActive: boolean;
  recording: boolean;
  transpose: number;
  speed: number;
  instMix: number;
  guideMix: number;
  synthMix: number;
  soloMode: 'mix' | 'full' | 'inst' | 'guide';
  octaveFold: boolean;
  centsTolerance: number;
  vocalRangeLow?: number;
  vocalRangeHigh?: number;
  loopRange: { startSec: number; endSec: number } | null;
  liveScore: number;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onTranspose: (delta: number) => void;
  onSpeed: (rate: number) => void;
  onMixChange: (inst: number, guide: number, synth: number, solo?: 'mix' | 'full' | 'inst' | 'guide') => void;
  onToggleLoopLine: (startSec: number, endSec: number) => void;
  onClearLoop: () => void;
  onToggleRecord: () => void;
  onOpenLyrics: () => void;
  onOpenSyncLab: () => void;
  onOpenMicWizard: () => void;
  onToggleMic?: () => Promise<void>;
  onOpenReport: () => void;
  onOpenStats?: () => void;
  onOpenShortcuts?: () => void;
  showRomanization: boolean;
  onToggleRomanization: () => void;
  showTranslation?: boolean;
  onToggleTranslation?: () => void;
  countdownEnabled?: boolean;
  showComboEffects?: boolean;
  liveStreak?: number;
  onUpgradePitch: () => void;
  upgradingPitch: boolean;
  pitchEngine: 'fcpe' | 'swiftf0';
  synthGuideMode: 'exact' | 'notes';
  onSynthGuideModeChange: (mode: 'exact' | 'notes') => void;
  onAlignNotesToLyrics: () => void;
}

export const PracticeStage: React.FC<PracticeStageProps> = ({
  song,
  isPlaying,
  visible = true,
  themeKey = '',
  currentTimeSec,
  durationSec,
  liveTrail,
  liveTrailRef,
  liveMidi,
  targetMidi,
  liveCentError,
  micActive,
  recording,
  transpose,
  speed,
  instMix,
  guideMix,
  synthMix,
  soloMode,
  octaveFold,
  centsTolerance,
  vocalRangeLow,
  vocalRangeHigh,
  loopRange,
  liveScore,
  onTogglePlay,
  onSeek,
  onTranspose,
  onSpeed,
  onMixChange,
  onToggleLoopLine,
  onClearLoop,
  onToggleRecord,
  onOpenLyrics,
  onOpenSyncLab,
  onOpenMicWizard,
  onToggleMic,
  onOpenReport,
  onOpenStats,
  onOpenShortcuts,
  showRomanization,
  onToggleRomanization,
  showTranslation = true,
  onToggleTranslation,
  countdownEnabled = true,
  showComboEffects = true,
  liveStreak = 0,
  onUpgradePitch,
  upgradingPitch,
  pitchEngine,
  synthGuideMode,
  onSynthGuideModeChange,
  onAlignNotesToLyrics,
}) => {
  const [mixOpen, setMixOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);

  const offsetMs = song?.lyrics?.offsetMs || 0;
  const lyricTimeMs = currentTimeSec * 1000 - offsetMs;
  const lines = song?.lyrics?.lines || [];
  const hasRomaji = useMemo(() => lines.some((l) => Boolean(l.romanization)), [lines]);
  const hasTranslations = useMemo(() => lines.some((l) => Boolean(l.translation)), [lines]);
  const countdownVal = useMemo<3 | 2 | 1 | null>(() => {
    if (!countdownEnabled || !isPlaying || lines.length === 0) return null;
    for (let i = 0; i < lines.length; i++) {
      const start = lines[i].startMs;
      if (start <= lyricTimeMs) continue;
      const until = start - lyricTimeMs;
      if (until > 3200) return null;
      const gap = i === 0 ? start : start - lines[i - 1].endMs;
      const qualifies = i === 0 ? start >= 3000 : gap >= 6000;
      if (qualifies && until > 0) {
        return Math.min(3, Math.max(1, Math.ceil(until / 1000))) as 3 | 2 | 1;
      }
      return null;
    }
    return null;
  }, [countdownEnabled, isPlaying, lines, lyricTimeMs]);
  const wordsMatchMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const l of lines) {
      map.set(
        l.id,
        Boolean(
          l.words &&
            l.words.length > 0 &&
            l.words.map((w) => w.text).join('').replace(/\s+/g, '') === l.text.replace(/\s+/g, '')
        )
      );
    }
    return map;
  }, [lines]);
  const activeIdx = findActiveLineIndex(lines, lyricTimeMs);
  const mobile = isAndroidApp();

  // Smooth auto-scroll lyrics to active line
  useEffect(() => {
    activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeIdx]);

  if (!song) {
    return (
      <div className="scroll-area" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', maxWidth: 420 }}>
          <ShapeBadge shape="cookie9" size={96} fill="var(--md-primary-container)">
            <FileAudio size={38} color="var(--md-on-primary-container)" />
          </ShapeBadge>
          <h2 style={{ marginTop: 18 }}>No Song Loaded</h2>
          <p style={{ color: 'var(--md-on-surface-variant)' }}>Pick a song from Library or try the built-in warmup track.</p>
        </div>
      </div>
    );
  }

  const cover = song.coverDataUrl || song.coverUrl;
  const pitchState =
    liveCentError === null
      ? 'idle'
      : Math.abs(liveCentError) <= centsTolerance
        ? 'hit'
        : Math.abs(liveCentError) <= centsTolerance * 1.9
          ? 'close'
          : 'miss';

  const pitchColor =
    pitchState === 'hit'
      ? 'var(--pitch-hit)'
      : pitchState === 'close'
        ? 'var(--pitch-close)'
        : pitchState === 'miss'
          ? 'var(--pitch-miss)'
          : 'var(--md-on-surface-variant)';

  return (
    <div className="stage-root">
      {/* Top Stage Header */}
      <div className="stage-header-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: mobile ? 10 : 12, minWidth: 0, flex: 1 }}>
          {cover ? (
            <img
              src={cover}
              alt={song.title}
              style={{
                width: mobile ? 40 : 56,
                height: mobile ? 40 : 56,
                borderRadius: mobile ? 12 : 18,
                objectFit: 'cover',
                boxShadow: '0 6px 18px rgba(0,0,0,0.32)',
                flexShrink: 0,
              }}
            />
          ) : (
            <ShapeBadge shape="cookie6" size={mobile ? 40 : 56} fill="var(--md-primary-container)">
              <Sparkles size={mobile ? 16 : 22} color="var(--md-on-primary-container)" />
            </ShapeBadge>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <h1 className="stage-title-text" style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {song.title}
            </h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: mobile ? 'nowrap' : 'wrap', overflow: 'hidden', fontSize: mobile ? 11.5 : 12.5, color: 'var(--md-on-surface-variant)', marginTop: 1 }}>
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{song.artist}</span>
              {!mobile && song.guideSource === 'hybrid-mdx' && (
                <span className="chip hit">Hybrid MDX</span>
              )}
              {!mobile && song.guideSource === 'ai-mdx' && (
                <span className="chip hit">MDX AI</span>
              )}
              {song.guideSource === 'ai-mdx' && mobile && (
                <span className="chip hit" style={{ fontSize: 9.5, padding: '1px 6px', flexShrink: 0 }}>Center-Cancel</span>
              )}
              {!mobile && song.phaseMeta && song.guideSource !== 'hybrid-mdx' && (
                <span className={`chip ${song.phaseMeta.nullQuality >= 60 ? 'hit' : 'close'}`}>
                  Null {song.phaseMeta.nullQuality}%
                </span>
              )}
              {song.noteSource && song.noteSource !== 'none' && (
                <span className={`chip ${song.noteSource === 'fcpe' || song.noteSource === 'swiftf0' ? 'hit' : 'primary'}`} style={mobile ? { fontSize: 9.5, padding: '1px 6px', flexShrink: 0 } : undefined}>
                  {song.noteSource === 'ultrastar'
                    ? 'UltraStar'
                    : song.noteSource === 'midi'
                      ? 'MIDI'
                      : song.noteSource === 'fcpe'
                        ? 'FCPE AI'
                        : song.noteSource === 'swiftf0'
                          ? (mobile ? 'SwiftF0' : 'SwiftF0 AI')
                          : song.noteSource === 'demo'
                            ? 'Demo'
                            : 'YIN'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Live Tuning Pill + Quick Actions (Compact 1-row Mic + Overflow on Android!) */}
        {mobile ? (
          <div className="stage-actions-row" style={{ position: 'relative' }}>
            <button
              className="btn-glass"
              style={{
                padding: '0 12px',
                minHeight: 38,
                fontSize: 12,
                borderColor: micActive ? 'rgba(110,242,180,0.45)' : undefined,
                background: micActive ? 'rgba(110,242,180,0.16)' : undefined,
                color: micActive ? 'var(--pitch-hit)' : undefined,
              }}
              onClick={() => {
                cadenceHaptic('light');
                if (onToggleMic) onToggleMic().catch(() => onOpenMicWizard());
                else onOpenMicWizard();
              }}
              title="Toggle microphone"
            >
              <Mic2 size={15} />
              <span>{micActive ? 'Live' : 'Mic'}</span>
            </button>
            <button
              className={`btn-icon ${overflowOpen ? 'active' : ''}`}
              style={{ width: 38, height: 38 }}
              onClick={() => setOverflowOpen((v) => !v)}
              title="Song actions"
            >
              <MoreVertical size={18} />
            </button>

            {overflowOpen && (
              <div
                style={{ position: 'fixed', inset: 0, zIndex: 85 }}
                onClick={() => setOverflowOpen(false)}
              />
            )}
            <AnimatePresence>
              {overflowOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.16 }}
                  className="glass-strong stage-mobile-overflow"
                  style={{ background: 'var(--md-surface-high)' }}
                >
                  <button
                    className="btn-glass"
                    style={{ justifyContent: 'flex-start', border: 'none' }}
                    onClick={() => { setOverflowOpen(false); onOpenLyrics(); }}
                  >
                    <Search size={15} /> Search / Edit Lyrics
                  </button>
                  {hasRomaji && (
                    <button
                      className={`btn-glass ${showRomanization ? 'active' : ''}`}
                      style={{ justifyContent: 'flex-start', border: 'none' }}
                      onClick={() => { setOverflowOpen(false); onToggleRomanization(); }}
                    >
                      <Sparkles size={15} /> Romaji: {showRomanization ? 'ON' : 'OFF'}
                    </button>
                  )}
                  {hasTranslations && onToggleTranslation && (
                    <button
                      className={`btn-glass ${showTranslation ? 'active' : ''}`}
                      style={{ justifyContent: 'flex-start', border: 'none' }}
                      onClick={() => { setOverflowOpen(false); onToggleTranslation(); }}
                    >
                      <Languages size={15} /> Translation: {showTranslation ? 'ON' : 'OFF'}
                    </button>
                  )}
                  {song.fullAudioPath && song.instAudioPath && (
                    <button
                      className="btn-glass"
                      style={{ justifyContent: 'flex-start', border: 'none' }}
                      onClick={() => { setOverflowOpen(false); onOpenSyncLab(); }}
                    >
                      <SlidersHorizontal size={15} /> Sync Full + Inst
                    </button>
                  )}
                  {song.lyrics &&
                    song.lyrics.lines.length > 0 &&
                    (song.noteBlocks?.length || song.referencePitch?.length) &&
                    song.noteSource !== 'ultrastar' &&
                    song.noteSource !== 'midi' && (
                      <button
                        className="btn-glass"
                        style={{ justifyContent: 'flex-start', border: 'none' }}
                        onClick={() => { setOverflowOpen(false); onAlignNotesToLyrics(); }}
                      >
                        <Sparkles size={15} color="var(--md-primary)" /> Snap Notes to Lyrics
                      </button>
                    )}
                  {song.guideAudioPath &&
                    song.noteSource !== 'ultrastar' &&
                    song.noteSource !== 'midi' && (
                      <button
                        className="btn-glass"
                        disabled={upgradingPitch}
                        style={{ justifyContent: 'flex-start', border: 'none' }}
                        onClick={() => { setOverflowOpen(false); onUpgradePitch(); }}
                      >
                        <Sparkles size={15} /> {upgradingPitch ? 'Analyzing…' : 'Re-analyze Pitch (SwiftF0)'}
                      </button>
                    )}
                  <button
                    className="btn-glass"
                    style={{ justifyContent: 'flex-start', border: 'none' }}
                    onClick={() => { setOverflowOpen(false); onOpenMicWizard(); }}
                  >
                    <Mic2 size={15} /> Mic &amp; Latency Setup
                  </button>
                  <button
                    className="btn-glass"
                    style={{ justifyContent: 'flex-start', border: 'none' }}
                    onClick={() => { setOverflowOpen(false); onOpenReport(); }}
                  >
                    <BarChart3 size={15} /> Session Report
                  </button>
                  {onOpenStats && (
                    <button
                      className="btn-glass"
                      style={{ justifyContent: 'flex-start', border: 'none' }}
                      onClick={() => { setOverflowOpen(false); onOpenStats(); }}
                    >
                      <TrendingUp size={15} /> Song Stats &amp; History
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        ) : (
        <div className="stage-actions-row">
          <div
            className="glass-surface stage-tuning-pill"
            style={{
              borderColor: pitchState === 'hit' ? 'rgba(110,242,180,0.45)' : undefined,
              transform: pitchState === 'hit' ? 'scale(1.03)' : 'scale(1)',
              transition: 'transform 0.16s ease, border-color 0.16s ease',
            }}
          >
            <div style={{ textAlign: 'center', minWidth: 42 }}>
              <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.06em', color: 'var(--md-on-surface-variant)' }}>TARGET</div>
              <div className="tabular" style={{ fontSize: 15, fontWeight: 800 }}>
                {targetMidi !== null ? midiToNoteName(targetMidi) : '—'}
              </div>
            </div>
            <div style={{ width: 1, height: 24, background: 'var(--md-glass-border)' }} />
            <div style={{ textAlign: 'center', minWidth: 44 }}>
              <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.06em', color: 'var(--md-on-surface-variant)' }}>YOU</div>
              <div className="tabular" style={{ fontSize: 15, fontWeight: 800, color: pitchColor }}>
                {micActive && liveMidi > 0 ? midiToNoteName(liveMidi) : '—'}
              </div>
            </div>
            <div style={{ width: 1, height: 24, background: 'var(--md-glass-border)' }} />
            <div style={{ textAlign: 'center', minWidth: 48 }}>
              <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.06em', color: 'var(--md-on-surface-variant)' }}>DELTA</div>
              <div className="tabular" style={{ fontSize: 14, fontWeight: 800, color: pitchColor }}>
                {liveCentError === null ? '—' : `${liveCentError > 0 ? '+' : ''}${Math.round(liveCentError)}¢`}
              </div>
            </div>
            {micActive && (
              <>
                <div style={{ width: 1, height: 24, background: 'var(--md-glass-border)' }} />
                <div style={{ textAlign: 'center', minWidth: 40 }}>
                  <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '0.06em', color: 'var(--md-on-surface-variant)' }}>SCORE</div>
                  <div className="tabular" style={{ fontSize: 15, fontWeight: 900, color: 'var(--md-primary)' }}>
                    {Math.round(liveScore)}
                  </div>
                </div>
              </>
            )}
          </div>

          <button className="btn-glass" onClick={onOpenLyrics}>
            <Search size={15} /> Lyrics
          </button>
          {hasRomaji && (
            <button
              className={`btn-glass ${showRomanization ? 'active' : ''}`}
              onClick={onToggleRomanization}
              title="Toggle Japanese auto-romanization"
            >
              Romaji
            </button>
          )}
          {hasTranslations && onToggleTranslation && (
            <button
              className={`btn-glass ${showTranslation ? 'active' : ''}`}
              onClick={onToggleTranslation}
              title="Toggle lyrics translation"
            >
              <Languages size={14} /> Trans
            </button>
          )}
          {song.fullAudioPath && song.instAudioPath && (
            <button className="btn-glass" onClick={onOpenSyncLab} title="Auto-align or manually sync Official + Instrumental">
              <SlidersHorizontal size={15} /> Sync
            </button>
          )}
          {song.lyrics &&
            song.lyrics.lines.length > 0 &&
            (song.noteBlocks?.length || song.referencePitch?.length) &&
            song.noteSource !== 'ultrastar' &&
            song.noteSource !== 'midi' && (
              <button
                className="btn-glass"
                style={{ padding: '8px 12px', fontSize: 12 }}
                onClick={onAlignNotesToLyrics}
                title="Final clean: keep only sung syllable notes aligned to your lyrics and label each note bar!"
              >
                <Sparkles size={13} color="var(--md-primary)" /> Snap to Lyrics
              </button>
            )}
          {song.guideAudioPath &&
            song.noteSource !== 'ultrastar' &&
            song.noteSource !== 'midi' && (
              <button
                className={song.noteSource === pitchEngine ? 'btn-glass' : 'btn-tonal'}
                style={{ padding: '8px 13px', fontSize: 12 }}
                disabled={upgradingPitch}
                onClick={onUpgradePitch}
                title={`Re-analyze acapella with ${pitchEngine.toUpperCase()} + SwiftF0 voicing ensemble & R(τ) periodicity`}
              >
                <Sparkles size={14} />{' '}
                {upgradingPitch
                  ? 'Analyzing…'
                  : song.noteSource === pitchEngine
                    ? 'Re-analyze'
                    : `Upgrade (${pitchEngine.toUpperCase()})`}
              </button>
            )}
          <button className="btn-glass" onClick={onOpenMicWizard}>
            <Mic2 size={15} color={micActive ? 'var(--pitch-hit)' : undefined} />
            {micActive ? 'Mic Live' : 'Mic'}
          </button>
          <button className="btn-glass" onClick={onOpenReport} title="Session Breakdown">
            <BarChart3 size={15} />
          </button>
          {onOpenStats && (
            <button className="btn-glass" onClick={onOpenStats} title="Song Stats & History">
              <TrendingUp size={15} /> Stats
            </button>
          )}
          {onOpenShortcuts && (
            <button className="btn-icon" style={{ width: 38, height: 38 }} onClick={onOpenShortcuts} title="Keyboard Shortcuts (?)">
              <HelpCircle size={16} />
            </button>
          )}
        </div>
        )}
      </div>

      {/* Content split: column on desktop/portrait, compact 2-column on landscape phones */}
      <div className="stage-content-split">
      {/* Scrolling 60fps Pitch Ribbon Lane + Seamless M3E Cue Ticker */}
      <div
        className="glass-surface stage-ribbon-card"
        style={{
          borderRadius: mobile ? 22 : 28,
          padding: mobile ? '2px 0 0' : '8px 0 0',
          background: 'rgba(12, 10, 20, 0.42)',
          overflow: 'hidden',
          flexShrink: 0,
          position: 'relative',
        }}
      >
        <AnimatePresence>
          {showComboEffects && micActive && liveStreak >= 3 && (
            <motion.div
              key="combo-badge"
              initial={{ opacity: 0, scale: 0.78, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.85, y: -4 }}
              transition={{ type: 'spring', stiffness: 420, damping: 24 }}
              className={`combo-badge ${liveStreak >= 12 ? 'hot' : ''}`}
            >
              <Flame size={13} />
              <span className="tabular">{liveStreak}</span>
              <span className="combo-label">Streak</span>
            </motion.div>
          )}
        </AnimatePresence>
        {mobile && (
          <div className="stage-mobile-inline-tuner">
            <div>
              <span style={{ fontSize: 9, fontWeight: 800, opacity: 0.6 }}>TGT</span>
              <span className="tabular" style={{ fontSize: 13, fontWeight: 800 }}>
                {targetMidi !== null ? midiToNoteName(targetMidi) : '—'}
              </span>
            </div>
            <div>
              <span style={{ fontSize: 9, fontWeight: 800, opacity: 0.6 }}>YOU</span>
              <span className="tabular" style={{ fontSize: 13, fontWeight: 800, color: pitchColor }}>
                {micActive && liveMidi > 0 ? midiToNoteName(liveMidi) : '—'}
              </span>
            </div>
            <div>
              <span style={{ fontSize: 9, fontWeight: 800, opacity: 0.6 }}>Δ</span>
              <span className="tabular" style={{ fontSize: 12.5, fontWeight: 800, color: pitchColor }}>
                {liveCentError === null ? '—' : `${liveCentError > 0 ? '+' : ''}${Math.round(liveCentError)}¢`}
              </span>
            </div>
            {micActive && (
              <div>
                <span style={{ fontSize: 9, fontWeight: 800, opacity: 0.6 }}>PTS</span>
                <span className="tabular" style={{ fontSize: 13, fontWeight: 900, color: 'var(--md-primary)' }}>
                  {Math.round(liveScore)}
                </span>
              </div>
            )}
          </div>
        )}
        <div className="stage-ribbon-canvas-wrap" style={{ padding: mobile ? '2px 6px 2px' : '0 10px 4px' }}>
          <PitchRibbon
            currentTimeMs={currentTimeSec * 1000}
            isPlaying={isPlaying}
            micActive={micActive}
            visible={visible}
            themeKey={themeKey}
            noteBlocks={song.noteBlocks}
            referencePitch={song.referencePitch}
            liveTrail={liveTrail}
            liveTrailRef={liveTrailRef}
            transposeSemitones={transpose}
            octaveFold={octaveFold}
            centsTolerance={centsTolerance}
            vocalRangeLowMidi={vocalRangeLow}
            vocalRangeHighMidi={vocalRangeHigh}
            showComboEffects={showComboEffects}
            height={mobile ? 116 : 176}
          />
        </div>
        {lines.length > 0 && !mobile && (
          <CueTicker
            lines={lines}
            lyricTimeMs={lyricTimeMs}
            showRomanization={showRomanization}
          />
        )}
      </div>

      {/* Expressive Word-by-Word Karaoke Lyrics Panel */}
      <div className="stage-lyrics-wrap">
        <AnimatePresence>
          {countdownVal !== null && (
            <motion.div
              key={`cd-${countdownVal}`}
              initial={{ opacity: 0, scale: 0.72, y: -8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 1.12, y: -6 }}
              transition={{ type: 'spring', stiffness: 460, damping: 24 }}
              className="countdown-pill"
              aria-live="polite"
            >
              <span className="countdown-dots" aria-hidden="true">
                {[3, 2, 1].map((d) => (
                  <span key={d} className={`countdown-dot ${countdownVal <= d ? 'lit' : ''}`} />
                ))}
              </span>
              <span className="countdown-num tabular">{countdownVal}</span>
              <span className="countdown-label">Get Ready</span>
            </motion.div>
          )}
        </AnimatePresence>
      <div
        ref={lyricsScrollRef}
        className="lyrics-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '18px 24px 28px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          scrollBehavior: 'smooth',
          maskImage: 'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 14%, black 86%, transparent 100%)',
        }}
      >
        {lines.length === 0 ? (
          <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--md-on-surface-variant)' }}>
            <p style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>No lyrics attached yet.</p>
            <button className="btn-primary" onClick={onOpenLyrics}>
              <Search size={16} /> Search All 7 Lyrics Platforms
            </button>
          </div>
        ) : (
          <>
            <div style={{ height: 34 }} />
            {lines.map((line, idx) => {
              const isActive = idx === activeIdx;
              const isPast = idx < activeIdx;
              const isLooped =
                loopRange &&
                Math.abs(loopRange.startSec - (line.startMs + offsetMs) / 1000) < 0.35;

              return (
                <div
                  key={line.id}
                  ref={isActive ? activeLineRef : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    cursor: 'pointer',
                    padding: '6px 12px',
                    borderRadius: 20,
                    background: isLooped ? 'var(--md-tertiary-soft)' : isActive ? 'rgba(255,255,255,0.04)' : 'transparent',
                    transition: 'background 0.25s ease, transform 0.35s cubic-bezier(0.34,1.48,0.54,1)',
                    transform: isActive ? 'scale(1.015) translateX(6px)' : 'scale(1)',
                  }}
                  onClick={() => onSeek(Math.max(0, (line.startMs + offsetMs) / 1000))}
                >
                  <div style={{ flex: 1 }}>
                    <div
                      style={{
                        fontSize: mobile ? 20 : 28,
                        fontWeight: isActive ? 800 : 700,
                        lineHeight: 1.24,
                        letterSpacing: '-0.02em',
                        transformOrigin: 'left center',
                        transform: isActive ? (mobile ? 'scale(1.03)' : 'scale(1.12)') : 'scale(0.92)',
                        color: isActive
                          ? 'var(--md-on-surface)'
                          : isPast
                            ? 'rgba(230,224,236,0.34)'
                            : 'rgba(230,224,236,0.56)',
                        transition: 'transform 0.22s ease, color 0.18s ease',
                      }}
                    >
                      {(() => {
                        const wordsMatch = wordsMatchMap.get(line.id);
                        if (wordsMatch && line.words) {
                          return line.words.map((w, wi) => {
                            const wActive = isActive && lyricTimeMs >= w.startMs && lyricTimeMs <= w.endMs + 40;
                            const wDone = isActive && lyricTimeMs > w.endMs + 40;
                            return (
                              <span
                                key={wi}
                                style={{
                                  color: wActive
                                    ? 'var(--md-primary)'
                                    : wDone
                                      ? 'var(--md-on-surface)'
                                      : undefined,
                                  transition: 'color 0.08s linear',
                                }}
                              >
                                {w.text}
                              </span>
                            );
                          });
                        }
                        return line.text;
                      })()}
                    </div>
                    {showRomanization && line.romanization && (
                      <div
                        style={{
                          fontSize: mobile ? 12.5 : 15,
                          fontWeight: isActive ? 700 : 500,
                          letterSpacing: '0.01em',
                          marginTop: 4,
                          color: isActive
                            ? 'rgba(230,224,236,0.82)'
                            : isPast
                              ? 'rgba(230,224,236,0.22)'
                              : 'rgba(230,224,236,0.40)',
                          transition: 'color 0.18s ease',
                        }}
                      >
                        {isActive && line.romanizedWords && line.romanizedWords.length > 0
                          ? line.romanizedWords.map((rw, rwi) => {
                              const rwActive = lyricTimeMs >= rw.startMs && lyricTimeMs <= rw.endMs + 50;
                              const rwDone = lyricTimeMs > rw.endMs + 50;
                              return (
                                <span
                                  key={rwi}
                                  style={{
                                    color: rwActive
                                      ? 'var(--md-primary)'
                                      : rwDone
                                        ? 'var(--md-on-surface)'
                                        : undefined,
                                    transition: 'color 0.08s linear',
                                  }}
                                >
                                  {rw.text}
                                </span>
                              );
                            })
                          : line.romanization}
                      </div>
                    )}
                    {showTranslation && line.translation && (
                      <div className="lyrics-trans-line">
                        {line.translation}
                      </div>
                    )}
                  </div>

                  <button
                    className={`btn-icon ${isLooped ? 'active' : ''}`}
                    style={{ width: 34, height: 34, opacity: isActive || isLooped ? 1 : 0.28 }}
                    title="Loop this phrase (A-B practice)"
                    onClick={(e) => {
                      e.stopPropagation();
                      const s = Math.max(0, (line.startMs + offsetMs) / 1000 - 0.35);
                      const en = Math.min(durationSec, (line.endMs + offsetMs) / 1000 + 0.5);
                      if (isLooped) onClearLoop();
                      else onToggleLoopLine(s, en);
                    }}
                  >
                    <Repeat size={14} />
                  </button>
                </div>
              );
            })}
            <div style={{ height: 48 }} />
          </>
        )}
      </div>
      </div>
      </div>

      {/* Android 17 Frosted Floating Bottom Control Toolbar */}
      <div className="glass-strong stage-toolbar">
        {/* Wavy Progress Bar row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="tabular" style={{ fontSize: 12, fontWeight: 700, minWidth: 38, color: 'var(--md-on-surface-variant)' }}>
            {formatTime(currentTimeSec)}
          </span>
          <WavyProgressBar
            currentSec={currentTimeSec}
            durationSec={durationSec}
            isPlaying={isPlaying}
            onSeek={onSeek}
            loopStartSec={loopRange?.startSec}
            loopEndSec={loopRange?.endSec}
          />
          <span className="tabular" style={{ fontSize: 12, fontWeight: 700, minWidth: 38, textAlign: 'right', color: 'var(--md-on-surface-variant)' }}>
            {formatTime(durationSec)}
          </span>
        </div>

        {/* Controls Row */}
        {mobile ? (
          <div className="stage-toolbar-row">
            <div className="stage-toolbar-group" style={{ flex: 1 }}>
              <MorphPlayButton isPlaying={isPlaying} onClick={() => { cadenceHaptic('light'); onTogglePlay(); }} size={46} />
              <div className="connected-group" style={{ padding: 3, gap: 2 }}>
                {(
                  [
                    { id: 'mix', label: 'Mix' },
                    { id: 'inst', label: 'Inst' },
                    { id: 'guide', label: 'Guide' },
                    ...(song.fullAudioPath ? [{ id: 'full', label: 'Full' }] : []),
                  ] as { id: 'mix' | 'full' | 'inst' | 'guide'; label: string }[]
                ).map((mode) => (
                  <button
                    key={mode.id}
                    className={`connected-btn ${soloMode === mode.id ? 'active' : ''}`}
                    style={{ padding: '6px 9px', fontSize: 11 }}
                    onClick={() => onMixChange(instMix, guideMix, synthMix, mode.id)}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="stage-toolbar-group" style={{ flexShrink: 0 }}>
              <button
                className={`btn-icon ${mixOpen || loopRange || transpose !== 0 || Math.abs(speed - 1) > 0.02 ? 'active' : ''}`}
                style={{ width: 40, height: 40 }}
                onClick={() => setMixOpen((o) => !o)}
                title="Mix, Key, Speed & Loop"
              >
                <SlidersHorizontal size={17} />
              </button>
              <button
                className={`btn-icon ${recording ? 'active' : ''}`}
                style={{
                  width: 40,
                  height: 40,
                  borderColor: recording ? '#ff4d6d' : undefined,
                  background: recording ? 'rgba(255, 77, 109, 0.25)' : undefined,
                }}
                onClick={() => { cadenceHaptic('medium'); onToggleRecord(); }}
                title="Record take"
              >
                {recording ? <Square size={14} fill="#ff4d6d" color="#ff4d6d" /> : <Circle size={15} fill="#ff4d6d" color="#ff4d6d" />}
              </button>
            </div>
          </div>
        ) : (
        <div className="stage-toolbar-row">
          {/* Left: Play + Solo / Mix Group */}
          <div className="stage-toolbar-group">
            <MorphPlayButton isPlaying={isPlaying} onClick={onTogglePlay} size={58} />

            <div className="connected-group">
              {(
                [
                  { id: 'mix', label: 'Mix' },
                  { id: 'inst', label: 'Inst' },
                  { id: 'guide', label: 'Guide' },
                  ...(song.fullAudioPath ? [{ id: 'full', label: 'Full' }] : []),
                ] as { id: 'mix' | 'full' | 'inst' | 'guide'; label: string }[]
              ).map((mode) => (
                <button
                  key={mode.id}
                  className={`connected-btn ${soloMode === mode.id ? 'active' : ''}`}
                  onClick={() => onMixChange(instMix, guideMix, synthMix, mode.id)}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            <button
              className={`btn-glass ${mixOpen ? 'active' : ''}`}
              onClick={() => setMixOpen((o) => !o)}
              title="Blend Instrumental, Acapella Guide & Synth Melody"
            >
              <SlidersHorizontal size={15} /> Levels
            </button>
          </div>

          {/* Right: Transpose, Speed, Loop, Record */}
          <div className="stage-toolbar-group">
            {/* Key Shift */}
            <div
              className="connected-group"
              style={{ alignItems: 'center', padding: '3px 6px', gap: 4 }}
              title="Shift song key without changing speed"
            >
              <button className="btn-icon key-step-btn" style={{ width: 28, height: 28, border: 'none' }} onClick={() => onTranspose(-1)}>
                <Minus size={13} />
              </button>
              <span className="tabular" style={{ fontSize: 12, fontWeight: 800, minWidth: 46, textAlign: 'center' }}>
                Key {transpose > 0 ? `+${transpose}` : transpose}
              </span>
              <button className="btn-icon key-step-btn" style={{ width: 28, height: 28, border: 'none' }} onClick={() => onTranspose(1)}>
                <Plus size={13} />
              </button>
            </div>

            {/* Pitch-Preserving Speed */}
            <div className="connected-group">
              {[0.75, 0.85, 1.0].map((r) => (
                <button
                  key={r}
                  className={`connected-btn tabular ${Math.abs(speed - r) < 0.02 ? 'active' : ''}`}
                  onClick={() => onSpeed(r)}
                >
                  {r === 1 ? '1×' : `${r}×`}
                </button>
              ))}
            </div>

            {loopRange && (
              <button className="btn-glass active" onClick={onClearLoop} title="Clear A-B loop">
                <Repeat size={14} /> Loop ON
              </button>
            )}

            <button
              className={`btn-glass ${recording ? 'active' : ''}`}
              onClick={onToggleRecord}
              style={{
                borderColor: recording ? '#ff4d6d' : undefined,
                background: recording ? 'rgba(255, 77, 109, 0.22)' : undefined,
              }}
              title="Record your singing take"
            >
              {recording ? <Square size={13} fill="#ff4d6d" color="#ff4d6d" /> : <Circle size={13} fill="#ff4d6d" color="#ff4d6d" />}
              {recording ? 'Stop Rec' : 'Record'}
            </button>
          </div>
        </div>
        )}

        {/* Outside-tap scrim + Frosted Mix / Controls Sheet Popover */}
        {mixOpen && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 55 }} onClick={() => setMixOpen(false)} />
        )}
        <AnimatePresence>
          {mixOpen && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 400, damping: 26 }}
              className="glass-strong mix-popover-grid stage-controls-sheet"
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 10px)',
                left: 6,
                right: mobile ? 6 : undefined,
                width: mobile ? 'auto' : 'min(640px, calc(100% - 16px))',
                borderRadius: 24,
                padding: '14px 16px',
                zIndex: 60,
                background: 'var(--md-surface-high)',
              }}
            >
              {mobile && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingBottom: 10, borderBottom: '1px solid var(--md-glass-border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 700 }}>Key Transpose</span>
                    <div className="connected-group" style={{ alignItems: 'center', padding: '2px 4px', gap: 4 }}>
                      <button className="btn-icon key-step-btn" style={{ width: 32, height: 32, border: 'none' }} onClick={() => onTranspose(-1)}>
                        <Minus size={14} />
                      </button>
                      <span className="tabular" style={{ fontSize: 12.5, fontWeight: 800, minWidth: 48, textAlign: 'center' }}>
                        Key {transpose > 0 ? `+${transpose}` : transpose}
                      </span>
                      <button className="btn-icon key-step-btn" style={{ width: 32, height: 32, border: 'none' }} onClick={() => onTranspose(1)}>
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 700 }}>Speed</span>
                    <div className="connected-group">
                      {[0.75, 0.85, 1.0].map((r) => (
                        <button
                          key={r}
                          className={`connected-btn tabular ${Math.abs(speed - r) < 0.02 ? 'active' : ''}`}
                          onClick={() => onSpeed(r)}
                        >
                          {r === 1 ? '1×' : `${r}×`}
                        </button>
                      ))}
                    </div>
                  </div>
                  {loopRange && (
                    <button className="btn-glass active" style={{ width: '100%' }} onClick={onClearLoop}>
                      <Repeat size={14} /> Clear Phrase Loop
                    </button>
                  )}
                </div>
              )}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  <span>Instrumental Backing</span>
                  <span className="tabular">{Math.round(instMix * 100)}%</span>
                </div>
                <input
                  className="m3-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={instMix}
                  onChange={(e) => onMixChange(parseFloat(e.target.value), guideMix, synthMix, 'mix')}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  <span>Acapella Guide</span>
                  <span className="tabular">{Math.round(guideMix * 100)}%</span>
                </div>
                <input
                  className="m3-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={guideMix}
                  onChange={(e) => onMixChange(instMix, parseFloat(e.target.value), synthMix, 'mix')}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  <span>Synth Melody Guide</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      className={`connected-btn ${synthGuideMode !== 'notes' ? 'active' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 10, borderRadius: 99 }}
                      onClick={() => onSynthGuideModeChange('exact')}
                      title="Follow exact continuous pitch curve with vocal envelope"
                    >
                      Exact
                    </button>
                    <button
                      className={`connected-btn ${synthGuideMode === 'notes' ? 'active' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 10, borderRadius: 99 }}
                      onClick={() => onSynthGuideModeChange('notes')}
                      title="Snap synth to crisp quantized note blocks"
                    >
                      Notes
                    </button>
                    <span className="tabular">{Math.round(synthMix * 100)}%</span>
                  </div>
                </div>
                <input
                  className="m3-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={synthMix}
                  onChange={(e) => onMixChange(instMix, guideMix, parseFloat(e.target.value), 'mix')}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
