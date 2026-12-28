import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AudioWaveform,
  Youtube,
  Upload,
  Download,
  FolderOpen,
  Sparkles,
  Waves,
  CheckCircle2,
  PlayCircle,
  Search,
  Wand2,
} from 'lucide-react';
import { SongRecord, YtCandidate } from '../types';
import { audioEngine } from '../audio/audioEngine';
import { runSmartPhaseInversion } from '../audio/phaseInvert';
import { runMdxCleanVocals } from '../audio/aiHelpers';
import { extractMelodyFromAcapella } from '../audio/yin';
import { formatTime, uid } from '../utils/music';
import { M3ELoadingIndicator, MorphPlayButton, WavyProgressBar } from './ExpressiveShapes';
import { AssetDownloadBanner } from './AssetDownloadBanner';
import { cadenceShareFile, isAndroidApp } from '../platform/cadenceBridge';

interface AcapellaLabViewProps {
  outputDeviceId: string;
  pitchEngine: 'fcpe' | 'swiftf0';
  onAddToLibrary: (song: SongRecord) => Promise<void>;
}

interface LabOutput {
  jobId: string;
  title: string;
  artist: string;
  durationSec: number;
  fullPath: string;
  vocalsPath: string;
  instPath?: string;
  vocalsUrl: string;
  instUrl?: string;
  fullUrl: string;
  guideSource: SongRecord['guideSource'];
  phaseMeta?: SongRecord['phaseMeta'];
  coverUrl?: string;
  coverDataUrl?: string;
}

export const AcapellaLabView: React.FC<AcapellaLabViewProps> = ({
  outputDeviceId,
  pitchEngine,
  onAddToLibrary,
}) => {
  const mobile = isAndroidApp();
  const [sourceMode, setSourceMode] = useState<'youtube' | 'local'>('youtube');
  const [engineMode, setEngineMode] = useState<'ai' | 'phase' | 'hybrid'>('ai');

  // YouTube source state
  const [ytInput, setYtInput] = useState('');
  const [ytSearching, setYtSearching] = useState(false);
  const [ytCandidates, setYtCandidates] = useState<YtCandidate[]>([]);
  const [pickedYt, setPickedYt] = useState<YtCandidate | null>(null);
  const [ytCover, setYtCover] = useState<string | undefined>();
  const [ytTitle, setYtTitle] = useState('');
  const [ytArtist, setYtArtist] = useState('');

  // Local file source state
  const [localFullPath, setLocalFullPath] = useState<string | null>(null);
  const [localInstPath, setLocalInstPath] = useState<string | null>(null);
  const [localTitle, setLocalTitle] = useState('');
  const [localArtist, setLocalArtist] = useState('');
  const [localCover, setLocalCover] = useState<string | undefined>();
  const [highPass, setHighPass] = useState(true);

  // Processing state
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [pct, setPct] = useState(0);
  const [error, setError] = useState('');

  // Output preview player state
  const [output, setOutput] = useState<LabOutput | null>(null);
  const [previewStem, setPreviewStem] = useState<'vocals' | 'inst' | 'full'>('vocals');
  const [playing, setPlaying] = useState(false);
  const [currSec, setCurrSec] = useState(0);
  const [durSec, setDurSec] = useState(0);
  const [savedNotice, setSavedNotice] = useState('');
  const [sendingToLib, setSendingToLib] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const isDirectYtUrl = /^https?:\/\/(www\.|music\.)?(youtube\.com|youtu\.be)\//i.test(ytInput.trim());

  // Clean up audio preview element on unmount + listen to live YouTube download progress
  useEffect(() => {
    const onYtProg = (evt: Event) => {
      const d = (evt as CustomEvent<{ pct?: number; stage?: string }>).detail;
      if (!d) return;
      if (typeof d.pct === 'number') setPct((p) => Math.max(p, Math.min(25, Math.round(d.pct! * 0.25))));
      if (d.stage) setStatusMsg(d.stage);
    };
    window.addEventListener('cadence:yt-progress', onYtProg);
    return () => {
      window.removeEventListener('cadence:yt-progress', onYtProg);
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!output) return;
    const url =
      previewStem === 'vocals'
        ? output.vocalsUrl
        : previewStem === 'inst' && output.instUrl
          ? output.instUrl
          : output.fullUrl;

    const wasPlaying = playing;
    const resumeAt = currSec;

    if (audioRef.current) {
      audioRef.current.pause();
    }
    const el = new Audio(url);
    const elAny = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof elAny.setSinkId === 'function') {
      elAny.setSinkId(!outputDeviceId || outputDeviceId === 'default' ? '' : outputDeviceId).catch(() => {});
    }
    el.onloadedmetadata = () => {
      setDurSec(el.duration || output.durationSec);
      if (resumeAt > 0 && resumeAt < (el.duration || output.durationSec)) {
        el.currentTime = resumeAt;
      }
      if (wasPlaying) el.play().catch(() => {});
    };
    el.ontimeupdate = () => setCurrSec(el.currentTime);
    el.onended = () => {
      setPlaying(false);
      setCurrSec(0);
    };
    audioRef.current = el;
  }, [output, previewStem, outputDeviceId]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.play().then(() => setPlaying(true)).catch(() => {});
    }
  };

  const handleSeek = (sec: number) => {
    if (audioRef.current) audioRef.current.currentTime = sec;
    setCurrSec(sec);
  };

  const handleYtSearch = async () => {
    if (!ytInput.trim() || isDirectYtUrl) return;
    setYtSearching(true);
    setError('');
    setYtCandidates([]);
    setPickedYt(null);
    try {
      const res = await window.cadence.autoSearch.search(ytInput.trim());
      setYtCandidates(res.fullCandidates);
      setPickedYt(res.fullCandidates[0] || null);
      setYtTitle(res.canonical.title || ytInput.trim());
      setYtArtist(res.canonical.artist || '');
      setYtCover(res.canonical.coverUrl || res.fullCandidates[0]?.thumbnail);
    } catch (e: any) {
      setError(String(e?.message || 'YouTube search failed.').replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, ''));
    } finally {
      setYtSearching(false);
    }
  };

  const pickLocal = async (role: 'full' | 'inst') => {
    const fp = await window.cadence.files.pickAudioFile(
      role === 'full' ? 'Select Song Audio (MP3, WAV, FLAC, M4A, OGG)' : 'Select Instrumental Track'
    );
    if (!fp) return;
    if (role === 'full') {
      setLocalFullPath(fp);
      const meta = await window.cadence.files.extractMetadata(fp);
      setLocalTitle(meta.title);
      setLocalArtist(meta.artist);
      setLocalCover(meta.coverDataUrl);
    } else {
      setLocalInstPath(fp);
    }
  };

  const handleMakeAcapella = async () => {
    setError('');
    setSavedNotice('');
    setOutput(null);
    setPlaying(false);
    setCurrSec(0);
    audioRef.current?.pause();

    const jobId = `lab_${uid('stem')}`;
    let effectiveEngine = engineMode;
    if (sourceMode === 'youtube' && effectiveEngine !== 'ai') {
      effectiveEngine = 'ai';
    }
    if (sourceMode === 'local' && !localInstPath && effectiveEngine !== 'ai') {
      setError('Pick an Instrumental file for Phase Invert / Hybrid mode — or switch engine to AI Vocals (Kim_Vocal_2).');
      return;
    }

    setBusy(true);
    try {
      let fullPath: string;
      let instSrcPath: string | undefined;
      let title = 'Extracted Track';
      let artist = 'Acapella Lab';
      let coverUrl: string | undefined;
      let coverDataUrl: string | undefined;

      if (sourceMode === 'youtube') {
        const targetUrl = isDirectYtUrl ? ytInput.trim() : pickedYt?.url;
        if (!targetUrl) {
          throw new Error('Paste a YouTube URL or search and pick a song first.');
        }
        setStatusMsg(mobile ? 'Downloading audio from YouTube…' : 'Downloading audio via yt-dlp…');
        setPct(8);
        fullPath = await window.cadence.autoSearch.downloadYt(jobId, targetUrl, 'full');
        title = ytTitle || pickedYt?.title || 'YouTube Track';
        artist = ytArtist || pickedYt?.channel || 'YouTube';
        coverUrl = ytCover || pickedYt?.thumbnail;
      } else {
        if (!localFullPath) throw new Error('Pick a local audio file first.');
        setStatusMsg('Copying audio to workspace…');
        setPct(8);
        fullPath = await window.cadence.files.importAudioToLibrary(jobId, localFullPath, 'full');
        if (localInstPath) {
          instSrcPath = await window.cadence.files.importAudioToLibrary(jobId, localInstPath, 'inst');
        }
        title = localTitle || 'Local Track';
        artist = localArtist || 'Local Audio';
        coverDataUrl = localCover;
      }

      setStatusMsg('Decoding audio waveform…');
      setPct(22);
      const fullUrl = await window.cadence.files.getMediaUrl(fullPath);
      const fullBuf = await audioEngine.decodeFromMediaUrl(fullUrl);
      const durationSec = Math.round(fullBuf.duration);

      let vocalsPath: string;
      let instOutPath: string | undefined;
      let guideSource: SongRecord['guideSource'] = 'ai-mdx';
      let phaseMeta: SongRecord['phaseMeta'];

      if (effectiveEngine === 'phase' && instSrcPath) {
        const iUrl = await window.cadence.files.getMediaUrl(instSrcPath);
        const instBuf = await audioEngine.decodeFromMediaUrl(iUrl);
        const inv = await runSmartPhaseInversion(fullBuf, instBuf, {
          highPassHz: highPass ? 75 : 0,
          useSpectralMatch: true,
          mode: 'full-minus-inst',
          onProgress: (msg, p) => {
            setStatusMsg(`H(f) Phase Inversion: ${msg}`);
            setPct(25 + Math.round(p * 0.68));
          },
        });
        vocalsPath = await window.cadence.files.saveWavBuffer(jobId, 'acapella_phase_hf.wav', inv.wavBuffer);
        instOutPath = instSrcPath;
        guideSource = 'phase-inversion';
        phaseMeta = inv.meta;
      } else if (effectiveEngine === 'hybrid' && instSrcPath) {
        const iUrl = await window.cadence.files.getMediaUrl(instSrcPath);
        const instBuf = await audioEngine.decodeFromMediaUrl(iUrl);
        const inv = await runSmartPhaseInversion(fullBuf, instBuf, {
          highPassHz: highPass ? 75 : 0,
          useSpectralMatch: true,
          mode: 'full-minus-inst',
          onProgress: (msg, p) => {
            setStatusMsg(`Step 1/2 · H(f) Phase Inversion: ${msg}`);
            setPct(22 + Math.round(p * 0.2));
          },
        });
        setStatusMsg('Step 2/2 · Running Kim_Vocal_2 AI mask on residual…');
        const sep = await runMdxCleanVocals(inv.audioBuffer, (p, stage) => {
          setStatusMsg(`Step 2/2 · ${stage}`);
          setPct(44 + Math.round(p * 0.52));
        });
        vocalsPath = await window.cadence.files.saveWavBuffer(jobId, 'acapella_hybrid_mdx.wav', sep.wavBuffer);
        instOutPath = instSrcPath;
        guideSource = 'hybrid-mdx';
        phaseMeta = inv.meta;
      } else {
        setStatusMsg(mobile ? 'Extracting vocals (Fast Center-Cancel DSP)…' : 'Separating vocals & instrumental (Kim_Vocal_2 AI)…');
        const sep = await runMdxCleanVocals(fullBuf, (p, stage) => {
          setStatusMsg(stage);
          setPct(26 + Math.round(p * 0.7));
        });
        vocalsPath = await window.cadence.files.saveWavBuffer(jobId, 'acapella_kim_vocal_2.wav', sep.wavBuffer);
        if (sep.instWavBuffer) {
          instOutPath = await window.cadence.files.saveWavBuffer(jobId, 'instrumental_kim_vocal_2.wav', sep.instWavBuffer);
        }
        guideSource = 'ai-mdx';
      }

      const [vocalsUrl, instUrl] = await Promise.all([
        window.cadence.files.getMediaUrl(vocalsPath),
        instOutPath ? window.cadence.files.getMediaUrl(instOutPath) : Promise.resolve(undefined),
      ]);

      setPct(100);
      setStatusMsg('Done!');
      setPreviewStem('vocals');
      setDurSec(durationSec);
      setOutput({
        jobId,
        title,
        artist,
        durationSec,
        fullPath,
        vocalsPath,
        instPath: instOutPath,
        vocalsUrl,
        instUrl,
        fullUrl,
        guideSource,
        phaseMeta,
        coverUrl,
        coverDataUrl,
      });
    } catch (e: any) {
      setError(
        String(e?.message || 'Failed to create acapella.').replace(
          /^Error invoking remote method '[^']+':\s*(Error:\s*)?/i,
          ''
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (stem: 'vocals' | 'inst') => {
    if (!output) return;
    const src = stem === 'vocals' ? output.vocalsPath : output.instPath;
    if (!src) return;
    const safeTitle = `${output.artist} - ${output.title}`.replace(/[\\/:*?"<>|]/g, '_').trim();
    const defaultName = `${safeTitle} (${stem === 'vocals' ? 'Acapella' : 'Instrumental'}).wav`;
    const saved = await window.cadence.files.saveFileAs(src, defaultName);
    if (saved) setSavedNotice(`Exported to ${saved}`);
  };

  const handleSendToLibrary = async () => {
    if (!output || sendingToLib) return;
    setSendingToLib(true);
    try {
      const vBuf = await audioEngine.decodeFromMediaUrl(output.vocalsUrl);
      let iBuf: AudioBuffer | null = null;
      if (output.instUrl) iBuf = await audioEngine.decodeFromMediaUrl(output.instUrl);
      const extracted = await extractMelodyFromAcapella(vBuf, undefined, {
        engine: mobile ? 'swiftf0' : pitchEngine,
        instBuffer: iBuf,
        instOffsetMs: output.phaseMeta?.offsetMs ?? 0,
      });
      const now = Date.now();
      const song: SongRecord = {
        id: output.jobId,
        title: output.title,
        artist: output.artist,
        durationSec: output.durationSec,
        coverUrl: output.coverUrl,
        coverDataUrl: output.coverDataUrl,
        createdAt: now,
        updatedAt: now,
        fullAudioPath: output.fullPath,
        instAudioPath: output.instPath,
        guideAudioPath: output.vocalsPath,
        instOffsetMs: output.phaseMeta?.offsetMs ?? 0,
        guideSource: output.guideSource,
        phaseMeta: output.phaseMeta,
        referencePitch: extracted.pitch,
        noteBlocks: extracted.notes,
        noteSource: extracted.engine,
        practiceCount: 0,
      };
      await onAddToLibrary(song);
    } catch (e: any) {
      setError(e?.message || 'Could not add song to library.');
    } finally {
      setSendingToLib(false);
    }
  };

  return (
    <div className="scroll-area" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 14 }}>
        <div>
          <span className="chip primary" style={{ marginBottom: 10 }}>
            <AudioWaveform size={12} /> Local Stem Studio
          </span>
          <h1 style={{ margin: 0, fontSize: 34, fontWeight: 800, letterSpacing: '-0.03em' }}>
            Acapella Maker
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--md-on-surface-variant)', maxWidth: 640 }}>
            {mobile ? (
              <>Pull vocal &amp; instrumental stems from YouTube or local audio using <strong>Spectral H(f)</strong> and <strong>Fast Center-Cancel DSP</strong>.</>
            ) : (
              <>Pull clean vocal &amp; instrumental stems from any YouTube video or local MP3/WAV/FLAC using <strong>yt-dlp</strong>, <strong>Spectral H(f)</strong>, and local <strong>Kim_Vocal_2 AI</strong>.</>
            )}
          </p>
        </div>

        <div className="connected-group">
          <button
            className={`connected-btn ${sourceMode === 'youtube' ? 'active' : ''}`}
            onClick={() => {
              setSourceMode('youtube');
              if (engineMode !== 'ai') setEngineMode('ai');
            }}
          >
            <Youtube size={14} style={{ marginRight: 6, verticalAlign: -2 }} /> {mobile ? 'YouTube' : 'YouTube / yt-dlp'}
          </button>
          <button
            className={`connected-btn ${sourceMode === 'local' ? 'active' : ''}`}
            onClick={() => setSourceMode('local')}
          >
            <Upload size={14} style={{ marginRight: 6, verticalAlign: -2 }} /> Local File
          </button>
        </div>
      </div>

      {/* Input & Engine Card */}
      <AssetDownloadBanner ids={['ytdlp', 'mdx']} />
      <div className="expressive-card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {sourceMode === 'youtube' ? (
          <>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="m3-input"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Paste a YouTube URL or song name…"
                value={ytInput}
                disabled={busy}
                onChange={(e) => setYtInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !isDirectYtUrl && handleYtSearch()}
              />
              {!isDirectYtUrl && (
                <button className="btn-tonal" style={{ flexShrink: 0 }} disabled={ytSearching || busy} onClick={handleYtSearch}>
                  <Search size={16} /> {ytSearching ? '…' : 'Search'}
                </button>
              )}
            </div>

            {isDirectYtUrl && (
              <div className="chip hit" style={{ alignSelf: 'flex-start' }}>
                <CheckCircle2 size={12} /> Direct YouTube URL detected — ready to download &amp; extract!
              </div>
            )}

            {ytCandidates.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 250px), 1fr))', gap: 10 }}>
                {ytCandidates.map((c) => {
                  const active = pickedYt?.id === c.id;
                  return (
                    <button
                      key={c.id}
                      disabled={busy}
                      onClick={() => {
                        setPickedYt(c);
                        setYtCover((prev) => prev || c.thumbnail);
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 16,
                        cursor: 'pointer',
                        overflow: 'hidden',
                        border: active ? '2px solid var(--md-primary)' : '1px solid var(--md-glass-border)',
                        background: active ? 'var(--md-primary-soft)' : 'rgba(255,255,255,0.03)',
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 700, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
                        <span className="tabular" style={{ opacity: 0.75, flexShrink: 0 }}>{formatTime(c.durationSec)}</span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>{c.channel}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="grid-2">
            <button
              className="expressive-card"
              disabled={busy}
              onClick={() => pickLocal('full')}
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                padding: 18,
                borderColor: localFullPath ? 'var(--pitch-hit)' : 'var(--md-glass-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14 }}>
                {localFullPath ? <CheckCircle2 size={17} color="var(--pitch-hit)" /> : <Upload size={17} color="var(--md-primary)" />}
                Full Song (Required)
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 6, wordBreak: 'break-all' }}>
                {localFullPath ? localFullPath.split(/[\\/]/).pop() : 'Click to pick MP3, WAV, FLAC, M4A, OGG, WebM'}
              </div>
            </button>

            <button
              className="expressive-card"
              disabled={busy}
              onClick={() => pickLocal('inst')}
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                padding: 18,
                borderColor: localInstPath ? 'var(--pitch-hit)' : 'var(--md-glass-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 14 }}>
                {localInstPath ? <CheckCircle2 size={17} color="var(--pitch-hit)" /> : <Waves size={17} color="var(--md-tertiary)" />}
                Instrumental (Optional — enables Phase / Hybrid)
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', marginTop: 6, wordBreak: 'break-all' }}>
                {localInstPath ? localInstPath.split(/[\\/]/).pop() : isAndroidApp() ? 'Leave empty to use Fast Center-Cancel DSP' : 'Leave empty to run Kim_Vocal_2 AI separation'}
              </div>
            </button>
          </div>
        )}

        {/* Engine Selection Row */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--md-on-surface-variant)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Engine
            </span>
            <div className="connected-group">
              <button
                className={`connected-btn ${engineMode === 'ai' ? 'active' : ''}`}
                onClick={() => setEngineMode('ai')}
                title={isAndroidApp() ? 'Fast Mid/Side Center-Cancel DSP — instant & battery-safe on phone' : 'Kim_Vocal_2.onnx — works on any single song/video, outputs vocals + instrumental'}
              >
                {isAndroidApp() ? 'Fast Center-Cancel' : 'AI Vocals (Kim_Vocal_2)'}
              </button>
              <button
                className={`connected-btn ${engineMode === 'phase' ? 'active' : ''}`}
                disabled={sourceMode === 'youtube' || !localInstPath}
                onClick={() => setEngineMode('phase')}
                style={{ opacity: sourceMode === 'youtube' || !localInstPath ? 0.4 : 1 }}
                title="Spectral H(f) phase inversion — instant (~1–2s) when you provide both Full + Instrumental"
              >
                Phase Invert H(f)
              </button>
              <button
                className={`connected-btn ${engineMode === 'hybrid' ? 'active' : ''}`}
                disabled={sourceMode === 'youtube' || !localInstPath}
                onClick={() => setEngineMode('hybrid')}
                style={{ opacity: sourceMode === 'youtube' || !localInstPath ? 0.4 : 1 }}
                title={mobile ? 'H(f) phase inversion followed by Center-Cancel residual cleanup' : 'Highest purity: runs Kim_Vocal_2 AI mask on top of H(f) phase inversion residual'}
              >
                {mobile ? 'Hybrid (H(f)+CC)' : 'Hybrid (H(f) + AI)'}
              </button>
            </div>
          </div>

          {(engineMode === 'phase' || engineMode === 'hybrid') && (
            <button
              className={`btn-glass ${highPass ? 'active' : ''}`}
              style={{ fontSize: 12, padding: '7px 14px' }}
              onClick={() => setHighPass((v) => !v)}
            >
              75 Hz HPF: {highPass ? 'ON' : 'OFF'}
            </button>
          )}
        </div>

        {error && <div className="chip miss" style={{ padding: '10px 14px', fontSize: 12 }}>{error}</div>}

        {busy && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '14px 18px', borderRadius: 22, background: 'var(--md-primary-soft)' }}>
            <M3ELoadingIndicator size={40} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{statusMsg}</div>
              <div style={{ height: 7, marginTop: 8, borderRadius: 99, background: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: 'var(--md-primary)', transition: 'width 0.25s ease' }} />
              </div>
            </div>
            <span className="tabular" style={{ fontSize: 14, fontWeight: 800, color: 'var(--md-primary)' }}>{pct}%</span>
          </div>
        )}

        <button
          className="btn-primary"
          style={{ alignSelf: 'flex-start', padding: '13px 28px', fontSize: 15 }}
          disabled={
            busy ||
            (sourceMode === 'youtube' ? !isDirectYtUrl && !pickedYt : !localFullPath)
          }
          onClick={handleMakeAcapella}
        >
          <Wand2 size={18} />
          {busy ? 'Extracting Stems…' : 'Create Acapella'}
        </button>
      </div>

      {/* Stem Preview & Export Card */}
      {output && (
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 320, damping: 26 }}
          className="expressive-card glass-strong"
          style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 18 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              {(output.coverDataUrl || output.coverUrl) && (
                <img
                  src={output.coverDataUrl || output.coverUrl}
                  alt={output.title}
                  style={{ width: 56, height: 56, borderRadius: 16, objectFit: 'cover' }}
                />
              )}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>{output.title}</h3>
                  <span className="chip hit">
                    <Sparkles size={11} />
                    {output.guideSource === 'hybrid-mdx'
                      ? (mobile ? 'Hybrid CC' : 'Hybrid MDX')
                      : output.guideSource === 'phase-inversion'
                        ? `Null ${output.phaseMeta?.nullQuality ?? 0}%`
                        : (mobile ? 'Center-Cancel' : 'Kim_Vocal_2 AI')}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
                  {output.artist} · <span className="tabular">{formatTime(output.durationSec)}</span>
                </div>
              </div>
            </div>

            <div className="connected-group">
              <button className={`connected-btn ${previewStem === 'vocals' ? 'active' : ''}`} onClick={() => setPreviewStem('vocals')}>
                Acapella
              </button>
              {output.instUrl && (
                <button className={`connected-btn ${previewStem === 'inst' ? 'active' : ''}`} onClick={() => setPreviewStem('inst')}>
                  Instrumental
                </button>
              )}
              <button className={`connected-btn ${previewStem === 'full' ? 'active' : ''}`} onClick={() => setPreviewStem('full')}>
                Original
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <MorphPlayButton isPlaying={playing} onClick={togglePlay} size={52} />
            <span className="tabular" style={{ fontSize: 12, minWidth: 38, color: 'var(--md-on-surface-variant)' }}>
              {formatTime(currSec)}
            </span>
            <WavyProgressBar
              currentSec={currSec}
              durationSec={durSec || output.durationSec}
              isPlaying={playing}
              onSeek={handleSeek}
            />
            <span className="tabular" style={{ fontSize: 12, minWidth: 38, textAlign: 'right', color: 'var(--md-on-surface-variant)' }}>
              {formatTime(durSec || output.durationSec)}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn-primary" onClick={() => handleExport('vocals')}>
              <Download size={16} /> Export Acapella (.wav)
            </button>
            {output.instPath && (
              <button className="btn-tonal" onClick={() => handleExport('inst')}>
                <Download size={16} /> Export Instrumental (.wav)
              </button>
            )}
            <button
              className="btn-glass"
              onClick={() =>
                mobile
                  ? cadenceShareFile(output.vocalsPath, 'audio/wav', `${output.title} (Acapella)`)
                  : window.cadence.files.showInFolder(output.vocalsPath)
              }
            >
              <FolderOpen size={16} /> {mobile ? 'Share Stem' : 'Show in Folder'}
            </button>
            <button className="btn-glass" disabled={sendingToLib} onClick={handleSendToLibrary}>
              <PlayCircle size={16} color="var(--md-primary)" />
              {sendingToLib ? 'Analyzing Pitch…' : 'Add to Library & Sing'}
            </button>
          </div>

          {savedNotice && <div className="chip hit" style={{ alignSelf: 'flex-start' }}>{savedNotice}</div>}
        </motion.div>
      )}
    </div>
  );
};
