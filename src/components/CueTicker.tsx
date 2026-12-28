import React, { useMemo } from 'react';
import { LyricLine } from '../types';

interface CueTickerProps {
  lines: LyricLine[];
  lyricTimeMs: number;
  showRomanization: boolean;
}

function findLineIdx(lines: LyricLine[], tMs: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const l = lines[mid];
    if (tMs >= l.startMs - 90 && tMs <= l.endMs + 220) return mid;
    if (tMs < l.startMs - 90) hi = mid - 1;
    else {
      best = mid;
      lo = mid + 1;
    }
  }
  return best >= 0 && tMs <= lines[best].endMs + 220 ? best : -1;
}

/**
 * Zero-gap Material 3 Expressive Conveyor Cue Bar directly below the Pitch Ribbon.
 * Optimized: no Framer Motion layoutId FLIP thrashing, compositor-only scaleX lead-in,
 * and responsive mobile wrapping so long lines never clip on portrait phones.
 */
export const CueTicker: React.FC<CueTickerProps> = ({ lines, lyricTimeMs, showRomanization }) => {
  const { currLine, nextLine, upcomingAfterNext, inPause, leadInRatio } = useMemo(() => {
    if (lines.length === 0) {
      return { currLine: null, nextLine: null, upcomingAfterNext: null, inPause: false, leadInRatio: 0 };
    }
    const activeIdx = findLineIdx(lines, lyricTimeMs);
    if (activeIdx >= 0) {
      const next = lines[activeIdx + 1] || null;
      const msUntilNext = next ? next.startMs - lyricTimeMs : 99999;
      const ratio = next && msUntilNext <= 1600 && msUntilNext >= 0 ? 1 - msUntilNext / 1600 : 0;
      return {
        currLine: lines[activeIdx],
        nextLine: next,
        upcomingAfterNext: lines[activeIdx + 2] || null,
        inPause: false,
        leadInRatio: ratio,
      };
    }
    // Binary search first line starting after lyricTimeMs
    let lo = 0;
    let hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].startMs <= lyricTimeMs) lo = mid + 1;
      else hi = mid;
    }
    if (lo < lines.length) {
      const upcoming = lines[lo];
      const msUntil = upcoming.startMs - lyricTimeMs;
      const ratio = msUntil <= 2200 ? Math.max(0, Math.min(1, 1 - msUntil / 2200)) : 0;
      return {
        currLine: null,
        nextLine: upcoming,
        upcomingAfterNext: lines[lo + 1] || null,
        inPause: true,
        leadInRatio: ratio,
      };
    }
    return { currLine: null, nextLine: null, upcomingAfterNext: null, inPause: false, leadInRatio: 0 };
  }, [lines, lyricTimeMs]);

  const primaryLine = currLine || nextLine;
  const upcomingLine = currLine ? nextLine : upcomingAfterNext;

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
            fontSize: dimmed ? 12.5 : 15.5,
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
        <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: '-0.005em' }}>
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
          flexWrap: 'wrap',
          gap: '2px 3px',
          maxWidth: '100%',
        }}
      >
        {words.map((w, i) => {
          const isAct = !inPause && i === activeIdx;
          const isPast = !inPause && i < activeIdx;
          return (
            <span
              key={`${line.id}-w-${i}`}
              style={{
                padding: '2px 7px',
                borderRadius: 999,
                fontSize: 15.5,
                fontWeight: isAct ? 800 : 600,
                letterSpacing: '-0.01em',
                background: isAct ? 'var(--md-primary-container)' : 'transparent',
                color: isAct
                  ? 'var(--md-on-primary-container)'
                  : isPast
                    ? 'rgba(230, 224, 236, 0.36)'
                    : 'rgba(230, 224, 236, 0.78)',
                transform: isAct ? 'scale(1.04)' : 'scale(1)',
                transition: 'background 0.14s ease, color 0.14s ease, transform 0.16s ease',
              }}
            >
              {w.text.trimEnd()}
            </span>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="cue-ticker-box"
      style={{
        borderTop: '1px solid var(--md-glass-border)',
        height: 76,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <div
        className="cue-ticker-row"
        style={{
          position: 'absolute',
          left: 14,
          right: 14,
          top: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 32,
          opacity: inPause ? 0.88 : 1,
          transition: 'opacity 0.18s ease',
          pointerEvents: 'none',
        }}
      >
        {inPause && (
          <span
            className="chip primary"
            style={{ marginRight: 8, padding: '2px 8px', fontSize: 10, flexShrink: 0 }}
          >
            UP NEXT
          </span>
        )}
        <div style={{ maxWidth: '100%', textAlign: 'center', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {renderWords(primaryLine, false)}
        </div>
      </div>

      {upcomingLine && upcomingLine.id !== primaryLine.id && (
        <div
          className="cue-ticker-row"
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            top: 48,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 18,
            opacity: leadInRatio > 0.2 ? 0.86 : 0.44,
            transition: 'opacity 0.18s ease',
            pointerEvents: 'none',
          }}
        >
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
          <div className="cue-ticker-upcoming" style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'center' }}>
            {renderWords(upcomingLine, true)}
          </div>
        </div>
      )}

      {/* GPU compositor-only scaleX lead-in progress line */}
      <div
        style={{
          position: 'absolute',
          left: 24,
          right: 24,
          bottom: 0,
          height: 2,
          borderRadius: 99,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: '100%',
            width: '100%',
            background: 'linear-gradient(90deg, transparent, var(--md-primary), var(--md-tertiary))',
            opacity: leadInRatio > 0 ? 0.85 : 0,
            transform: `scaleX(${Math.max(0, Math.min(1, leadInRatio)).toFixed(3)})`,
            transformOrigin: 'center',
            transition: 'transform 0.08s linear, opacity 0.2s ease',
          }}
        />
      </div>
    </div>
  );
};
