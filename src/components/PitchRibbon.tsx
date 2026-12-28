import React, { useEffect, useRef } from 'react';
import { LyricLine, NoteBlock, PitchPoint } from '../types';
import { midiToNoteName, signedCentError } from '../utils/music';

export interface LiveTrailPoint {
  timeMs: number;
  midi: number;
  centError: number | null; // null if no target note at that moment
}

interface PitchRibbonProps {
  currentTimeMs: number;
  noteBlocks?: NoteBlock[];
  referencePitch?: PitchPoint[];
  liveTrail: LiveTrailPoint[];
  transposeSemitones: number;
  octaveFold: boolean;
  centsTolerance: number;
  vocalRangeLowMidi?: number;
  vocalRangeHighMidi?: number;
  height?: number;
}

/**
 * 60fps Canvas real-time Pitch Ribbon & Piano-Roll Visualizer.
 * Draws target melody note bars (pill shapes + golden glow), syllable lyrics underneath,
 * horizontal playhead, optional comfortable vocal range band, and the singer's live pitch trail
 * color-coded dynamically by cent accuracy!
 */
export const PitchRibbon: React.FC<PitchRibbonProps> = ({
  currentTimeMs,
  noteBlocks = [],
  referencePitch = [],
  liveTrail,
  transposeSemitones,
  octaveFold,
  centsTolerance,
  vocalRangeLowMidi,
  vocalRangeHighMidi,
  height = 186,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef({
    currentTimeMs,
    noteBlocks,
    referencePitch,
    liveTrail,
    transposeSemitones,
    octaveFold,
    centsTolerance,
    vocalRangeLowMidi,
    vocalRangeHighMidi,
  });

  propsRef.current = {
    currentTimeMs,
    noteBlocks,
    referencePitch,
    liveTrail,
    transposeSemitones,
    octaveFold,
    centsTolerance,
    vocalRangeLowMidi,
    vocalRangeHighMidi,
  };

  useEffect(() => {
    let raf = 0;

    const drawRoundedRect = (
      ctx: CanvasRenderingContext2D,
      x: number,
      y: number,
      w: number,
      h: number,
      r: number
    ) => {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      ctx.lineTo(x + rr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
      ctx.lineTo(x, y + rr);
      ctx.quadraticCurveTo(x, y, x + rr, y);
      ctx.closePath();
    };

    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const width = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx && width > 0 && h > 0) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, width, h);

          const p = propsRef.current;
          const style = getComputedStyle(document.documentElement);
          const colPrimary = style.getPropertyValue('--md-primary').trim() || '#cfc0ff';
          const colTertiary = style.getPropertyValue('--md-tertiary').trim() || '#f1b4d0';
          const colHit = style.getPropertyValue('--pitch-hit').trim() || '#6ef2b4';
          const colClose = style.getPropertyValue('--pitch-close').trim() || '#ffd166';
          const colMiss = style.getPropertyValue('--pitch-miss').trim() || '#ff7b94';
          const colText = style.getPropertyValue('--md-on-surface').trim() || '#ece7f2';
          const colMuted = style.getPropertyValue('--md-on-surface-variant').trim() || '#a8a0b8';

          // Time window: 2.2s past, 4.0s upcoming
          const pastMs = 2200;
          const futureMs = 4000;
          const totalWindowMs = pastMs + futureMs;
          const playheadX = width * (pastMs / totalWindowMs);
          const msToX = (ms: number) => playheadX + ((ms - p.currentTimeMs) / totalWindowMs) * width;

          // Outlier-resistant dynamic MIDI range (5th..95th percentile so stray leaks never crush the melody!)
          const visibleNotes = p.noteBlocks.filter(
            (n) => n.endMs >= p.currentTimeMs - pastMs - 2000 && n.startMs <= p.currentTimeMs + futureMs + 2000
          );
          let minMidi = 54;
          let maxMidi = 74;
          if (visibleNotes.length > 0) {
            const vals = visibleNotes.map((n) => n.midi + p.transposeSemitones).sort((a, b) => a - b);
            const lo = vals[Math.floor(vals.length * 0.05)] ?? vals[0];
            const hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))] ?? vals[vals.length - 1];
            const center = (lo + hi) / 2;
            const span = Math.max(16, Math.min(26, hi - lo + 7));
            minMidi = Math.floor(center - span / 2);
            maxMidi = Math.ceil(center + span / 2);
          } else if (p.referencePitch.length > 0) {
            const visPts = p.referencePitch.filter(
              (pt) => pt.timeMs >= p.currentTimeMs - pastMs && pt.timeMs <= p.currentTimeMs + futureMs
            );
            if (visPts.length > 0) {
              const vals = visPts.map((pt) => pt.midi + p.transposeSemitones).sort((a, b) => a - b);
              const lo = vals[Math.floor(vals.length * 0.08)] ?? vals[0];
              const hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.92))] ?? vals[vals.length - 1];
              const center = (lo + hi) / 2;
              const span = Math.max(16, Math.min(24, hi - lo + 6));
              minMidi = Math.floor(center - span / 2);
              maxMidi = Math.ceil(center + span / 2);
            }
          }

          const padTop = 16;
          const padBottom = 16;
          const innerH = Math.max(60, h - padTop - padBottom);
          const midiToY = (midi: number) => {
            const t = (midi - minMidi) / Math.max(1, maxMidi - minMidi);
            return padTop + (1 - t) * innerH;
          };

          // Subtle background vocal range comfort zone
          if (p.vocalRangeLowMidi && p.vocalRangeHighMidi) {
            const yTop = Math.max(padTop, midiToY(p.vocalRangeHighMidi));
            const yBot = Math.min(h - padBottom, midiToY(p.vocalRangeLowMidi));
            if (yBot > yTop) {
              ctx.fillStyle = 'rgba(110, 242, 180, 0.045)';
              ctx.fillRect(0, yTop, width, yBot - yTop);
            }
          }

          // Pitch grid lines (cleanly spaced labels so C and G never collide!)
          ctx.lineWidth = 1;
          ctx.font = '600 10px "Space Grotesk", system-ui, sans-serif';
          ctx.textBaseline = 'middle';
          let lastLabelY = -999;
          for (let m = Math.ceil(minMidi); m <= Math.floor(maxMidi); m++) {
            const y = midiToY(m);
            const pc = ((m % 12) + 12) % 12;
            const isC = pc === 0;
            const isG = pc === 7;
            const isNatural = [0, 2, 4, 5, 7, 9, 11].includes(pc);
            if (!isNatural) continue;
            ctx.strokeStyle = isC ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.045)';
            ctx.beginPath();
            ctx.moveTo(38, y);
            ctx.lineTo(width, y);
            ctx.stroke();

            if ((isC || isG) && Math.abs(y - lastLabelY) >= 18) {
              ctx.fillStyle = isC ? colText : 'rgba(200,195,215,0.48)';
              ctx.fillText(midiToNoteName(m), 8, y);
              lastLabelY = y;
            }
          }

          // Target melody reference curve (smooth quadratic segments, skipping tiny orphan fragments < 4 pts!)
          if (p.referencePitch.length > 3) {
            const visRef = p.referencePitch.filter(
              (pt) => pt.timeMs >= p.currentTimeMs - pastMs - 200 && pt.timeMs <= p.currentTimeMs + futureMs + 200
            );
            ctx.strokeStyle = 'rgba(207, 192, 255, 0.28)';
            ctx.lineWidth = 2.6;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';

            let s = 0;
            for (let i = 1; i <= visRef.length; i++) {
              const broken =
                i === visRef.length ||
                visRef[i].timeMs - visRef[i - 1].timeMs > 42 ||
                Math.abs(visRef[i].midi - visRef[i - 1].midi) > 5.0;
              if (!broken) continue;
              const segLen = i - s;
              if (segLen >= 4) {
                ctx.beginPath();
                let prevX = msToX(visRef[s].timeMs);
                let prevY = midiToY(visRef[s].midi + p.transposeSemitones);
                ctx.moveTo(prevX, prevY);
                for (let k = s + 1; k < i; k++) {
                  const x = msToX(visRef[k].timeMs);
                  const y = midiToY(visRef[k].midi + p.transposeSemitones);
                  ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
                  prevX = x;
                  prevY = y;
                }
                ctx.lineTo(prevX, prevY);
                ctx.stroke();
              }
              s = i;
            }
          }

          // Target Note Blocks (pill-rounded Expressive ribbons)
          const barH = Math.max(11, Math.min(20, (innerH / Math.max(1, maxMidi - minMidi)) * 0.92));
          for (const n of visibleNotes) {
            const x1 = msToX(n.startMs);
            const x2 = msToX(n.endMs);
            const bw = Math.max(6, x2 - x1);
            if (x2 < 36 || x1 > width) continue;
            const y = midiToY(n.midi + p.transposeSemitones) - barH / 2;

            const isActive = p.currentTimeMs >= n.startMs && p.currentTimeMs <= n.endMs;
            const isPast = n.endMs < p.currentTimeMs;
            const outOfRange =
              p.vocalRangeLowMidi && p.vocalRangeHighMidi
                ? n.midi + p.transposeSemitones < p.vocalRangeLowMidi || n.midi + p.transposeSemitones > p.vocalRangeHighMidi
                : false;

            ctx.save();
            drawRoundedRect(ctx, x1, y, bw, barH, barH / 2);
            if (n.type === 'golden') {
              ctx.fillStyle = isActive ? '#ffe082' : isPast ? 'rgba(255, 214, 102, 0.35)' : 'rgba(255, 214, 102, 0.62)';
            } else if (n.type === 'freestyle') {
              ctx.fillStyle = 'rgba(200, 195, 215, 0.22)';
            } else if (outOfRange && !isPast) {
              ctx.fillStyle = 'rgba(255, 123, 148, 0.42)';
            } else {
              ctx.fillStyle = isActive ? colPrimary : isPast ? 'rgba(207, 192, 255, 0.26)' : 'rgba(207, 192, 255, 0.56)';
            }
            if (isActive) {
              ctx.shadowColor = n.type === 'golden' ? '#ffd166' : colPrimary;
              ctx.shadowBlur = 16;
            }
            ctx.fill();
            ctx.strokeStyle = isActive ? '#ffffff' : 'rgba(255,255,255,0.22)';
            ctx.lineWidth = isActive ? 1.5 : 1;
            ctx.stroke();
            ctx.restore();
          }

          // Vertical translucent playhead
          const phGrad = ctx.createLinearGradient(playheadX, 0, playheadX, h);
          phGrad.addColorStop(0, 'rgba(255,255,255,0.05)');
          phGrad.addColorStop(0.5, colTertiary);
          phGrad.addColorStop(1, 'rgba(255,255,255,0.05)');
          ctx.strokeStyle = phGrad;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(playheadX, 6);
          ctx.lineTo(playheadX, h - padBottom + 4);
          ctx.stroke();

          // Live Singer Pitch Trail (octave-folded smoothly onto nearest visible range if enabled!)
          const trail = p.liveTrail;
          if (trail.length > 0) {
            let lastPt: LiveTrailPoint | null = null;
            let lastY = 0;

            const alignDisplayMidi = (sungMidi: number, refTimeMs: number) => {
              if (!p.octaveFold) return sungMidi;
              // Fold onto nearest octave near visible notes center
              const center = (minMidi + maxMidi) / 2;
              let m = sungMidi;
              while (m - center > 6) m -= 12;
              while (center - m > 6) m += 12;
              // If there is an active note right there, snap display octave to that note
              const near = visibleNotes.find((n) => refTimeMs >= n.startMs && refTimeMs <= n.endMs);
              if (near) {
                const target = near.midi + p.transposeSemitones;
                while (m - target > 6) m -= 12;
                while (target - m > 6) m += 12;
              }
              return m;
            };

            for (let i = 0; i < trail.length; i++) {
              const pt = trail[i];
              if (pt.timeMs < p.currentTimeMs - pastMs - 100) continue;
              if (pt.timeMs > p.currentTimeMs + 150) continue;
              const x = msToX(pt.timeMs);
              const dispMidi = alignDisplayMidi(pt.midi, pt.timeMs);
              const y = Math.max(padTop, Math.min(h - padBottom, midiToY(dispMidi)));

              const err = pt.centError === null ? null : Math.abs(pt.centError);
              const color =
                err === null
                  ? colText
                  : err <= p.centsTolerance
                    ? colHit
                    : err <= p.centsTolerance * 1.9
                      ? colClose
                      : colMiss;

              if (lastPt && pt.timeMs - lastPt.timeMs < 130 && Math.abs(y - lastY) < 70) {
                ctx.strokeStyle = color;
                ctx.lineWidth = 4.5;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(msToX(lastPt.timeMs), lastY);
                ctx.lineTo(x, y);
                ctx.stroke();
              } else {
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(x, y, 2.8, 0, Math.PI * 2);
                ctx.fill();
              }
              lastPt = pt;
              lastY = y;
            }

            // Glowing live singer head dot at playhead
            const newest = trail[trail.length - 1];
            if (newest && Math.abs(p.currentTimeMs - newest.timeMs) < 160) {
              const disp = alignDisplayMidi(newest.midi, newest.timeMs);
              const hy = Math.max(padTop, Math.min(h - padBottom, midiToY(disp)));
              const err = newest.centError === null ? null : Math.abs(newest.centError);
              const headCol =
                err === null ? colPrimary : err <= p.centsTolerance ? colHit : err <= p.centsTolerance * 1.9 ? colClose : colMiss;

              ctx.save();
              ctx.shadowColor = headCol;
              ctx.shadowBlur = 18;
              ctx.fillStyle = headCol;
              ctx.beginPath();
              ctx.arc(playheadX, hy, 7.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.lineWidth = 2.5;
              ctx.strokeStyle = '#ffffff';
              ctx.stroke();
              ctx.restore();
            }
          }

          // Empty state message if no melody notes extracted yet
          if (p.noteBlocks.length === 0 && p.referencePitch.length === 0) {
            ctx.fillStyle = colMuted;
            ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(
              'No melody guide yet — run Phase Inversion or import an UltraStar .txt / MIDI .kar file in Library!',
              width / 2,
              h / 2 - 4
            );
            ctx.textAlign = 'left';
          }
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height,
        display: 'block',
        borderRadius: 24,
      }}
    />
  );
};
