import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Volume2, Mic2, CheckCircle2, Sparkles, ArrowRight } from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import { midiToNoteName, signedCentError } from '../utils/music';
import { ShapeBadge } from './ExpressiveShapes';
import { cadenceHaptic, cadenceOpenAppSettings, isAndroidApp } from '../platform/cadenceBridge';

interface WarmupViewProps {
  micActive: boolean;
  liveMidi: number;
  liveConfidence: number;
  octaveFold: boolean;
  vocalRangeLow?: number;
  vocalRangeHigh?: number;
  onToggleMic: () => Promise<void>;
  onSaveRange: (lowMidi: number, highMidi: number) => void;
}

const RANGE_PRESETS: Record<'low' | 'mid' | 'high', number[]> = {
  low: [48, 50, 52, 53, 55, 57, 59, 60],
  mid: [55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72],
  high: [62, 64, 65, 67, 69, 71, 72, 74, 76],
};

export const WarmupView: React.FC<WarmupViewProps> = ({
  micActive,
  liveMidi,
  liveConfidence,
  octaveFold,
  vocalRangeLow,
  vocalRangeHigh,
  onToggleMic,
  onSaveRange,
}) => {
  const [rangePreset, setRangePreset] = useState<'low' | 'mid' | 'high' | 'mine'>('mid');
  const [micError, setMicError] = useState('');
  const [targetMidi, setTargetMidi] = useState(60); // C4
  const [heldMs, setHeldMs] = useState(0);
  const [streak, setStreak] = useState(0);
  const [rangeMode, setRangeMode] = useState<'idle' | 'low' | 'high'>('idle');
  const [capLow, setCapLow] = useState<number | null>(vocalRangeLow ?? null);
  const [capHigh, setCapHigh] = useState<number | null>(vocalRangeHigh ?? null);

  const mobile = isAndroidApp();
  const drillNotes = (() => {
    if (rangePreset === 'mine' && vocalRangeLow && vocalRangeHigh && vocalRangeHigh > vocalRangeLow) {
      const arr: number[] = [];
      for (let n = vocalRangeLow; n <= vocalRangeHigh; n++) arr.push(n);
      return arr;
    }
    return RANGE_PRESETS[rangePreset === 'mine' ? 'mid' : rangePreset];
  })();

  const safeToggleMic = async () => {
    setMicError('');
    try {
      await onToggleMic();
    } catch (e: any) {
      setMicError(e?.message || 'Microphone permission denied — allow mic access to use drills.');
    }
  };

  const err = liveMidi > 0 && liveConfidence > 0.65 ? signedCentError(liveMidi, targetMidi, octaveFold) : null;
  const inTune = err !== null && Math.abs(err) <= 35;

  // Hold-in-tune tracker for Pitch Match drill
  useEffect(() => {
    if (!micActive || rangeMode !== 'idle') return;
    const id = window.setInterval(() => {
      if (inTune) {
        setHeldMs((prev) => {
          const next = prev + 60;
          if (next >= 900) {
            cadenceHaptic('success');
            setStreak((s) => s + 1);
            const idx = Math.floor(Math.random() * drillNotes.length);
            const nextNote = drillNotes[idx];
            setTargetMidi(nextNote);
            audioEngine.playReferenceTone(nextNote, 700);
            return 0;
          }
          return next;
        });
      } else {
        setHeldMs((prev) => Math.max(0, prev - 35));
      }
    }, 60);
    return () => window.clearInterval(id);
  }, [micActive, inTune, rangeMode, drillNotes]);

  // Vocal Range capture
  useEffect(() => {
    if (rangeMode === 'idle' || liveMidi <= 0 || liveConfidence < 0.72) return;
    const rounded = Math.round(liveMidi);
    if (rounded < 36 || rounded > 90) return;
    if (rangeMode === 'low') {
      setCapLow((prev) => (prev === null ? rounded : Math.min(prev, rounded)));
    } else if (rangeMode === 'high') {
      setCapHigh((prev) => (prev === null ? rounded : Math.max(prev, rounded)));
    }
  }, [liveMidi, liveConfidence, rangeMode]);

  const gaugePct = err !== null ? Math.max(5, Math.min(95, 50 + (err / 100) * 45)) : 50;

  return (
    <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
        <div>
          {!mobile && (
            <span className="chip primary" style={{ marginBottom: 10 }}>
              <Sparkles size={12} /> Daily Vocal Drills
            </span>
          )}
          <h1 style={{ margin: 0, fontSize: 34, fontWeight: 800, letterSpacing: '-0.03em' }}>
            Warmup &amp; Range Finder
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--md-on-surface-variant)' }}>
            Lock onto a tone for 1 second to advance!
          </p>
        </div>

        <button className={micActive ? 'btn-tonal' : 'btn-primary'} onClick={safeToggleMic}>
          <Mic2 size={17} />
          {micActive ? 'Mic Listening' : 'Enable Mic'}
        </button>
      </div>

      {micError && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 16,
            background: 'rgba(255,123,148,0.14)',
            border: '1px solid rgba(255,123,148,0.35)',
            color: 'var(--pitch-miss)',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span>{micError}</span>
          {mobile && (
            <button className="btn-glass" style={{ padding: '5px 12px', fontSize: 11.5 }} onClick={() => cadenceOpenAppSettings()}>
              Open Settings
            </button>
          )}
        </div>
      )}

      <div className="warmup-grid">
        {/* Pitch Match Trainer */}
        <div className="expressive-card warmup-card" style={{ display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'center' }}>
          <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 16 }}>Pitch-Match Trainer</strong>
            <span className="chip hit tabular">Streak: {streak}</span>
          </div>

          <div className="connected-group" style={{ maxWidth: '100%' }}>
            {(
              [
                { id: 'low', label: 'Low' },
                { id: 'mid', label: 'Mid' },
                { id: 'high', label: 'High' },
                ...(vocalRangeLow && vocalRangeHigh ? [{ id: 'mine', label: 'My Range' }] : []),
              ] as { id: 'low' | 'mid' | 'high' | 'mine'; label: string }[]
            ).map((p) => (
              <button
                key={p.id}
                className={`connected-btn ${rangePreset === p.id ? 'active' : ''}`}
                onClick={() => {
                  setRangePreset(p.id);
                  const list = p.id === 'mine' && vocalRangeLow && vocalRangeHigh
                    ? [Math.round((vocalRangeLow + vocalRangeHigh) / 2)]
                    : RANGE_PRESETS[p.id === 'mine' ? 'mid' : p.id];
                  const first = list[Math.floor(list.length / 2)];
                  setTargetMidi(first);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="warmup-match-row">
            <motion.div
              animate={{ scale: inTune ? 1.08 : 1 }}
              transition={{ type: 'spring', stiffness: 400, damping: 20 }}
            >
              <ShapeBadge
                shape={inTune ? 'sunnyBurst' : 'cookie7'}
                size={118}
                fill={inTune ? 'var(--pitch-hit)' : 'var(--md-primary-container)'}
              >
                <div style={{ textAlign: 'center', color: inTune ? '#121814' : 'var(--md-on-primary-container)' }}>
                  <div style={{ fontSize: 32, fontWeight: 900, lineHeight: 1 }}>{midiToNoteName(targetMidi)}</div>
                  <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.85, marginTop: 4 }}>TARGET</div>
                </div>
              </ShapeBadge>
            </motion.div>

            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>You're singing</div>
              <div className="tabular warmup-note-big" style={{ fontSize: 38, fontWeight: 800, color: inTune ? 'var(--pitch-hit)' : 'var(--md-on-surface)' }}>
                {micActive && liveMidi > 0 ? midiToNoteName(liveMidi) : '—'}
              </div>
              <div className="tabular" style={{ fontSize: 13, color: err === null ? 'var(--md-on-surface-variant)' : inTune ? 'var(--pitch-hit)' : 'var(--pitch-close)' }}>
                {err === null ? 'Sing to measure' : `${err > 0 ? '+' : ''}${Math.round(err)}¢ ${Math.abs(err) <= 35 ? 'spot on!' : err > 0 ? 'sharp ↓' : 'flat ↑'}`}
              </div>
            </div>
          </div>

          {/* Horizontal tuning gauge */}
          <div style={{ width: '100%', maxWidth: 420 }}>
            <div style={{ position: 'relative', height: 18, borderRadius: 99, background: 'rgba(0,0,0,0.28)', border: '1px solid var(--md-glass-border)' }}>
              <div style={{ position: 'absolute', left: '38%', right: '38%', top: 0, bottom: 0, background: 'rgba(110,242,180,0.18)', borderRadius: 99 }} />
              <div
                style={{
                  position: 'absolute',
                  left: `${gaugePct}%`,
                  top: -3,
                  width: 10,
                  height: 24,
                  borderRadius: 99,
                  transform: 'translateX(-50%)',
                  background: err === null ? 'var(--md-outline)' : inTune ? 'var(--pitch-hit)' : 'var(--pitch-close)',
                  boxShadow: inTune ? '0 0 12px var(--pitch-hit)' : 'none',
                  transition: 'left 0.08s ease-out',
                }}
              />
            </div>
            {/* Hold progress */}
            <div style={{ height: 6, marginTop: 10, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
              <div style={{ width: `${Math.min(100, (heldMs / 900) * 100)}%`, height: '100%', background: 'var(--pitch-hit)', transition: 'width 0.06s linear' }} />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button className="btn-primary" onClick={() => audioEngine.playReferenceTone(targetMidi, 850)}>
              <Volume2 size={17} /> Play Tone
            </button>
            <button
              className="btn-glass"
              onClick={() => {
                const next = drillNotes[Math.floor(Math.random() * drillNotes.length)];
                setTargetMidi(next);
                setHeldMs(0);
                audioEngine.playReferenceTone(next, 750);
              }}
            >
              Next Note <ArrowRight size={15} />
            </button>
          </div>
        </div>

        {/* Vocal Range Finder */}
        <div className="expressive-card warmup-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <strong style={{ fontSize: 16 }}>Quick Vocal Range Finder</strong>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
              Sing your lowest and highest comfortable notes. Cadence will gently highlight notes outside your comfort zone on the pitch ribbon!
            </p>
          </div>

          <div className="grid-2">
            <div style={{ padding: 16, borderRadius: 22, background: rangeMode === 'low' ? 'var(--md-primary-soft)' : 'rgba(255,255,255,0.04)', border: rangeMode === 'low' ? '1px solid var(--md-primary)' : '1px solid var(--md-glass-border)' }}>
              <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', fontWeight: 700 }}>LOWEST NOTE</div>
              <div className="tabular" style={{ fontSize: 32, fontWeight: 900, margin: '6px 0' }}>
                {capLow ? midiToNoteName(capLow) : '—'}
              </div>
              <button
                className={rangeMode === 'low' ? 'btn-primary' : 'btn-glass'}
                style={{ width: '100%', padding: '8px 12px', fontSize: 12 }}
                onClick={async () => {
                  if (!micActive) {
                    await safeToggleMic();
                  }
                  if (rangeMode === 'low') {
                    setRangeMode('idle');
                  } else {
                    setCapLow(null);
                    setRangeMode('low');
                  }
                }}
              >
                {rangeMode === 'low' ? 'Stop' : 'Sing Low Note'}
              </button>
            </div>

            <div style={{ padding: 16, borderRadius: 22, background: rangeMode === 'high' ? 'var(--md-tertiary-soft)' : 'rgba(255,255,255,0.04)', border: rangeMode === 'high' ? '1px solid var(--md-tertiary)' : '1px solid var(--md-glass-border)' }}>
              <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', fontWeight: 700 }}>HIGHEST NOTE</div>
              <div className="tabular" style={{ fontSize: 32, fontWeight: 900, margin: '6px 0' }}>
                {capHigh ? midiToNoteName(capHigh) : '—'}
              </div>
              <button
                className={rangeMode === 'high' ? 'btn-primary' : 'btn-glass'}
                style={{ width: '100%', padding: '8px 12px', fontSize: 12 }}
                onClick={async () => {
                  if (!micActive) {
                    await safeToggleMic();
                  }
                  if (rangeMode === 'high') {
                    setRangeMode('idle');
                  } else {
                    setCapHigh(null);
                    setRangeMode('high');
                  }
                }}
              >
                {rangeMode === 'high' ? 'Stop' : 'Sing High Note'}
              </button>
            </div>
          </div>

          <button
            className="btn-primary"
            disabled={!capLow || !capHigh || capHigh <= capLow}
            onClick={() => {
              if (capLow && capHigh && capHigh > capLow) {
                setRangeMode('idle');
                onSaveRange(capLow, capHigh);
              }
            }}
          >
            <CheckCircle2 size={17} /> Save Range to Pitch Ribbon
          </button>

          {vocalRangeLow && vocalRangeHigh && (
            <span className="chip hit" style={{ alignSelf: 'flex-start' }}>
              Saved range: {midiToNoteName(vocalRangeLow)} – {midiToNoteName(vocalRangeHigh)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
