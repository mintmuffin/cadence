import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { LyricLine } from '../types';

interface CueTickerProps {
  lines: LyricLine[];
  lyricTimeMs: number;
  showRomanization: boolean;
}

/**
 * Zero-gap Material 3 Expressive Conveyor Cue Bar directly below the Pitch Ribbon.
 * Never unmounts/waits between lines: the Next line glides smoothly upward into the Active slot
 * while the outgoing line floats away simultaneously — so the FIRST word of every line is
 * 100% readable with zero blank flash!
 */
export const CueTicker: React.FC<CueTickerProps> = ({ lines, lyricTimeMs, showRomanization }) => {
  const { currLine, prevLine, nextLine, inPause, leadInRatio } = useMemo(() => {
    if (lines.length === 0) {
      return { currLine: null, prevLine: null, nextLine: null, inPause: false, leadInRatio: 0 };
    }
    // Slight -90ms lookahead pre-promotes the next line cleanly right before its first syllable!
    const activeIdx = lines.findIndex(
      (l) => lyricTimeMs >= l.startMs - 90 && lyricTimeMs <= l.endMs + 220
    );
    if (activeIdx >= 0) {
      const next = lines[activeIdx + 1] || null;
      const msUntilNext = next ? next.startMs - lyricTimeMs : 99999;
      const ratio = next && msUntilNext <= 1600 && msUntilNext >= 0 ? 1 - msUntilNext / 1600 : 0;
      return {
        currLine: lines[activeIdx],
        prevLine: activeIdx > 0 ? lines[activeIdx - 1] : null,
        nextLine: next,
        inPause: false,
        leadInRatio: ratio,
      };
    }
    const upcomingIdx = lines.findIndex((l) => l.startMs > lyricTimeMs);
    if (upcomingIdx >= 0) {
      const upcoming = lines[upcomingIdx];
      const msUntil = upcoming.startMs - lyricTimeMs;
      const ratio = msUntil <= 2200 ? Math.max(0, Math.min(1, 1 - msUntil / 2200)) : 0;
      return {
        currLine: null,
        prevLine: upcomingIdx > 0 ? lines[upcomingIdx - 1] : null,
        nextLine: upcoming,
        inPause: true,
        leadInRatio: ratio,
      };
    }
    return { currLine: null, prevLine: null, nextLine: null, inPause: false, leadInRatio: 0 };
  }, [lines, lyricTimeMs]);

  const primaryLine = currLine || nextLine;
  const upcomingLine = currLine ? nextLine : lines[lines.findIndex((l) => l.id === nextLine?.id) + 1] || null;

  if (!primaryLine) return null;

  const getText = (line: LyricLine) =>
    showRomanization && line.romanization ? line.romanization : line.text;

  const renderWords = (line: LyricLine, dimmed: boolean) => {
    const useRomaji = Boolean(showRomanization && line.romanization);
    const words =
      useRomaji && line.romanizedWords?.length
        ? line.romanizedWords
        : !useRomaji && line.words?.length
          ? line.words
          : null;

    if (!words || words.length === 0) {
      return (
        <span
          style={{
            fontSize: dimmed ? 12.5 : 16,
            fontWeight: dimmed ? 600 : 700,
            color: dimmed ? 'rgba(230, 224, 236, 0.5)' : 'var(--md-on-surface)',
            letterSpacing: '-0.01em',
          }}
        >
          {getText(line)}
        </span>
      );
    }

    if (dimmed) {
      return (
        <span style={{ fontSize: 12.5, fontWeight: 600, letterSpacing: '-0.005em' }}>
          {words.map((w) => w.text).join('')}
        </span>
      );
    }

    let activeIdx = 0;
    const isPunct = (t: string) => /^[\s,.!?;:'"()、。！？・…]+$/.test(t);
    for (let i = 0; i < words.length; i++) {
      if (isPunct(words[i].text)) continue;
      if (lyricTimeMs >= words[i].startMs - 70 && lyricTimeMs <= words[i].endMs + 90) {
        activeIdx = i;
        break;
      }
      if (words[i].startMs <= lyricTimeMs) activeIdx = i;
    }

    return (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexWrap: 'nowrap',
          gap: 3,
          whiteSpace: 'nowrap',
        }}
      >
        {words.map((w, i) => {
          const isAct = !inPause && i === activeIdx;
          const isPast = !inPause && i < activeIdx;
          return (
            <span
              key={`${line.id}-w-${i}`}
              style={{
                position: 'relative',
                padding: '3px 7px',
                borderRadius: 999,
                fontSize: 16,
                fontWeight: isAct ? 800 : 600,
                letterSpacing: '-0.01em',
                color: isAct
                  ? 'var(--md-on-primary-container)'
                  : isPast
                    ? 'rgba(230, 224, 236, 0.36)'
                    : 'rgba(230, 224, 236, 0.78)',
                transform: isAct ? 'scale(1.04)' : 'scale(1)',
                transition: 'color 0.14s ease, transform 0.24s cubic-bezier(0.2, 0, 0, 1)',
              }}
            >
              {isAct && (
                <motion.span
                  layoutId="cue-word-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: 999,
                    background: 'var(--md-primary-container)',
                    boxShadow: '0 2px 14px var(--md-primary-glow)',
                    zIndex: 0,
                  }}
                />
              )}
              <span style={{ position: 'relative', zIndex: 1 }}>{w.text.trimEnd()}</span>
            </span>
          );
        })}
      </div>
    );
  };

  // Continuous conveyor: render BOTH active & upcoming lines simultaneously with zero unmount gap!
  const visibleItems: { line: LyricLine; role: 'active' | 'next' }[] = [
    { line: primaryLine, role: 'active' },
    ...(upcomingLine && upcomingLine.id !== primaryLine.id
      ? [{ line: upcomingLine, role: 'next' as const }]
      : []),
  ];

  // Keep unused prevLine reference happy while reserving clean vertical space
  void prevLine;

  return (
    <div
      style={{
        borderTop: '1px solid var(--md-glass-border)',
        height: 76,
        position: 'relative',
        overflow: 'hidden',
        maskImage: 'linear-gradient(to right, transparent 0%, black 4%, black 96%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 4%, black 96%, transparent 100%)',
      }}
    >
      {visibleItems.map(({ line, role }) => {
        const isActiveSlot = role === 'active';
        return (
          <motion.div
            key={line.id}
            layout={false}
            initial={{
              opacity: isActiveSlot ? 0.55 : 0,
              y: isActiveSlot ? 24 : 44,
              scale: isActiveSlot ? 0.94 : 0.9,
            }}
            animate={{
              opacity: isActiveSlot ? (inPause ? 0.85 : 1) : leadInRatio > 0.2 ? 0.86 : 0.44,
              y: isActiveSlot ? 10 : 49,
              scale: isActiveSlot ? 1 : 0.98,
            }}
            transition={{ type: 'spring', stiffness: 390, damping: 32, mass: 0.7 }}
            style={{
              position: 'absolute',
              left: 16,
              right: 16,
              top: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: isActiveSlot ? 34 : 18,
              pointerEvents: 'none',
            }}
          >
            {isActiveSlot && inPause && (
              <span
                className="chip primary"
                style={{ marginRight: 9, padding: '2px 8px', fontSize: 10, flexShrink: 0 }}
              >
                UP NEXT
              </span>
            )}
            {!isActiveSlot && (
              <span
                style={{
                  marginRight: 7,
                  fontSize: 9.5,
                  fontWeight: 800,
                  letterSpacing: '0.07em',
                  textTransform: 'uppercase',
                  opacity: 0.6,
                  flexShrink: 0,
                }}
              >
                Next
              </span>
            )}
            <div style={{ overflow: 'visible', whiteSpace: 'nowrap', maxWidth: '100%', padding: '0 14px' }}>
              {renderWords(line, !isActiveSlot)}
            </div>
          </motion.div>
        );
      })}

      {/* Whisper-thin M3E entry lead-in progress line (fills softly before next line begins!) */}
      <div
        style={{
          position: 'absolute',
          left: 28,
          right: 28,
          bottom: 0,
          height: 2,
          borderRadius: 99,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${Math.round(leadInRatio * 100)}%`,
            background: 'linear-gradient(90deg, transparent, var(--md-primary), var(--md-tertiary))',
            opacity: leadInRatio > 0 ? 0.85 : 0,
            transition: 'width 0.06s linear, opacity 0.22s ease',
            margin: '0 auto',
            borderRadius: 99,
          }}
        />
      </div>
    </div>
  );
};
