import React, { useEffect, useRef, useState } from 'react';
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
} from 'lucide-react';
import { SongRecord } from '../types';
import { PitchRibbon, LiveTrailPoint } from './PitchRibbon';
import { CueTicker } from './CueTicker';
import { MorphPlayButton, WavyProgressBar, ShapeBadge } from './ExpressiveShapes';
import { findActiveLineIndex, formatTime, midiToNoteName } from '../utils/music';

interface PracticeStageProps {
  song: SongRecord | null;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  liveTrail: LiveTrailPoint[];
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
  onOpenReport: () => void;
  showRomanization: boolean;
  onToggleRomanization: () => void;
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
  currentTimeSec,
  durationSec,
  liveTrail,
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
  onOpenReport,
  showRomanization,
  onToggleRomanization,
  onUpgradePitch,
  upgradingPitch,
  pitchEngine,
  synthGuideMode,
  onSynthGuideModeChange,
  onAlignNotesToLyrics,
}) => {
  const [mixOpen, setMixOpen] = useState(false);
  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);

  const offsetMs = song?.lyrics?.offsetMs || 0;
  const lyricTimeMs = currentTimeSec * 1000 - offsetMs;
  const lines = song?.lyrics?.lines || [];
  const hasRomaji = lines.some((l) => Boolean(l.romanization));
  const activeIdx = findActiveLineIndex(lines, lyricTimeMs);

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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: '18px 24px 18px', gap: 14, minHeight: 0 }}>
      {/* Top Stage Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
          {cover ? (
            <img
              src={cover}
              alt={song.title}
              style={{
                width: 56,
                height: 56,
                borderRadius: 18,
                objectFit: 'cover',
                boxShadow: '0 8px 22px rgba(0,0,0,0.35)',
                flexShrink: 0,
              }}
            />
          ) : (
            <ShapeBadge shape="cookie6" size={56} fill="var(--md-primary-container)">
              <Sparkles size={22} color="var(--md-on-primary-container)" />
            </ShapeBadge>
          )}
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {song.title}
            </h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
              <span>{song.artist}</span>
              {song.guideSource === 'hybrid-mdx' && (
                <span className="chip hit">Hybrid MDX</span>
              )}
              {song.guideSource === 'ai-mdx' && (
                <span className="chip hit">MDX AI</span>
              )}
              {song.phaseMeta && song.guideSource !== 'hybrid-mdx' && (
                <span className={`chip ${song.phaseMeta.nullQuality >= 60 ? 'hit' : 'close'}`}>
                  Null {song.phaseMeta.nullQuality}%
                </span>
              )}
              {song.noteSource && song.noteSource !== 'none' && (
                <span className={`chip ${song.noteSource === 'fcpe' || song.noteSource === 'swiftf0' ? 'hit' : 'primary'}`}>
                  {song.noteSource === 'ultrastar'
                    ? 'UltraStar'
                    : song.noteSource === 'midi'
                      ? 'MIDI'
                      : song.noteSource === 'fcpe'
                        ? 'FCPE AI'
                        : song.noteSource === 'swiftf0'
                          ? 'SwiftF0 AI'
                          : song.noteSource === 'demo'
                            ? 'Demo'
                            : 'YIN Guide'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Live Tuning Pill + Quick Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <motion.div
            animate={{ scale: pitchState === 'hit' ? 1.04 : 1 }}
            transition={{ type: 'spring', stiffness: 420, damping: 18 }}
            className="glass-surface"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '8px 16px',
              borderRadius: 99,
              borderColor: pitchState === 'hit' ? 'rgba(110,242,180,0.45)' : undefined,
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
          </motion.div>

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
        </div>
      </div>

      {/* Scrolling 60fps Pitch Ribbon Lane + Seamless M3E Cue Ticker */}
      <div
        className="glass-surface"
        style={{
          borderRadius: 28,
          padding: '8px 0 0',
          background: 'rgba(12, 10, 20, 0.42)',
          overflow: 'hidden',
          flexShrink: 0,
        }}
      >
        <div style={{ padding: '0 10px 4px' }}>
          <PitchRibbon
            currentTimeMs={currentTimeSec * 1000}
            noteBlocks={song.noteBlocks}
            referencePitch={song.referencePitch}
            liveTrail={liveTrail}
            transposeSemitones={transpose}
            octaveFold={octaveFold}
            centsTolerance={centsTolerance}
            vocalRangeLowMidi={vocalRangeLow}
            vocalRangeHighMidi={vocalRangeHigh}
            height={176}
          />
        </div>
        {lines.length > 0 && (
          <CueTicker
            lines={lines}
            lyricTimeMs={lyricTimeMs}
            showRomanization={showRomanization}
          />
        )}
      </div>

      {/* Expressive Word-by-Word Karaoke Lyrics Panel */}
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
                        fontSize: isActive ? 32 : 24,
                        fontWeight: isActive ? 800 : 700,
                        lineHeight: 1.24,
                        letterSpacing: '-0.025em',
                        color: isActive
                          ? 'var(--md-on-surface)'
                          : isPast
                            ? 'rgba(230,224,236,0.34)'
                            : 'rgba(230,224,236,0.56)',
                        transition: 'font-size 0.3s cubic-bezier(0.34,1.48,0.54,1), color 0.25s ease',
                      }}
                    >
                      {(() => {
                        const wordsMatch =
                          line.words &&
                          line.words.length > 0 &&
                          line.words.map((w) => w.text).join('').replace(/\s+/g, '') ===
                            line.text.replace(/\s+/g, '');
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
                                  textShadow: wActive ? '0 0 22px var(--md-primary-glow)' : undefined,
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
                          fontSize: isActive ? 16 : 13,
                          fontWeight: isActive ? 700 : 500,
                          letterSpacing: '0.01em',
                          marginTop: 4,
                          color: isActive
                            ? 'rgba(230,224,236,0.82)'
                            : isPast
                              ? 'rgba(230,224,236,0.22)'
                              : 'rgba(230,224,236,0.40)',
                          transition: 'font-size 0.28s cubic-bezier(0.34,1.48,0.54,1), color 0.25s ease',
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
                    {line.translation && (
                      <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 3 }}>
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

      {/* Android 17 Frosted Floating Bottom Control Toolbar */}
      <div
        className="glass-strong"
        style={{
          position: 'relative',
          borderRadius: 32,
          padding: '12px 18px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          flexShrink: 0,
        }}
      >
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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          {/* Left: Play + Solo / Mix Group */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* Key Shift */}
            <div
              className="connected-group"
              style={{ alignItems: 'center', padding: '3px 6px', gap: 4 }}
              title="Shift song key without changing speed"
            >
              <button className="btn-icon" style={{ width: 28, height: 28, border: 'none' }} onClick={() => onTranspose(-1)}>
                <Minus size={13} />
              </button>
              <span className="tabular" style={{ fontSize: 12, fontWeight: 800, minWidth: 50, textAlign: 'center' }}>
                Key {transpose > 0 ? `+${transpose}` : transpose}
              </span>
              <button className="btn-icon" style={{ width: 28, height: 28, border: 'none' }} onClick={() => onTranspose(1)}>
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

        {/* Frosted Mix Sliders Popover */}
        <AnimatePresence>
          {mixOpen && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 400, damping: 26 }}
              className="glass-strong"
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 12px)',
                left: 16,
                width: 'min(640px, calc(100% - 32px))',
                borderRadius: 26,
                padding: '14px 18px',
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 16,
                zIndex: 60,
                background: 'var(--md-surface-high)',
                backdropFilter: 'blur(40px) saturate(1.6)',
              }}
            >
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
