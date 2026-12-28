import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Mic2, Headphones, Volume2, Activity, X, CheckCircle2, Zap } from 'lucide-react';
import { MicSettings } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { midiToNoteName } from '../utils/music';
import { cadenceGetMicPermission, cadenceHaptic, cadenceOpenAppSettings, isAndroidApp } from '../platform/cadenceBridge';

interface MicWizardModalProps {
  settings: MicSettings;
  micActive: boolean;
  liveFreq: number;
  liveMidi: number;
  liveRms: number;
  onUpdate: (next: MicSettings) => void;
  onToggleMic: () => Promise<void>;
  onClose: () => void;
}

export const MicWizardModal: React.FC<MicWizardModalProps> = ({
  settings,
  micActive,
  liveFreq,
  liveMidi,
  liveRms,
  onUpdate,
  onToggleMic,
  onClose,
}) => {
  const mobile = isAndroidApp();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micPermGranted, setMicPermGranted] = useState(true);
  const [error, setError] = useState('');
  const [calibrating, setCalibrating] = useState(false);
  const [calibStep, setCalibStep] = useState('');
  const [samples, setSamples] = useState<number[]>([]);
  const [beatTime, setBeatTime] = useState<number | null>(null);

  useEffect(() => {
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((list) => setDevices(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => {});
    if (mobile) {
      cadenceGetMicPermission().then(setMicPermGranted).catch(() => {});
    }
  }, [micActive, mobile]);

  const db = liveRms > 0.00001 ? Math.max(-72, Math.round(20 * Math.log10(liveRms))) : -72;
  const levelPct = Math.max(0, Math.min(100, ((db + 72) / 72) * 100));
  const gatePct = Math.max(0, Math.min(100, ((settings.noiseGateDb + 72) / 72) * 100));

  const runLatencyTest = async () => {
    if (!micActive) {
      try {
        await onToggleMic();
      } catch (e: any) {
        setError(e?.message || 'Could not access microphone.');
        return;
      }
    }
    setCalibrating(true);
    setSamples([]);
    setCalibStep('Listen to the beep — tap "CLAP / TAP" or press Space right on the beep!');
    const runBeat = async (count: number) => {
      for (let i = 0; i < count; i++) {
        await new Promise((r) => setTimeout(r, 950));
        await audioEngine.playClickBeep(i === 0 ? 660 : 880);
        setBeatTime(performance.now());
      }
    };
    await runBeat(4);
    await new Promise((r) => setTimeout(r, 700));
    setCalibrating(false);
  };

  const recordTap = () => {
    if (!beatTime) return;
    cadenceHaptic('light');
    const delta = Math.round(performance.now() - beatTime);
    if (delta >= 0 && delta <= 600) {
      const next = [...samples, delta];
      setSamples(next);
      const avg = Math.round(next.reduce((a, b) => a + b, 0) / next.length);
      onUpdate({ ...settings, latencyOffsetMs: avg });
      setCalibStep(`Measured offset: ${avg} ms (${next.length} taps)`);
    }
  };

  useEffect(() => {
    if (!calibrating) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        recordTap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [calibrating, beatTime, samples]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        transition={{ type: 'spring', stiffness: 360, damping: 26 }}
        className="modal-sheet glass-strong"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(640px, 94vw)' }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 16,
                background: micActive ? 'rgba(110, 242, 180, 0.2)' : 'var(--md-primary-soft)',
                color: micActive ? 'var(--pitch-hit)' : 'var(--md-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Mic2 size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>Microphone & Latency Sync</h2>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                Align your voice precisely with the pitch ribbon
              </p>
            </div>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Headphone Tip Banner */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 16px',
              borderRadius: 20,
              background: 'var(--md-primary-soft)',
              border: '1px solid var(--md-glass-border)',
              fontSize: 13,
            }}
          >
            <Headphones size={20} color="var(--md-primary)" style={{ flexShrink: 0 }} />
            <span>
              <strong>Tip:</strong> Wear headphones so backing music doesn't leak into your mic and throw off pitch detection.
            </span>
          </div>

          {(error || (mobile && !micPermGranted)) && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 16,
                background: 'rgba(255,123,148,0.14)',
                border: '1px solid rgba(255,123,148,0.35)',
                color: 'var(--pitch-miss)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span>{error || 'Microphone permission is not granted yet.'}</span>
              {mobile && (
                <button className="btn-glass" style={{ padding: '5px 12px', fontSize: 11.5 }} onClick={() => cadenceOpenAppSettings()}>
                  Open App Settings
                </button>
              )}
            </div>
          )}

          {/* Device selector + Toggle */}
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 6 }}>
                Input Device
              </label>
              <select
                className="m3-select"
                value={settings.deviceId}
                onChange={(e) => onUpdate({ ...settings, deviceId: e.target.value })}
              >
                <option value="default">System Default Microphone</option>
                {devices
                  .filter((d) => d.deviceId !== 'default')
                  .map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Microphone (${d.deviceId.slice(0, 6)})`}
                    </option>
                  ))}
              </select>
            </div>
            <button
              className={micActive ? 'btn-tonal' : 'btn-primary'}
              style={{ height: 44 }}
              onClick={async () => {
                setError('');
                try {
                  await onToggleMic();
                } catch (e: any) {
                  setError(e?.message || 'Microphone permission denied.');
                }
              }}
            >
              {micActive ? <CheckCircle2 size={17} /> : <Mic2 size={17} />}
              {micActive ? 'Mic Active' : 'Enable Mic'}
            </button>
          </div>

          {/* Live Meter & Noise Gate */}
          <div className="expressive-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7 }}>
                <Activity size={16} color="var(--md-primary)" />
                Live Input & Noise Gate
              </span>
              <span className="tabular" style={{ fontSize: 13, fontWeight: 700, color: 'var(--md-primary)' }}>
                {micActive && liveFreq > 0 ? `${midiToNoteName(liveMidi)} · ${Math.round(liveFreq)} Hz` : `${db} dB`}
              </span>
            </div>

            <div
              style={{
                position: 'relative',
                height: 18,
                borderRadius: 99,
                background: 'rgba(0,0,0,0.34)',
                overflow: 'hidden',
                marginBottom: 14,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${levelPct}%`,
                  borderRadius: 99,
                  background: db >= settings.noiseGateDb ? 'var(--pitch-hit)' : 'var(--md-outline)',
                  transition: 'width 0.05s linear',
                }}
              />
              {/* Noise gate marker */}
              <div
                style={{
                  position: 'absolute',
                  left: `${gatePct}%`,
                  top: 0,
                  bottom: 0,
                  width: 3,
                  background: 'var(--pitch-close)',
                  boxShadow: '0 0 8px var(--pitch-close)',
                }}
              />
            </div>

            <div className="grid-2">
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>Input Gain</span>
                  <span className="tabular">{Math.round(settings.inputGain * 100)}%</span>
                </div>
                <input
                  className="m3-slider"
                  type="range"
                  min={0.3}
                  max={2.2}
                  step={0.05}
                  value={settings.inputGain}
                  onChange={(e) => onUpdate({ ...settings, inputGain: parseFloat(e.target.value) })}
                />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                  <span>Noise Gate</span>
                  <span className="tabular">{settings.noiseGateDb} dB</span>
                </div>
                <input
                  className="m3-slider"
                  type="range"
                  min={-68}
                  max={-24}
                  step={1}
                  value={settings.noiseGateDb}
                  onChange={(e) => onUpdate({ ...settings, noiseGateDb: parseInt(e.target.value, 10) })}
                />
              </div>
            </div>
          </div>

          {/* Latency Sync Calibration */}
          <div className="expressive-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7 }}>
                <Zap size={16} color="var(--pitch-close)" />
                Audio Latency Sync Offset
              </span>
              <span className="chip primary tabular">{settings.latencyOffsetMs} ms</span>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Shifts your live pitch trail backward so Bluetooth / USB mic delay doesn't look late on the ribbon.
            </p>
            <input
              className="m3-slider"
              type="range"
              min={-80}
              max={300}
              step={5}
              value={settings.latencyOffsetMs}
              onChange={(e) => onUpdate({ ...settings, latencyOffsetMs: parseInt(e.target.value, 10) })}
            />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
              {[
                { label: 'Wired 120ms', ms: 120 },
                { label: 'Speaker 200ms', ms: 200 },
                { label: 'BT 280ms', ms: 280 },
              ].map((p) => (
                <button
                  key={p.ms}
                  className={`btn-glass tabular ${settings.latencyOffsetMs === p.ms ? 'active' : ''}`}
                  style={{ padding: '5px 10px', fontSize: 11 }}
                  onClick={() => onUpdate({ ...settings, latencyOffsetMs: p.ms })}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
              <button className="btn-glass" onClick={runLatencyTest} disabled={calibrating}>
                {calibrating ? 'Listening…' : 'Run Beep Sync Test'}
              </button>
              {calibrating && (
                <button className="btn-primary" style={{ minHeight: 44, padding: '10px 18px' }} onClick={recordTap}>
                  Tap on Beep
                </button>
              )}
              {calibStep && <span style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>{calibStep}</span>}
            </div>
          </div>

          {/* Live Monitoring & Octave Fold */}
          <div className="grid-2">
            <div className="expressive-card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Volume2 size={15} /> Live Monitor
                </span>
                <button
                  className={`connected-btn ${settings.monitorEnabled ? 'active' : ''}`}
                  style={{ borderRadius: 99, padding: '4px 12px' }}
                  onClick={() => onUpdate({ ...settings, monitorEnabled: !settings.monitorEnabled })}
                >
                  {settings.monitorEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <input
                className="m3-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.monitorVolume}
                disabled={!settings.monitorEnabled}
                onChange={(e) => onUpdate({ ...settings, monitorVolume: parseFloat(e.target.value) })}
              />
              {settings.monitorEnabled && (
                <p style={{ margin: '6px 0 0', fontSize: 10.5, color: 'var(--pitch-close)' }}>
                  Use headphones only — speakers will cause loud feedback!
                </p>
              )}
            </div>

            <div className="expressive-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>Octave-Fold Scoring</span>
                <button
                  className={`connected-btn ${settings.octaveFold ? 'active' : ''}`}
                  style={{ borderRadius: 99, padding: '4px 12px' }}
                  onClick={() => onUpdate({ ...settings, octaveFold: !settings.octaveFold })}
                >
                  {settings.octaveFold ? 'ON' : 'OFF'}
                </button>
              </div>
              <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                Matches notes sung an octave lower or higher accurately.
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
