import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { M3E_SHAPES, M3EShapeKey } from '../theme/shapes';

interface ShapeBadgeProps {
  shape: M3EShapeKey;
  size?: number;
  fill?: string;
  children?: React.ReactNode;
  className?: string;
  spin?: boolean;
}

export const ShapeBadge: React.FC<ShapeBadgeProps> = ({
  shape,
  size = 56,
  fill = 'var(--md-primary-container)',
  children,
  className = '',
  spin = false,
}) => (
  <div
    className={className}
    style={{
      position: 'relative',
      width: size,
      height: size,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    }}
  >
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={spin ? 'spin-slow' : ''}
      style={{ position: 'absolute', inset: 0 }}
    >
      <path d={M3E_SHAPES[shape]} fill={fill} style={{ transition: 'fill 0.3s ease' }} />
    </svg>
    <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {children}
    </div>
  </div>
);

interface MorphPlayButtonProps {
  isPlaying: boolean;
  onClick: () => void;
  size?: number;
  disabled?: boolean;
}

export const MorphPlayButton: React.FC<MorphPlayButtonProps> = ({
  isPlaying,
  onClick,
  size = 64,
  disabled,
}) => (
  <motion.button
    whileHover={{ scale: disabled ? 1 : 1.07 }}
    whileTap={{ scale: disabled ? 1 : 0.91 }}
    transition={{ type: 'spring', stiffness: 420, damping: 20 }}
    onClick={onClick}
    disabled={disabled}
    aria-label={isPlaying ? 'Pause' : 'Play'}
    style={{
      width: size,
      height: size,
      border: 'none',
      padding: 0,
      background: 'transparent',
      cursor: disabled ? 'not-allowed' : 'pointer',
      position: 'relative',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      opacity: disabled ? 0.5 : 1,
      flexShrink: 0,
      filter: 'drop-shadow(0 8px 20px var(--md-primary-glow))',
    }}
  >
    <motion.svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      animate={{ rotate: isPlaying ? 90 : 0 }}
      transition={{ type: 'spring', stiffness: 260, damping: 18 }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <path
        d={isPlaying ? M3E_SHAPES.softSquare : M3E_SHAPES.cookie9}
        fill="var(--md-primary)"
        style={{ transition: 'd 0.35s ease' }}
      />
    </motion.svg>
    <span style={{ position: 'relative', zIndex: 1, color: 'var(--md-on-primary)', display: 'flex' }}>
      {isPlaying ? (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
          <rect x="6" y="5" width="4.5" height="14" rx="2" />
          <rect x="13.5" y="5" width="4.5" height="14" rx="2" />
        </svg>
      ) : (
        <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 2 }}>
          <path d="M7.5 4.8a1.6 1.6 0 0 1 2.4-1.38l10.2 6.2a1.6 1.6 0 0 1 0 2.76l-10.2 6.2A1.6 1.6 0 0 1 7.5 17.2V4.8Z" />
        </svg>
      )}
    </span>
  </motion.button>
);

export const M3ELoadingIndicator: React.FC<{ size?: number }> = ({ size = 40 }) => {
  const shapes: M3EShapeKey[] = ['cookie6', 'softSquare', 'clover4', 'cookie9'];
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setIdx((p) => (p + 1) % shapes.length), 620);
    return () => window.clearInterval(id);
  }, []);
  return (
    <motion.div
      animate={{ rotate: 360 }}
      transition={{ duration: 4.2, repeat: Infinity, ease: 'linear' }}
      style={{ width: size, height: size, display: 'inline-flex' }}
    >
      <ShapeBadge shape={shapes[idx]} size={size} fill="var(--md-primary)" />
    </motion.div>
  );
};

interface WavyProgressBarProps {
  currentSec: number;
  durationSec: number;
  isPlaying: boolean;
  onSeek: (sec: number) => void;
  loopStartSec?: number | null;
  loopEndSec?: number | null;
}

/**
 * Signature Material 3 Expressive animated wavy progress & scrubbing bar.
 */
export const WavyProgressBar: React.FC<WavyProgressBarProps> = ({
  currentSec,
  durationSec,
  isPlaying,
  onSeek,
  loopStartSec,
  loopEndSec,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setPhase((p) => p + dt * 5.2);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);

  const ratio = durationSec > 0 ? Math.max(0, Math.min(1, currentSec / durationSec)) : 0;
  const pct = ratio * 100;

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || durationSec <= 0) return;
    const rect = el.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(r * durationSec);
  };

  // Build SVG sine wave path from 0 to pct in a 0..1000 viewBox
  const waveWidth = Math.max(0, ratio * 1000);
  const amp = isPlaying ? 5.2 : 0;
  const segs = Math.max(2, Math.floor(waveWidth / 8));
  let wavePath = `M 0 12`;
  if (waveWidth > 4) {
    for (let i = 1; i <= segs; i++) {
      const x = (i / segs) * waveWidth;
      const y = 12 + Math.sin(x * 0.095 - phase) * amp;
      wavePath += ` L ${x.toFixed(1)} ${y.toFixed(2)}`;
    }
  }

  const loopL = loopStartSec != null && durationSec > 0 ? (loopStartSec / durationSec) * 100 : null;
  const loopR = loopEndSec != null && durationSec > 0 ? (loopEndSec / durationSec) * 100 : null;

  return (
    <div
      ref={trackRef}
      role="slider"
      aria-label="Song progress"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationSec)}
      aria-valuenow={Math.round(currentSec)}
      onPointerDown={(e) => {
        setDragging(true);
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        seekFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging) seekFromClientX(e.clientX);
      }}
      onPointerUp={() => setDragging(false)}
      style={{
        position: 'relative',
        height: 28,
        display: 'flex',
        alignItems: 'center',
        cursor: 'pointer',
        touchAction: 'none',
        flex: 1,
      }}
    >
      {/* Optional A-B loop highlight region */}
      {loopL != null && loopR != null && loopR > loopL && (
        <div
          style={{
            position: 'absolute',
            left: `${loopL}%`,
            width: `${loopR - loopL}%`,
            height: 16,
            borderRadius: 99,
            background: 'var(--md-tertiary-soft)',
            border: '1px solid var(--md-tertiary)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Inactive straight track */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          height: 5,
          borderRadius: 99,
          background: 'rgba(255,255,255,0.16)',
        }}
      />

      {/* Active wavy SVG track */}
      <svg
        viewBox="0 0 1000 24"
        preserveAspectRatio="none"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: 24,
          overflow: 'visible',
          pointerEvents: 'none',
        }}
      >
        <path
          d={wavePath}
          fill="none"
          stroke="var(--md-primary)"
          strokeWidth="5"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* Expressive vertical bar handle (Android 16/17 M3E thumb!) */}
      <motion.div
        animate={{ scaleY: dragging ? 1.25 : 1 }}
        transition={{ type: 'spring', stiffness: 450, damping: 24 }}
        style={{
          position: 'absolute',
          left: `${pct}%`,
          transform: 'translateX(-50%)',
          width: 6,
          height: 20,
          borderRadius: 99,
          background: 'var(--md-primary)',
          boxShadow: '0 0 14px var(--md-primary-glow)',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
};
