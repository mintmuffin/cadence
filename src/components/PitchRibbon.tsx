import React, { useEffect, useRef } from 'react';
import { NoteBlock, PitchPoint } from '../types';
import { midiToNoteName } from '../utils/music';
import { audioEngine } from '../audio/audioEngine';

export interface LiveTrailPoint {
  timeMs: number;
  midi: number;
  centError: number | null;
}

interface PitchRibbonProps {
  currentTimeMs: number;
  isPlaying?: boolean;
  micActive?: boolean;
  visible?: boolean;
  themeKey?: string;
  noteBlocks?: NoteBlock[];
  referencePitch?: PitchPoint[];
  liveTrail: LiveTrailPoint[];
  liveTrailRef?: React.MutableRefObject<LiveTrailPoint[]>;
  transposeSemitones: number;
  octaveFold: boolean;
  centsTolerance: number;
  vocalRangeLowMidi?: number;
  vocalRangeHighMidi?: number;
  showComboEffects?: boolean;
  height?: number;
}

function lowerBoundTime<T extends { startMs?: number; endMs?: number; timeMs?: number }>(
  arr: T[],
  targetMs: number,
  useEnd: boolean
): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const item = arr[mid];
    const v = useEnd ? (item.endMs ?? item.startMs ?? 0) : (item.timeMs ?? item.startMs ?? 0);
    if (v < targetMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * High-performance Canvas real-time Pitch Ribbon & Piano-Roll Visualizer.
 * - Reads live playback clock & mutable pitch trail ref directly (zero React re-renders needed!)
 * - Idle-gates its rAF loop when paused & mic off (zero background GPU drain!)
 * - Caches CSS theme colors & skips costly shadowBlur in Lite/performance graphics mode
 * - Binary-searches visible window bounds instead of filtering whole song arrays every frame
 */
export const PitchRibbon: React.FC<PitchRibbonProps> = ({
  currentTimeMs,
  isPlaying = false,
  micActive = false,
  visible = true,
  themeKey = '',
  noteBlocks = [],
  referencePitch = [],
  liveTrail,
  liveTrailRef,
  transposeSemitones,
  octaveFold,
  centsTolerance,
  vocalRangeLowMidi,
  vocalRangeHighMidi,
  showComboEffects = true,
  height = 186,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef<() => void>(() => {});
  const colorsRef = useRef({
    primary: '#cfc0ff',
    tertiary: '#f1b4d0',
    hit: '#6ef2b4',
    close: '#ffd166',
    miss: '#ff7b94',
    text: '#ece7f2',
    muted: '#a8a0b8',
    perfMode: false,
    isMobile: false,
  });

  const propsRef = useRef({
    currentTimeMs,
    isPlaying,
    micActive,
    visible,
    noteBlocks,
    referencePitch,
    liveTrail,
    liveTrailRef,
    transposeSemitones,
    octaveFold,
    centsTolerance,
    vocalRangeLowMidi,
    vocalRangeHighMidi,
    showComboEffects,
  });

  propsRef.current = {
    currentTimeMs,
    isPlaying,
    micActive,
    visible,
    noteBlocks,
    referencePitch,
    liveTrail,
    liveTrailRef,
    transposeSemitones,
    octaveFold,
    centsTolerance,
    vocalRangeLowMidi,
    vocalRangeHighMidi,
    showComboEffects,
  };

  // Refresh cached theme colors only when theme/song seed changes (zero getComputedStyle per frame!)
  useEffect(() => {
    const html = document.documentElement;
    const style = getComputedStyle(html);
    colorsRef.current = {
      primary: style.getPropertyValue('--md-primary').trim() || '#cfc0ff',
      tertiary: style.getPropertyValue('--md-tertiary').trim() || '#f1b4d0',
      hit: style.getPropertyValue('--pitch-hit').trim() || '#6ef2b4',
      close: style.getPropertyValue('--pitch-close').trim() || '#ffd166',
      miss: style.getPropertyValue('--pitch-miss').trim() || '#ff7b94',
      text: style.getPropertyValue('--md-on-surface').trim() || '#ece7f2',
      muted: style.getPropertyValue('--md-on-surface-variant').trim() || '#a8a0b8',
      perfMode: html.getAttribute('data-graphics') === 'performance',
      isMobile: html.classList.contains('is-mobile'),
    };
    drawRef.current();
  }, [themeKey, visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cachedPhGrad: CanvasGradient | null = null;
    let cachedPhX = -1;
    let cachedPhH = -1;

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

    const drawWrappedText = (ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, lh: number) => {
      const words = text.split(' ');
      const lines: string[] = [];
      let line = '';
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxW && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      const startY = cy - ((lines.length - 1) * lh) / 2;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], cx, startY + i * lh);
      }
    };

    const render = () => {
      const p = propsRef.current;
      if (!p.visible) return;
      const c = colorsRef.current;
      const dpr = c.isMobile || c.perfMode ? Math.min(1.25, window.devicePixelRatio || 1) : Math.min(2, window.devicePixelRatio || 1);
      const width = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (width <= 0 || h <= 0) return;
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        cachedPhGrad = null;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, h);

      const nowMs = p.isPlaying ? audioEngine.getCurrentTimeSec() * 1000 : p.currentTimeMs;

      // Narrower time window on portrait phones so syllables remain crisp & readable
      const compact = width < 520;
      const pastMs = compact ? 1400 : 2200;
      const futureMs = compact ? 2600 : 4000;
      const totalWindowMs = pastMs + futureMs;
      const playheadX = width * (pastMs / totalWindowMs);
      const msToX = (ms: number) => playheadX + ((ms - nowMs) / totalWindowMs) * width;

      // Slice visible noteBlocks with binary search
      const winStartN = nowMs - pastMs - 2000;
      const winEndN = nowMs + futureMs + 2000;
      const nFrom = lowerBoundTime(p.noteBlocks, winStartN, true);
      const visibleNotes: NoteBlock[] = [];
      for (let i = nFrom; i < p.noteBlocks.length; i++) {
        const n = p.noteBlocks[i];
        if (n.startMs > winEndN) break;
        visibleNotes.push(n);
      }

      let minMidi = 54;
      let maxMidi = 74;
      if (visibleNotes.length > 0) {
        const vals: number[] = new Array(visibleNotes.length);
        for (let i = 0; i < visibleNotes.length; i++) vals[i] = visibleNotes[i].midi + p.transposeSemitones;
        vals.sort((a, b) => a - b);
        const lo = vals[Math.floor(vals.length * 0.05)] ?? vals[0];
        const hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))] ?? vals[vals.length - 1];
        const center = (lo + hi) / 2;
        const span = Math.max(16, Math.min(26, hi - lo + 7));
        minMidi = Math.floor(center - span / 2);
        maxMidi = Math.ceil(center + span / 2);
      }

      // Slice visible referencePitch with binary search
      const winStartR = nowMs - pastMs - 200;
      const winEndR = nowMs + futureMs + 200;
      const rFrom = lowerBoundTime(p.referencePitch, winStartR, false);
      const visRef: PitchPoint[] = [];
      for (let i = rFrom; i < p.referencePitch.length; i++) {
        const pt = p.referencePitch[i];
        if (pt.timeMs > winEndR) break;
        visRef.push(pt);
      }
      if (visibleNotes.length === 0 && visRef.length > 0) {
        const vals = visRef.map((pt) => pt.midi + p.transposeSemitones).sort((a, b) => a - b);
        const lo = vals[Math.floor(vals.length * 0.08)] ?? vals[0];
        const hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.92))] ?? vals[vals.length - 1];
        const center = (lo + hi) / 2;
        const span = Math.max(16, Math.min(24, hi - lo + 6));
        minMidi = Math.floor(center - span / 2);
        maxMidi = Math.ceil(center + span / 2);
      }

      const padTop = compact ? 12 : 16;
      const padBottom = compact ? 12 : 16;
      const innerH = Math.max(52, h - padTop - padBottom);
      const midiRange = Math.max(1, maxMidi - minMidi);
      const midiToY = (midi: number) => padTop + (1 - (midi - minMidi) / midiRange) * innerH;

      // Subtle background vocal range comfort zone
      if (p.vocalRangeLowMidi && p.vocalRangeHighMidi) {
        const yTop = Math.max(padTop, midiToY(p.vocalRangeHighMidi));
        const yBot = Math.min(h - padBottom, midiToY(p.vocalRangeLowMidi));
        if (yBot > yTop) {
          ctx.fillStyle = 'rgba(110, 242, 180, 0.05)';
          ctx.fillRect(0, yTop, width, yBot - yTop);
        }
      }

      // Pitch grid lines
      ctx.lineWidth = 1;
      ctx.font = '600 10px "Space Grotesk", system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      let lastLabelY = -999;
      for (let m = Math.ceil(minMidi); m <= Math.floor(maxMidi); m++) {
        const y = midiToY(m);
        const pc = ((m % 12) + 12) % 12;
        if (pc !== 0 && pc !== 2 && pc !== 4 && pc !== 5 && pc !== 7 && pc !== 9 && pc !== 11) continue;
        const isC = pc === 0;
        const isG = pc === 7;
        ctx.strokeStyle = isC ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.045)';
        ctx.beginPath();
        ctx.moveTo(34, y);
        ctx.lineTo(width, y);
        ctx.stroke();

        if ((isC || isG) && Math.abs(y - lastLabelY) >= 18) {
          ctx.fillStyle = isC ? c.text : 'rgba(200,195,215,0.48)';
          ctx.fillText(midiToNoteName(m), 6, y);
          lastLabelY = y;
        }
      }

      // Target melody reference curve
      if (visRef.length > 3) {
        ctx.strokeStyle = 'rgba(207, 192, 255, 0.28)';
        ctx.lineWidth = 2.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        let s = 0;
        for (let i = 1; i <= visRef.length; i++) {
          const broken =
            i === visRef.length ||
            visRef[i].timeMs - visRef[i - 1].timeMs > 42 ||
            Math.abs(visRef[i].midi - visRef[i - 1].midi) > 5.0;
          if (!broken) continue;
          if (i - s >= 4) {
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

      // Target Note Blocks
      let activeGoldenNote = false;
      const barH = Math.max(10, Math.min(18, (innerH / midiRange) * 0.92));
      for (let i = 0; i < visibleNotes.length; i++) {
        const n = visibleNotes[i];
        const x1 = msToX(n.startMs);
        const x2 = msToX(n.endMs);
        if (x2 < 34 || x1 > width) continue;
        const bw = Math.max(6, x2 - x1);
        const y = midiToY(n.midi + p.transposeSemitones) - barH / 2;

        const isActive = nowMs >= n.startMs && nowMs <= n.endMs;
        if (isActive && n.type === 'golden') activeGoldenNote = true;
        const isPast = n.endMs < nowMs;
        const outOfRange =
          p.vocalRangeLowMidi && p.vocalRangeHighMidi
            ? n.midi + p.transposeSemitones < p.vocalRangeLowMidi || n.midi + p.transposeSemitones > p.vocalRangeHighMidi
            : false;

        if (isActive && !c.perfMode) {
          ctx.save();
          ctx.shadowColor = n.type === 'golden' ? '#ffd166' : c.primary;
          ctx.shadowBlur = n.type === 'golden' && p.showComboEffects ? 18 : 12;
        }
        drawRoundedRect(ctx, x1, y, bw, barH, barH / 2);
        if (n.type === 'golden') {
          ctx.fillStyle = isActive ? '#ffe082' : isPast ? 'rgba(255, 214, 102, 0.35)' : 'rgba(255, 214, 102, 0.62)';
        } else if (n.type === 'freestyle') {
          ctx.fillStyle = 'rgba(200, 195, 215, 0.22)';
        } else if (outOfRange && !isPast) {
          ctx.fillStyle = 'rgba(255, 123, 148, 0.42)';
        } else {
          ctx.fillStyle = isActive ? c.primary : isPast ? 'rgba(207, 192, 255, 0.26)' : 'rgba(207, 192, 255, 0.56)';
        }
        ctx.fill();
        ctx.strokeStyle =
          isActive && n.type === 'golden'
            ? '#fff4cc'
            : isActive
              ? '#ffffff'
              : 'rgba(255,255,255,0.2)';
        ctx.lineWidth = isActive ? 1.6 : 1;
        ctx.stroke();
        if (isActive && !c.perfMode) {
          ctx.restore();
        }
      }

      // Vertical translucent playhead (cached gradient!)
      if (!cachedPhGrad || cachedPhX !== playheadX || cachedPhH !== h) {
        cachedPhGrad = ctx.createLinearGradient(playheadX, 0, playheadX, h);
        cachedPhGrad.addColorStop(0, 'rgba(255,255,255,0.05)');
        cachedPhGrad.addColorStop(0.5, c.tertiary);
        cachedPhGrad.addColorStop(1, 'rgba(255,255,255,0.05)');
        cachedPhX = playheadX;
        cachedPhH = h;
      }
      ctx.strokeStyle = cachedPhGrad;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(playheadX, 6);
      ctx.lineTo(playheadX, h - padBottom + 4);
      ctx.stroke();

      // Live Singer Pitch Trail (reads mutable ref directly!)
      const trail = p.liveTrailRef ? p.liveTrailRef.current : p.liveTrail;
      if (trail.length > 0) {
        let lastPt: LiveTrailPoint | null = null;
        let lastY = 0;
        let noteCursor = 0;
        const center = (minMidi + maxMidi) / 2;

        const alignDisplayMidi = (sungMidi: number, refTimeMs: number) => {
          if (!p.octaveFold) return sungMidi;
          let m = sungMidi;
          while (m - center > 6) m -= 12;
          while (center - m > 6) m += 12;
          while (noteCursor < visibleNotes.length && visibleNotes[noteCursor].endMs < refTimeMs) {
            noteCursor++;
          }
          const near = visibleNotes[noteCursor];
          if (near && refTimeMs >= near.startMs && refTimeMs <= near.endMs) {
            const target = near.midi + p.transposeSemitones;
            while (m - target > 6) m -= 12;
            while (target - m > 6) m += 12;
          }
          return m;
        };

        for (let i = 0; i < trail.length; i++) {
          const pt = trail[i];
          if (pt.timeMs < nowMs - pastMs - 100) continue;
          if (pt.timeMs > nowMs + 150) continue;
          const x = msToX(pt.timeMs);
          const dispMidi = alignDisplayMidi(pt.midi, pt.timeMs);
          const y = Math.max(padTop, Math.min(h - padBottom, midiToY(dispMidi)));
          const err = pt.centError === null ? null : Math.abs(pt.centError);
          const color =
            err === null ? c.text : err <= p.centsTolerance ? c.hit : err <= p.centsTolerance * 1.9 ? c.close : c.miss;

          if (lastPt && pt.timeMs - lastPt.timeMs < 130 && Math.abs(y - lastY) < 70) {
            ctx.strokeStyle = color;
            ctx.lineWidth = 4;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(msToX(lastPt.timeMs), lastY);
            ctx.lineTo(x, y);
            ctx.stroke();
          } else {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
          lastPt = pt;
          lastY = y;
        }

        // Singer playhead dot (uses cheap translucent halo ring instead of expensive shadowBlur in perf mode!)
        const newest = trail[trail.length - 1];
        if (newest && Math.abs(nowMs - newest.timeMs) < 180) {
          const disp = alignDisplayMidi(newest.midi, newest.timeMs);
          const hy = Math.max(padTop, Math.min(h - padBottom, midiToY(disp)));
          const err = newest.centError === null ? null : Math.abs(newest.centError);
          const isInTune = err !== null && err <= p.centsTolerance;
          const isGoldenHit = isInTune && activeGoldenNote;
          const headCol =
            isGoldenHit
              ? '#ffd166'
              : err === null
                ? c.primary
                : isInTune
                  ? c.hit
                  : err <= p.centsTolerance * 1.9
                    ? c.close
                    : c.miss;

          // Golden-note hit sparkle pulse & in-tune ring ripple (skipped in Lite/performance mode!)
          if (isInTune && p.showComboEffects && !c.perfMode) {
            const tPhase = (performance.now() % 900) / 900;
            const ringR = 11 + tPhase * (isGoldenHit ? 26 : 16);
            ctx.save();
            ctx.strokeStyle = isGoldenHit ? '#ffd166' : c.hit;
            ctx.globalAlpha = (1 - tPhase) * (isGoldenHit ? 0.72 : 0.42);
            ctx.lineWidth = isGoldenHit ? 2.4 : 1.6;
            ctx.beginPath();
            ctx.arc(playheadX, hy, ringR, 0, Math.PI * 2);
            ctx.stroke();

            if (isGoldenHit) {
              // Crisp warm golden radial aura + 4-point star sparkles
              const aura = ctx.createRadialGradient(playheadX, hy, 2, playheadX, hy, 32);
              aura.addColorStop(0, 'rgba(255, 224, 130, 0.58)');
              aura.addColorStop(0.55, 'rgba(255, 209, 102, 0.18)');
              aura.addColorStop(1, 'rgba(255, 209, 102, 0)');
              ctx.globalAlpha = 1;
              ctx.fillStyle = aura;
              ctx.beginPath();
              ctx.arc(playheadX, hy, 32, 0, Math.PI * 2);
              ctx.fill();

              const spin = (performance.now() * 0.0022) % (Math.PI * 2);
              for (let sIdx = 0; sIdx < 4; sIdx++) {
                const ang = spin + sIdx * (Math.PI / 2);
                const dist = 15 + Math.sin(performance.now() * 0.008 + sIdx * 1.4) * 5;
                const sx = playheadX + Math.cos(ang) * dist;
                const sy = hy + Math.sin(ang) * dist;
                const sr = sIdx % 2 === 0 ? 4.4 : 3.2;
                ctx.fillStyle = '#fff5cc';
                ctx.globalAlpha = 0.85;
                ctx.beginPath();
                ctx.moveTo(sx, sy - sr);
                ctx.lineTo(sx + sr * 0.35, sy - sr * 0.35);
                ctx.lineTo(sx + sr, sy);
                ctx.lineTo(sx + sr * 0.35, sy + sr * 0.35);
                ctx.lineTo(sx, sy + sr);
                ctx.lineTo(sx - sr * 0.35, sy + sr * 0.35);
                ctx.lineTo(sx - sr, sy);
                ctx.lineTo(sx - sr * 0.35, sy - sr * 0.35);
                ctx.closePath();
                ctx.fill();
              }
            }
            ctx.restore();
          }

          ctx.fillStyle = headCol;
          ctx.globalAlpha = isGoldenHit ? 0.36 : 0.28;
          ctx.beginPath();
          ctx.arc(playheadX, hy, isGoldenHit ? 14 : 12, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;

          ctx.beginPath();
          ctx.arc(playheadX, hy, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = isGoldenHit ? '#fff8dc' : '#ffffff';
          ctx.stroke();
        }
      }

      // Empty state message (wrapped safely for narrow 360px portrait phone canvases!)
      if (p.noteBlocks.length === 0 && p.referencePitch.length === 0) {
        ctx.fillStyle = c.muted;
        ctx.font = compact
          ? '600 11.5px "Plus Jakarta Sans", system-ui, sans-serif'
          : '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        drawWrappedText(
          ctx,
          'No melody guide yet — run Phase Inversion or import UltraStar / MIDI in Library.',
          width / 2,
          h / 2,
          Math.max(160, width - 36),
          17
        );
        ctx.textAlign = 'left';
      }
    };

    drawRef.current = render;
    render();

    const ro = new ResizeObserver(() => render());
    ro.observe(canvas);
    return () => {
      ro.disconnect();
    };
  }, []);

  // Re-render once when static props change while idle
  useEffect(() => {
    drawRef.current();
  }, [currentTimeMs, noteBlocks, referencePitch, transposeSemitones, octaveFold, centsTolerance, vocalRangeLowMidi, vocalRangeHighMidi, showComboEffects, height, visible]);

  // Run continuous 60fps loop ONLY when visible AND (playing or mic live)
  useEffect(() => {
    if (!visible || (!isPlaying && !micActive)) return;
    let raf = 0;
    const loop = () => {
      drawRef.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [visible, isPlaying, micActive]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height,
        display: 'block',
        borderRadius: 20,
      }}
    />
  );
};
