import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Wand2, Play, Pause, Waves, CheckCircle2, RotateCcw } from 'lucide-react';
import { SongRecord } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { autoAlignBuffers, runSmartPhaseInversion } from '../audio/phaseInvert';
import { extractMelodyFromAcapella } from '../audio/yin';
import { runMdxCleanVocals } from '../audio/aiHelpers';
import { M3ELoadingIndicator } from './ExpressiveShapes';
import { isAndroidApp } from '../platform/cadenceBridge';

interface SyncLabModalProps {
  song: SongRecord;
  isPlaying: boolean;
  pitchEngine: 'fcpe' | 'swiftf0';
  onTogglePlay: () => void;
  onSaved: (updated: SongRecord) => Promise<void>;
  onClose: () => void;
}

/**
 * Live Audio Sync & Phase-Inversion Lab:
 * - Wide ±12s multi-stage Auto-Align
 * - Real-time manual sync (coarse ±5000ms + micro ±50ms + ±1ms / ±10ms step buttons)
 * - Live audition modes: `Full + Inst` (hear echo!) and `Full − Inst` (polarity flip — music vanishes at exact lock!)
 * - 1-click Save Sync & Re-render clean Acapella Guide + YIN melody notes!
 */
export const SyncLabModal: React.FC<SyncLabModalProps> = ({
  song,
  isPlaying,
  pitchEngine,
  onTogglePlay,
  onSaved,
  onClose,
}) => {
  const mobile = isAndroidApp();
  const initialOffset = song.instOffsetMs ?? song.phaseMeta?.offsetMs ?? 0;
  const [offsetMs, setOffsetMs] = useState<number>(initialOffset);
  const [previewMode, setPreviewMode] = useState<'sum' | 'null' | 'off'>('null');
  const [highPass, setHighPass] = useState(true);
  const [spectralMatch, setSpectralMatch] = useState(true);
  const [regenYin, setRegenYin] = useState(song.noteSource !== 'ultrastar' && song.noteSource !== 'midi');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [confidence, setConfidence] = useState<number | null>(song.phaseMeta?.nullQuality ?? null);

  // Enable live preview immediately and clean up on close
  useEffect(() => {
    audioEngine.setInstOffsetMs(initialOffset, false);
    audioEngine.setSyncPreview('null');
    return () => {
      audioEngine.setSyncPreview('off');
    };
  }, []);

  const applyOffset = (nextMs: number) => {
    const clamped = Math.max(-12000, Math.min(12000, Number(nextMs.toFixed(1))));
    setOffsetMs(clamped);
    audioEngine.setInstOffsetMs(clamped, true);
  };

  const changePreview = (mode: 'sum' | 'null' | 'off') => {
    setPreviewMode(mode);
    audioEngine.setSyncPreview(mode);
  };

  const getBuffers = async () => {
    if (!song.fullAudioPath || !song.instAudioPath) {
      throw new Error('This song needs both a Full Song and an Instrumental file to align.');
    }
    const [fUrl, iUrl] = await Promise.all([
      window.cadence.files.getMediaUrl(song.fullAudioPath),
      window.cadence.files.getMediaUrl(song.instAudioPath),
    ]);
    const [full, inst] = await Promise.all([
      audioEngine.decodeFromMediaUrl(fUrl),
      audioEngine.decodeFromMediaUrl(iUrl),
    ]);
    return { full, inst };
  };

  const handleAutoAlign = async () => {
    setBusy(true);
    setStatus('Scanning ±12s across multiple sections for exact waveform lock…');
    try {
      const { full, inst } = await getBuffers();
      const aligned = await autoAlignBuffers(full, inst);
      applyOffset(aligned.offsetMs);
      setConfidence(aligned.confidence);
      setStatus(`Auto-aligned to ${aligned.offsetMs > 0 ? '+' : ''}${aligned.offsetMs} ms (match confidence: ${aligned.confidence}%). Press Play to audition!`);
    } catch (e: any) {
      setStatus(`Auto-align failed: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndRerender = async () => {
    setBusy(true);
    setStatus('Rendering phase-inverted vocal guide at locked offset…');
    try {
      const { full, inst } = await getBuffers();
      const res = await runSmartPhaseInversion(full, inst, {
        overrideOffsetMs: offsetMs,
        highPassHz: highPass ? 75 : 0,
        useSpectralMatch: spectralMatch,
        mode: 'full-minus-inst',
        onProgress: (msg) => setStatus(msg),
      });
      const guidePath = await window.cadence.files.saveWavBuffer(
        song.id,
        'guide_phase_inverted.wav',
        res.wavBuffer
      );

      let referencePitch = song.referencePitch;
      let noteBlocks = song.noteBlocks;
      let noteSource = song.noteSource;
      if (regenYin && song.noteSource !== 'ultrastar' && song.noteSource !== 'midi') {
        setStatus(`Extracting singing pitch (${pitchEngine.toUpperCase()} AI + V/I SNR gate)…`);
        const extracted = await extractMelodyFromAcapella(res.audioBuffer, undefined, {
          engine: pitchEngine,
          instBuffer: inst,
          instOffsetMs: offsetMs,
        });
        referencePitch = extracted.pitch;
        noteBlocks = extracted.notes;
        noteSource = extracted.engine;
      }

      const updated: SongRecord = {
        ...song,
        instOffsetMs: offsetMs,
        guideAudioPath: guidePath,
        guideSource: 'phase-inversion',
        phaseMeta: res.meta,
        referencePitch,
        noteBlocks,
        noteSource,
        updatedAt: Date.now(),
      };
      audioEngine.setSyncPreview('off');
      await onSaved(updated);
      setConfidence(res.meta.nullQuality);
      setStatus(`Saved! Locked at ${offsetMs} ms · H(f) ${spectralMatch ? 'ON' : 'OFF'} · Null Quality: ${res.meta.nullQuality}%`);
    } catch (e: any) {
      setStatus(`Save failed: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const handleHybridMdxClean = async () => {
    setBusy(true);
    setStatus('Step 1/3: Running optimal H(f) phase inversion…');
    try {
      const { full, inst } = await getBuffers();
      const inv = await runSmartPhaseInversion(full, inst, {
        overrideOffsetMs: offsetMs,
        highPassHz: highPass ? 75 : 0,
        useSpectralMatch: true,
        mode: 'full-minus-inst',
        onProgress: (msg) => setStatus(`Step 1/3: ${msg}`),
      });

      setStatus(mobile ? 'Step 2/3: Running Fast Center-Cancel cleanup on residual…' : 'Step 2/3: Running local Kim_Vocal_2 MDX-Net mask on residual…');
      const cleaned = await runMdxCleanVocals(inv.audioBuffer, (pct, stage) => {
        setStatus(`Step 2/3: ${stage} (${pct}%)`);
      });

      const guidePath = await window.cadence.files.saveWavBuffer(
        song.id,
        'guide_hybrid_mdx.wav',
        cleaned.wavBuffer
      );

      let referencePitch = song.referencePitch;
      let noteBlocks = song.noteBlocks;
      let noteSource = song.noteSource;
      if (song.noteSource !== 'ultrastar' && song.noteSource !== 'midi') {
        setStatus(mobile ? 'Step 3/3: Extracting pitch (SwiftF0 AI)…' : `Step 3/3: Extracting pitch on hybrid acapella (${pitchEngine.toUpperCase()} AI)…`);
        const extracted = await extractMelodyFromAcapella(cleaned.audioBuffer, undefined, {
          engine: mobile ? 'swiftf0' : pitchEngine,
          instBuffer: inst,
          instOffsetMs: offsetMs,
        });
        referencePitch = extracted.pitch;
        noteBlocks = extracted.notes;
        noteSource = extracted.engine;
      }

      const updated: SongRecord = {
        ...song,
        instOffsetMs: offsetMs,
        guideAudioPath: guidePath,
        guideSource: 'hybrid-mdx',
        phaseMeta: inv.meta,
        referencePitch,
        noteBlocks,
        noteSource,
        updatedAt: Date.now(),
      };
      audioEngine.setSyncPreview('off');
      await onSaved(updated);
      setConfidence(inv.meta.nullQuality);
      setStatus(mobile ? 'Hybrid guide saved! Pitch refreshed with SwiftF0.' : `Hybrid MDX-Net acapella saved! Pitch refreshed with ${noteSource?.toUpperCase()}.`);
    } catch (e: any) {
      setStatus(`Hybrid clean failed: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const coarseVal = Math.max(-5000, Math.min(5000, offsetMs));
  const fineBase = Math.round(offsetMs / 50) * 50;
  const fineVal = offsetMs - fineBase;

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ type: 'spring', stiffness: 360, damping: 26 }}
        className="modal-sheet glass-strong"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(640px, 95vw)' }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 16,
                background: 'var(--md-primary-soft)',
                color: 'var(--md-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Waves size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>Sync Official &amp; Instrumental</h2>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                {song.title} · Adjust live until the music cancels cleanly
              </p>
            </div>
          </div>
          <button className="btn-icon" disabled={busy} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Audition Mode + Auto Align Row */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn-primary" style={{ padding: '9px 16px' }} onClick={onTogglePlay}>
                {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <div className="connected-group">
                <button
                  className={`connected-btn ${previewMode === 'null' ? 'active' : ''}`}
                  onClick={() => changePreview('null')}
                  title="Listen to Full minus Instrumental — when perfectly synced, the beat vanishes!"
                >
                  Full − Inst
                </button>
                <button
                  className={`connected-btn ${previewMode === 'sum' ? 'active' : ''}`}
                  onClick={() => changePreview('sum')}
                  title="Listen to both tracks layered — echo disappears when synced!"
                >
                  Full + Inst
                </button>
                <button
                  className={`connected-btn ${previewMode === 'off' ? 'active' : ''}`}
                  onClick={() => changePreview('off')}
                >
                  Normal
                </button>
              </div>
            </div>

            <button className="btn-tonal" onClick={handleAutoAlign} disabled={busy}>
              <Wand2 size={15} /> Auto-Align (±12s)
            </button>
          </div>

          <div
            style={{
              padding: '10px 14px',
              borderRadius: 16,
              background: 'var(--md-primary-soft)',
              fontSize: 12,
              lineHeight: 1.45,
            }}
          >
            <strong>Pro tip:</strong> Keep audition on <strong>Full − Inst</strong> while pressing Play and nudging the offset.
            The moment the drums/instruments drop away and mostly vocals remain, your sync is locked to the millisecond!
          </div>

          {/* Current Offset Readout + Step Buttons */}
          <div className="expressive-card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)' }}>INSTRUMENTAL OFFSET</div>
                <div className="tabular" style={{ fontSize: 28, fontWeight: 900, color: 'var(--md-primary)' }}>
                  {offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms
                </div>
              </div>
              {confidence !== null && (
                <span className={`chip ${confidence >= 60 ? 'hit' : 'close'}`}>
                  {confidence >= 60 ? <CheckCircle2 size={12} /> : null}
                  {confidence}% match
                </span>
              )}
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {[-100, -10, -1, 1, 10, 100].map((d) => (
                  <button
                    key={d}
                    className="btn-glass tabular"
                    style={{ padding: '6px 10px', fontSize: 11 }}
                    onClick={() => applyOffset(offsetMs + d)}
                  >
                    {d > 0 ? `+${d}` : d}
                  </button>
                ))}
                <button className="btn-glass" style={{ padding: '6px 9px' }} onClick={() => applyOffset(0)} title="Reset to 0 ms">
                  <RotateCcw size={13} />
                </button>
              </div>
            </div>

            {/* Coarse ±5s slider */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
                <span>Coarse Shift (±5.0 s — fixes longer intros/padding)</span>
                <span className="tabular">{(offsetMs / 1000).toFixed(2)} s</span>
              </div>
              <input
                className="m3-slider"
                type="range"
                min={-5000}
                max={5000}
                step={10}
                value={coarseVal}
                onChange={(e) => applyOffset(parseFloat(e.target.value))}
              />
            </div>

            {/* Micro ±50ms slider */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
                <span>Micro Fine-Tune (±50 ms around current offset)</span>
                <span className="tabular">{fineVal > 0 ? `+${fineVal.toFixed(1)}` : fineVal.toFixed(1)} ms</span>
              </div>
              <input
                className="m3-slider"
                type="range"
                min={-50}
                max={50}
                step={0.5}
                value={Math.max(-50, Math.min(50, fineVal))}
                onChange={(e) => applyOffset(fineBase + parseFloat(e.target.value))}
              />
            </div>
          </div>

          {/* Options */}
          <div className="grid-3">
            <div className="expressive-card" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }} title="Frequency-domain optimal linear cancellation — fixes EQ tilt & sub-sample lag">Spectral H(f)</span>
              <button
                className={`connected-btn ${spectralMatch ? 'active' : ''}`}
                style={{ borderRadius: 99, padding: '4px 10px', fontSize: 11 }}
                onClick={() => setSpectralMatch((v) => !v)}
              >
                {spectralMatch ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="expressive-card" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>75 Hz HPF</span>
              <button
                className={`connected-btn ${highPass ? 'active' : ''}`}
                style={{ borderRadius: 99, padding: '4px 10px', fontSize: 11 }}
                onClick={() => setHighPass((v) => !v)}
              >
                {highPass ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="expressive-card" style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>{pitchEngine.toUpperCase()} Notes</span>
              <button
                className={`connected-btn ${regenYin ? 'active' : ''}`}
                style={{ borderRadius: 99, padding: '4px 10px', fontSize: 11 }}
                onClick={() => setRegenYin((v) => !v)}
              >
                {regenYin ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {status && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 16, background: 'rgba(255,255,255,0.05)', fontSize: 12 }}>
              {busy && <M3ELoadingIndicator size={22} />}
              <span>{status}</span>
            </div>
          )}

          <div className="grid-2">
            <button className="btn-tonal" disabled={busy} onClick={handleSaveAndRerender}>
              {busy ? 'Working…' : 'Save H(f) Phase Guide'}
            </button>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={handleHybridMdxClean}
              title={mobile ? 'Runs Fast Center-Cancel on top of your H(f) residual to reduce center-panned bleed' : 'Runs Kim_Vocal_2.onnx on top of your H(f) phase-inverted vocal to erase the last 3–10% limiter/guitar bleed!'}
            >
              {busy ? 'Cleaning…' : (mobile ? 'Deep Clean (Center-Cancel)' : 'Deep Clean (Hybrid AI)')}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
