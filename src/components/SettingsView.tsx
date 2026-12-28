import React, { useCallback, useEffect, useState } from 'react';
import {
  Palette,
  Globe,
  FolderOpen,
  Sliders,
  Check,
  Headphones,
  Mic2,
  RefreshCw,
  Volume2,
  Download,
  Trash2,
  Sparkles,
  Loader2,
  RotateCcw,
  X,
  BookOpen,
} from 'lucide-react';
import { AppSettings, AssetProgressEvent, AssetStatusItem, LyricsProviderId, OptionalAssetId, UpdaterStatus } from '../types';
import {
  cadenceClearCache,
  cadenceGetCacheBytes,
  cadenceGetMicPermission,
  cadenceOpenAppSettings,
  isAndroidApp,
} from '../platform/cadenceBridge';
import { formatBytes } from '../utils/music';
import { audioEngine } from '../audio/audioEngine';

interface SettingsViewProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onOpenGuides?: () => void;
}

const SEED_SWATCHES = ['#a88bff', '#62d9b8', '#ff8fb8', '#68b5ff', '#ffc46b', '#ff7b6b'];

const PROVIDER_INFO: { id: LyricsProviderId; name: string; desc: string }[] = [
  { id: 'lyricsplus', name: 'LyricsPlus', desc: 'Apple/Spotify/Musixmatch word-synced aggregator mirrors' },
  { id: 'applemusic', name: 'Apple Music', desc: 'Direct TTML if token set; falls back to LyricsPlus (Apple)' },
  { id: 'lrcred', name: 'lrc.red', desc: 'Word-synced TTML catalog (supports ISRC lookup)' },
  { id: 'zarz', name: 'Zarz-LRC', desc: 'Anonymous Apple Music TTML proxy via iTunes ID lookup' },
  { id: 'betterlyrics', name: 'BetterLyrics', desc: 'Synced TTML/LRC backend (configurable URL)' },
  { id: 'netease', name: 'NetEase Cloud Music', desc: 'Word-by-word YRC + LRC + translations' },
  { id: 'lrclib', name: 'LRCLIB', desc: 'Open, no-key synced LRC & plain lyrics database' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({ settings, onChange, onOpenGuides }) => {
  const mobile = isAndroidApp();
  const [storage, setStorage] = useState<{ rootDir: string; bytesUsed: number; songCount: number; recordingCount: number } | null>(null);
  const [cacheBytes, setCacheBytes] = useState(0);
  const [micGranted, setMicGranted] = useState(true);
  const [cacheClearedMsg, setCacheClearedMsg] = useState('');
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [deviceMsg, setDeviceMsg] = useState('');
  const [testingOut, setTestingOut] = useState(false);
  const [assets, setAssets] = useState<AssetStatusItem[]>([]);
  const [updater, setUpdater] = useState<UpdaterStatus | null>(null);

  const loadDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setInputs(list.filter((d) => d.kind === 'audioinput'));
      setOutputs(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      setDeviceMsg('Could not list audio devices.');
    }
  }, []);

  useEffect(() => {
    window.cadence.files.getStorageInfo().then(setStorage).catch(() => {});
    if (mobile) {
      cadenceGetCacheBytes().then(setCacheBytes).catch(() => {});
      cadenceGetMicPermission().then(setMicGranted).catch(() => {});
    }
    window.cadence.assets.list().then(setAssets).catch(() => {});
    window.cadence.updater.getStatus().then(setUpdater).catch(() => {});
    const offAssets = window.cadence.assets.onProgress((evt: AssetProgressEvent) => {
      setAssets((prev) =>
        prev.map((item) => {
          if (item.id !== evt.id) return item;
          if (evt.state === 'done') {
            return { ...item, installed: true, source: 'user', removable: true, downloading: false, pct: 100, error: undefined };
          }
          if (evt.state === 'error') {
            return { ...item, downloading: false, error: evt.error };
          }
          if (evt.state === 'cancelled') {
            return { ...item, downloading: false, pct: 0, error: undefined };
          }
          return {
            ...item,
            downloading: true,
            receivedBytes: evt.receivedBytes,
            totalBytes: evt.totalBytes,
            pct: evt.pct,
            error: undefined,
          };
        })
      );
    });
    const offUpdater = window.cadence.updater.onStatus(setUpdater);
    loadDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadDevices);
    return () => {
      offAssets();
      offUpdater();
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadDevices);
    };
  }, [loadDevices]);

  const labelsHidden =
    (inputs.length > 0 && inputs.every((d) => !d.label)) ||
    (outputs.length > 0 && outputs.every((d) => !d.label));

  const unlockDeviceLabels = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setDeviceMsg('');
      await loadDevices();
    } catch (e: any) {
      setDeviceMsg(e?.message || 'Microphone permission denied.');
    }
  };

  const handleTestOutput = async () => {
    setTestingOut(true);
    setDeviceMsg('');
    try {
      await audioEngine.setOutputDevice(settings.outputDeviceId || 'default');
      await audioEngine.playReferenceTone(60, 260);
      await new Promise((r) => setTimeout(r, 170));
      await audioEngine.playReferenceTone(64, 260);
      await new Promise((r) => setTimeout(r, 170));
      await audioEngine.playReferenceTone(67, 420);
    } catch (e: any) {
      setDeviceMsg(e?.message || 'Could not switch output device.');
    } finally {
      setTestingOut(false);
    }
  };

  const updateLp = (patch: Partial<AppSettings['lyricsProviders']>) => {
    onChange({
      ...settings,
      lyricsProviders: {
        ...settings.lyricsProviders,
        ...patch,
      },
    });
  };

  return (
    <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 34, fontWeight: 800, letterSpacing: '-0.03em' }}>Settings</h1>
        <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--md-on-surface-variant)' }}>
          Customize Material 3 Expressive theming, lyrics providers, scoring tolerance, and local storage.
        </p>
      </div>

      {/* Guides shortcut on mobile (moved out of bottom bar for 5 crisp tabs!) */}
      {mobile && onOpenGuides && (
        <button
          className="expressive-card interactive"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            textAlign: 'left',
            cursor: 'pointer',
            width: '100%',
          }}
          onClick={onOpenGuides}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 40, height: 40, borderRadius: 14, background: 'var(--md-primary-soft)', color: 'var(--md-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <BookOpen size={18} />
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 800 }}>Guides &amp; Vocal Tips</div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Phase inversion, mic sync &amp; karaoke files</div>
            </div>
          </div>
          <span className="chip primary">Open</span>
        </button>
      )}

      {/* Sound Devices (Input & Output) */}
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <strong style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Headphones size={18} color="var(--md-primary)" /> {mobile ? 'Microphone & Permissions' : 'Sound Devices (Input & Output)'}
          </strong>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!mobile && labelsHidden && (
              <button className="btn-glass" style={{ padding: '7px 13px', fontSize: 12 }} onClick={unlockDeviceLabels}>
                <Mic2 size={14} /> Show Device Names
              </button>
            )}
            {mobile && (
              <button className="btn-glass" style={{ padding: '7px 13px', fontSize: 12 }} onClick={() => cadenceOpenAppSettings()}>
                {micGranted ? 'App Settings' : 'Grant Mic Access'}
              </button>
            )}
            <button className="btn-glass" style={{ padding: '7px 13px', fontSize: 12 }} onClick={loadDevices} title="Rescan microphones & speakers">
              <RefreshCw size={14} /> Refresh
            </button>
            <button className="btn-tonal" style={{ padding: '7px 14px', fontSize: 12 }} onClick={handleTestOutput} disabled={testingOut}>
              <Volume2 size={14} /> {testingOut ? 'Playing…' : 'Test Sound'}
            </button>
          </div>
        </div>

        {mobile && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={`chip ${micGranted ? 'hit' : 'miss'}`}>
              Microphone Permission: {micGranted ? 'Allowed' : 'Denied — tap Grant Mic Access'}
            </span>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 14 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <Mic2 size={14} color="var(--pitch-hit)" /> Input Device (Microphone)
            </label>
            <select
              className="m3-select"
              value={settings.mic.deviceId || 'default'}
              onChange={(e) =>
                onChange({ ...settings, mic: { ...settings.mic, deviceId: e.target.value } })
              }
            >
              <option value="default">System Default Microphone</option>
              {inputs
                .filter((d) => d.deviceId !== 'default')
                .map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Microphone ${i + 1} (${d.deviceId.slice(0, 6)})`}
                  </option>
                ))}
            </select>
          </div>

          {!mobile && (
          <div>
            <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              <Headphones size={14} color="var(--md-primary)" /> Output Device (Headphones / Speakers)
            </label>
            <select
              className="m3-select"
              value={settings.outputDeviceId || 'default'}
              onChange={async (e) => {
                const nextId = e.target.value;
                setDeviceMsg('');
                onChange({ ...settings, outputDeviceId: nextId });
                try {
                  await audioEngine.setOutputDevice(nextId);
                } catch (err: any) {
                  setDeviceMsg(err?.message || 'Output device switch failed — try another device.');
                }
              }}
            >
              <option value="default">System Default Output</option>
              {outputs
                .filter((d) => d.deviceId !== 'default')
                .map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Speaker / Headphones ${i + 1} (${d.deviceId.slice(0, 6)})`}
                  </option>
                ))}
            </select>
          </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
            Synced with the Mic Wizard. Wired headphones give the lowest latency and cleanest pitch detection.
          </span>
          {deviceMsg && <span className="chip miss">{deviceMsg}</span>}
        </div>
      </div>

      {/* Theme & Color */}
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <strong style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Palette size={18} color="var(--md-primary)" /> Material 3 Expressive Appearance
        </strong>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Theme Mode</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Dark stage mode is recommended for karaoke readability</div>
          </div>
          <div className="connected-group">
            {(['dark', 'light', 'auto'] as const).map((m) => (
              <button
                key={m}
                className={`connected-btn ${settings.themeMode === m ? 'active' : ''}`}
                onClick={() => onChange({ ...settings, themeMode: m })}
                style={{ textTransform: 'capitalize' }}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Graphics Quality</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Lite disables blur &amp; glow passes for smooth 60fps on phones · Balanced keeps crisp frosted glass · Ultra enables full blur
            </div>
          </div>
          <div className="connected-group">
            {(
              [
                { id: 'performance', label: 'Lite' },
                { id: 'balanced', label: 'Balanced' },
                { id: 'high', label: 'Ultra' },
              ] as const
            ).map((g) => {
              const cur = settings.graphicsQuality || (isAndroidApp() ? 'performance' : 'balanced');
              return (
                <button
                  key={g.id}
                  className={`connected-btn ${cur === g.id ? 'active' : ''}`}
                  onClick={() => onChange({ ...settings, graphicsQuality: g.id })}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Dynamic Album Art Colors</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Extract HCT tonal palette & frosted tint from cover art</div>
          </div>
          <button
            className={`connected-btn ${settings.dynamicArtColor ? 'active' : ''}`}
            style={{ borderRadius: 99, padding: '8px 18px' }}
            onClick={() => onChange({ ...settings, dynamicArtColor: !settings.dynamicArtColor })}
          >
            {settings.dynamicArtColor ? 'ON' : 'OFF'}
          </button>
        </div>

        <div>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Fallback Seed Color</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {SEED_SWATCHES.map((hex) => {
              const active = settings.fallbackSeedColor.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  onClick={() => onChange({ ...settings, fallbackSeedColor: hex })}
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: active ? 12 : 99,
                    border: active ? '2px solid #fff' : '2px solid transparent',
                    background: hex,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'border-radius 0.25s ease, transform 0.2s ease',
                  }}
                >
                  {active && <Check size={16} color="#171225" strokeWidth={3} />}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scoring Tolerance */}
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <strong style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sliders size={18} color="var(--md-tertiary)" /> Vocal Scoring & Practice Defaults
        </strong>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
            <span>In-Tune Tolerance (± cents)</span>
            <span className="chip primary tabular">±{settings.mic.centsTolerance}¢</span>
          </div>
          <input
            className="m3-slider"
            type="range"
            min={22}
            max={65}
            step={1}
            value={settings.mic.centsTolerance}
            onChange={(e) => onChange({ ...settings, mic: { ...settings.mic, centsTolerance: parseInt(e.target.value, 10) } })}
          />
          <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
            Tighter (±25¢) = pro vocal coach mode · Relaxed (±50¢) = beginner friendly
          </div>
        </div>

        <div style={{ height: 1, background: 'var(--md-glass-border)', margin: '2px 0' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Neural Pitch Tracking Engine</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              {mobile
                ? 'On Android, SwiftF0 (132 KB native ONNX Runtime) runs fast & cool offline.'
                : 'FCPE (42 MB) is built for singing voices in dense mixes & harmonies · SwiftF0 (132 KB) is ultra-fast'}
            </div>
          </div>
          {mobile ? (
            <span className="chip hit">SwiftF0 AI · Native</span>
          ) : (
            <div className="connected-group">
              <button
                className={`connected-btn ${settings.pitchEngine !== 'swiftf0' ? 'active' : ''}`}
                onClick={() => onChange({ ...settings, pitchEngine: 'fcpe' })}
              >
                FCPE (Studio)
              </button>
              <button
                className={`connected-btn ${settings.pitchEngine === 'swiftf0' ? 'active' : ''}`}
                onClick={() => onChange({ ...settings, pitchEngine: 'swiftf0' })}
              >
                SwiftF0 (Fast)
              </button>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Synth Melody Guide Mode</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Exact follows smooth phrasing &amp; vibrato with vocal loudness · Notes plays crisp target blocks
            </div>
          </div>
          <div className="connected-group">
            <button
              className={`connected-btn ${settings.synthGuideMode !== 'notes' ? 'active' : ''}`}
              onClick={() => onChange({ ...settings, synthGuideMode: 'exact' })}
            >
              Exact Curve
            </button>
            <button
              className={`connected-btn ${settings.synthGuideMode === 'notes' ? 'active' : ''}`}
              onClick={() => onChange({ ...settings, synthGuideMode: 'notes' })}
            >
              Clean Notes
            </button>
          </div>
        </div>

        <div style={{ height: 1, background: 'var(--md-glass-border)', margin: '2px 0' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Auto-Romanize Japanese Lyrics</div>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              {mobile
                ? 'Lightweight offline kana-to-romaji converter (hiragana & katakana).'
                : 'Offline morphological analyzer (handles は→wa, へ→e, を→o, kanji & word timing automatically)'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="connected-group">
              <button
                className={`connected-btn ${settings.romanizeStyle !== 'macron' ? 'active' : ''}`}
                onClick={() => onChange({ ...settings, romanizeStyle: 'singable' })}
                title="Easier to read fast while singing (e.g. douchuu, muchuu)"
              >
                Singable (ou/uu)
              </button>
              <button
                className={`connected-btn ${settings.romanizeStyle === 'macron' ? 'active' : ''}`}
                onClick={() => onChange({ ...settings, romanizeStyle: 'macron' })}
                title="Traditional Hepburn macrons (e.g. dōchū, muchū)"
              >
                Macron (ō/ū)
              </button>
            </div>
            <button
              className={`connected-btn ${settings.autoRomanizeJapanese !== false ? 'active' : ''}`}
              style={{ borderRadius: 99, padding: '8px 16px' }}
              onClick={() => onChange({ ...settings, autoRomanizeJapanese: settings.autoRomanizeJapanese === false })}
            >
              {settings.autoRomanizeJapanese !== false ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </div>

      {/* Lyrics Providers */}
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <strong style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Globe size={18} color="var(--pitch-hit)" /> Lyrics Providers (All 7 Platforms)
        </strong>

        <div className="provider-grid">
          {PROVIDER_INFO.map((p) => {
            const enabled = settings.lyricsProviders.enabled[p.id] !== false;
            return (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 18,
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid var(--md-glass-border)',
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>{p.desc}</div>
                </div>
                <button
                  className={`connected-btn ${enabled ? 'active' : ''}`}
                  style={{ borderRadius: 99, padding: '5px 12px', flexShrink: 0 }}
                  onClick={() =>
                    updateLp({
                      enabled: { ...settings.lyricsProviders.enabled, [p.id]: !enabled },
                    })
                  }
                >
                  {enabled ? 'ON' : 'OFF'}
                </button>
              </div>
            );
          })}
        </div>

        <details open={!mobile}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 700, color: 'var(--md-on-surface-variant)', padding: '6px 0' }}>
            Advanced Provider URLs, Tokens &amp; USDB Account
          </summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 12 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  BetterLyrics Base URL
                </label>
                <input
                  className="m3-input"
                  value={settings.lyricsProviders.betterLyricsUrl}
                  onChange={(e) => updateLp({ betterLyricsUrl: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  lrc.red Base URL
                </label>
                <input
                  className="m3-input"
                  value={settings.lyricsProviders.lrcRedUrl}
                  onChange={(e) => updateLp({ lrcRedUrl: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  Zarz-LRC Base URL
                </label>
                <input
                  className="m3-input"
                  value={settings.lyricsProviders.zarzUrl}
                  onChange={(e) => updateLp({ zarzUrl: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-2-auto">
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  Apple Music Bearer Token (optional direct API)
                </label>
                <input
                  className="m3-input"
                  type="password"
                  placeholder="Leave blank to use LyricsPlus / Zarz"
                  value={settings.lyricsProviders.appleMusicBearerToken}
                  onChange={(e) => updateLp({ appleMusicBearerToken: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  Media-User-Token (optional)
                </label>
                <input
                  className="m3-input"
                  type="password"
                  placeholder="Optional Apple Music user token"
                  value={settings.lyricsProviders.appleMusicMediaUserToken}
                  onChange={(e) => updateLp({ appleMusicMediaUserToken: e.target.value })}
                />
              </div>
              <div className="storefront-field">
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  Storefront
                </label>
                <input
                  className="m3-input"
                  value={settings.lyricsProviders.appleMusicStorefront}
                  onChange={(e) => updateLp({ appleMusicStorefront: e.target.value })}
                />
              </div>
            </div>
            <div className="grid-2" style={{ marginTop: 4 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  USDB Username (optional — UltraStar .txt online search)
                </label>
                <input
                  className="m3-input"
                  placeholder="Free usdb.animux.de account"
                  value={settings.usdbUsername || ''}
                  onChange={(e) => onChange({ ...settings, usdbUsername: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)', display: 'block', marginBottom: 4 }}>
                  USDB Password (stored locally only)
                </label>
                <input
                  className="m3-input"
                  type="password"
                  placeholder="Optional"
                  value={settings.usdbPassword || ''}
                  onChange={(e) => onChange({ ...settings, usdbPassword: e.target.value })}
                />
              </div>
            </div>
          </div>
        </details>
      </div>

      {/* Optional AI Models & Tools */}
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <strong style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Download size={18} color="var(--md-primary)" /> Optional Models &amp; Tools
          </strong>
          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
            {isAndroidApp()
              ? 'Optimized for phone: SwiftF0 (132 KB) + Phase Inversion + Center-Cancel DSP work offline out of the box.'
              : 'Cadence ships slim — download only the AI models and tools you need. They persist across app updates.'}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {assets.map((item) => {
            const isOptional = item.id !== 'swiftf0';
            const optId = item.id as OptionalAssetId;
            return (
              <div
                key={item.id}
                style={{
                  padding: '13px 15px',
                  borderRadius: 18,
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid var(--md-glass-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 220, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13 }}>{item.label}</strong>
                      <span className={`chip ${item.installed ? 'hit' : ''}`}>
                        {item.source === 'bundled'
                          ? 'Bundled'
                          : item.source === 'user'
                            ? 'Installed'
                            : 'Not installed'}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                        {formatBytes(item.actualBytes ?? item.sizeBytes)}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 3 }}>
                      {item.description}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {isOptional && item.downloading && (
                      <button
                        className="btn-glass"
                        style={{ padding: '7px 12px', fontSize: 12 }}
                        onClick={() => window.cadence.assets.cancel(optId)}
                      >
                        <Loader2 size={13} className="spin-slow" /> {item.pct}% <X size={13} />
                      </button>
                    )}
                    {isOptional && !item.downloading && !item.installed && (
                      <button
                        className="btn-primary"
                        style={{ padding: '7px 14px', fontSize: 12 }}
                        onClick={() =>
                          window.cadence.assets.download(optId).then(setAssets).catch((e) =>
                            setAssets((prev) =>
                              prev.map((a) => (a.id === optId ? { ...a, error: String(e?.message || e) } : a))
                            )
                          )
                        }
                      >
                        <Download size={13} /> Download
                      </button>
                    )}
                    {isOptional && !item.downloading && item.installed && item.allowUpdate && (
                      <button
                        className="btn-glass"
                        style={{ padding: '7px 12px', fontSize: 12 }}
                        onClick={() =>
                          window.cadence.assets.download(optId).then(setAssets).catch((e) =>
                            setAssets((prev) =>
                              prev.map((a) => (a.id === optId ? { ...a, error: String(e?.message || e) } : a))
                            )
                          )
                        }
                      >
                        <RefreshCw size={13} /> Update
                      </button>
                    )}
                    {isOptional && !item.downloading && item.removable && (
                      <button
                        className="btn-glass"
                        style={{ padding: '7px 10px', fontSize: 12, color: 'var(--pitch-miss)' }}
                        title="Delete downloaded file"
                        onClick={() => window.cadence.assets.remove(optId).then(setAssets).catch(() => {})}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
                {item.downloading && (
                  <div style={{ height: 6, borderRadius: 99, background: 'var(--md-surface-highest)', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.max(4, item.pct)}%`,
                        borderRadius: 99,
                        background: 'var(--md-primary)',
                        transition: 'width 0.15s ease',
                      }}
                    />
                  </div>
                )}
                {item.error && <span style={{ fontSize: 11.5, color: 'var(--pitch-miss)' }}>{item.error}</span>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Software Updates */}
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <strong style={{ fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={16} color="var(--md-tertiary)" /> Cadence Updates
              <span className="chip primary tabular">v{updater?.currentVersion || '0.1.0'}</span>
            </strong>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
              {updater?.status === 'dev' && (mobile ? 'Updates are delivered as Android APKs via GitHub Releases.' : 'Auto-updates are active in installed Windows builds (Velopack).')}
              {updater?.status === 'idle' && 'Checks GitHub Releases automatically on launch.'}
              {updater?.status === 'checking' && 'Checking GitHub Releases for updates…'}
              {updater?.status === 'up-to-date' && 'You are running the latest release.'}
              {updater?.status === 'available' && `Version v${updater.availableVersion} is available.`}
              {updater?.status === 'downloading' && `Downloading v${updater.availableVersion}… ${updater.progress}%`}
              {updater?.status === 'ready' && `v${updater.availableVersion} is downloaded and ready to install.`}
              {updater?.status === 'error' && `Update check failed: ${updater.error}`}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {updater?.supported && updater.status !== 'downloading' && updater.status !== 'ready' && updater.status !== 'available' && (
              <button
                className="btn-tonal"
                disabled={updater.status === 'checking'}
                onClick={() => window.cadence.updater.check().then(setUpdater).catch(() => {})}
              >
                <RefreshCw size={14} className={updater.status === 'checking' ? 'spin-slow' : ''} />
                Check for Updates
              </button>
            )}
            {updater?.status === 'available' && (
              <button
                className="btn-primary"
                onClick={() => window.cadence.updater.download().then(setUpdater).catch(() => {})}
              >
                <Download size={14} /> Download v{updater.availableVersion}
              </button>
            )}
            {updater?.status === 'ready' && (
              <button
                className="btn-primary"
                onClick={() => window.cadence.updater.applyAndRestart()}
              >
                <RotateCcw size={14} /> {mobile ? 'Install Update' : 'Restart to Update'}
              </button>
            )}
          </div>
        </div>
        {updater?.status === 'downloading' && (
          <div style={{ height: 6, borderRadius: 99, background: 'var(--md-surface-highest)', overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${Math.max(4, updater.progress)}%`,
                borderRadius: 99,
                background: 'var(--md-tertiary)',
                transition: 'width 0.15s ease',
              }}
            />
          </div>
        )}
      </div>

      {/* Storage */}
      <div className="expressive-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <strong style={{ fontSize: 15 }}>Local On-Device Storage</strong>
          <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
            {storage
              ? `${storage.songCount} song(s) · ${storage.recordingCount} take(s) · ${formatBytes(storage.bytesUsed)}${mobile ? ` · Cache ${formatBytes(cacheBytes)}` : ` · ${storage.rootDir}`}`
              : 'All audio, phase-inverted acapellas, lyrics, and takes stay strictly on this device.'}
          </div>
          {cacheClearedMsg && <div className="chip hit" style={{ marginTop: 6, fontSize: 11 }}>{cacheClearedMsg}</div>}
        </div>
        {mobile ? (
          <button
            className="btn-tonal"
            onClick={async () => {
              await cadenceClearCache().catch(() => {});
              setCacheBytes(0);
              setCacheClearedMsg('Temp cache & old imports cleared.');
              window.cadence.files.getStorageInfo().then(setStorage).catch(() => {});
            }}
          >
            <Trash2 size={15} /> Clear Cache
          </button>
        ) : (
          <button className="btn-tonal" onClick={() => window.cadence.files.openStorageFolder()}>
            <FolderOpen size={16} /> Open Folder
          </button>
        )}
      </div>
    </div>
  );
};
