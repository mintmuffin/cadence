import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AppSettings, LineScore, LyricDoc, PracticeSession, SongRecord, UpdaterStatus } from './types';
import { Download, RotateCcw, Sparkles, X } from 'lucide-react';
import { TitleBar } from './components/TitleBar';
import { SidebarRail, NavTab } from './components/SidebarRail';
import { PracticeStage } from './components/PracticeStage';
import { LibraryView } from './components/LibraryView';
import { AcapellaLabView } from './components/AcapellaLabView';
import { WarmupView } from './components/WarmupView';
import { GuidesView } from './components/GuidesView';
import { SettingsView } from './components/SettingsView';
import { LyricsModal } from './components/LyricsModal';
import { AutoSearchModal } from './components/AutoSearchModal';
import { SyncLabModal } from './components/SyncLabModal';
import { MicWizardModal } from './components/MicWizardModal';
import { ReportModal } from './components/ReportModal';
import { LiveTrailPoint } from './components/PitchRibbon';
import { audioEngine } from './audio/audioEngine';
import { DEMO_SONG_ID, getDemoSongRecord, renderDemoBuffers } from './audio/demoTrack';
import { extractMelodyFromAcapella } from './audio/yin';
import { alignNotesToLyrics } from './audio/alignNotesToLyrics';
import { applyPaletteToRoot, buildM3EPalette, extractSeedColorFromImage } from './theme/m3eTheme';
import { getTargetMidiAtTime, signedCentError, uid } from './utils/music';
import {
  cadenceConsumePendingShare,
  cadenceCopyContentUriToImport,
  cadenceSetKeepScreenOn,
  isAndroidApp,
} from './platform/cadenceBridge';

interface SampleAcc {
  songTimeMs: number;
  centErr: number;
  inTune: boolean;
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<NavTab>('stage');
  const [visitedTabs, setVisitedTabs] = useState<Record<NavTab, boolean>>({
    stage: true,
    library: false,
    acapella: false,
    warmup: false,
    guides: false,
    settings: false,
  });
  const [themeKey, setThemeKey] = useState('dark-balanced');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [songs, setSongs] = useState<SongRecord[]>([]);
  const [activeSongId, setActiveSongId] = useState<string>(DEMO_SONG_ID);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [sharedAudioPath, setSharedAudioPath] = useState<string | null>(null);
  const [sharedSearchQuery, setSharedSearchQuery] = useState<string>('');
  const [appToast, setAppToast] = useState<string | null>(null);
  const [showAutoSearch, setShowAutoSearch] = useState(false);
  const [lyricsModalSong, setLyricsModalSong] = useState<SongRecord | null>(null);
  const [syncLabSong, setSyncLabSong] = useState<SongRecord | null>(null);
  const [audioReloadTick, setAudioReloadTick] = useState(0);
  const [upgradingPitch, setUpgradingPitch] = useState(false);
  const [showMicWizard, setShowMicWizard] = useState(false);
  const [reportSession, setReportSession] = useState<PracticeSession | null>(null);
  const [updaterStatus, setUpdaterStatus] = useState<UpdaterStatus | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(25);
  const [transpose, setTranspose] = useState(0);
  const [speed, setSpeed] = useState(1.0);
  const [instMix, setInstMix] = useState(0.9);
  const [guideMix, setGuideMix] = useState(0.35);
  const [synthMix, setSynthMix] = useState(0.2);
  const [soloMode, setSoloMode] = useState<'mix' | 'full' | 'inst' | 'guide'>('mix');
  const [loopRange, setLoopRange] = useState<{ startSec: number; endSec: number } | null>(null);

  // Live mic & scoring state
  const [micActive, setMicActive] = useState(false);
  const [recording, setRecording] = useState(false);
  const [liveFreq, setLiveFreq] = useState(0);
  const [liveMidi, setLiveMidi] = useState(0);
  const [liveConfidence, setLiveConfidence] = useState(0);
  const [liveRms, setLiveRms] = useState(0);
  const [liveCentError, setLiveCentError] = useState<number | null>(null);
  const [liveTrail, setLiveTrail] = useState<LiveTrailPoint[]>([]);
  const [liveScore, setLiveScore] = useState(0);

  const activeSongRef = useRef<SongRecord | null>(null);
  const settingsRef = useRef<AppSettings | null>(null);
  const transposeRef = useRef(0);
  const tabRef = useRef<NavTab>('stage');
  const showMicWizardRef = useRef(false);
  const syncLabOpenRef = useRef(false);
  const samplesRef = useRef<SampleAcc[]>([]);
  const inTuneCountRef = useRef(0);
  const liveTrailRef = useRef<LiveTrailPoint[]>([]);
  const lastPitchUiEmitRef = useRef(0);
  const lastRecordingPathRef = useRef<string | undefined>(undefined);

  const activeSong = songs.find((s) => s.id === activeSongId) || songs[0] || null;
  activeSongRef.current = activeSong;
  settingsRef.current = settings;
  transposeRef.current = transpose;
  tabRef.current = tab;
  showMicWizardRef.current = showMicWizard;
  syncLabOpenRef.current = Boolean(syncLabSong);

  const switchTab = useCallback((next: NavTab) => {
    setTab(next);
    setVisitedTabs((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
  }, []);

  // Initial load: settings + library + built-in demo song
  useEffect(() => {
    const boot = async () => {
      const [loadedSettings, loadedSongs] = await Promise.all([
        window.cadence.library.getSettings(),
        window.cadence.library.listSongs(),
      ]);
      setSettings(loadedSettings);
      setInstMix(loadedSettings.defaultInstMix);
      setGuideMix(loadedSettings.defaultGuideMix);
      setSynthMix(loadedSettings.defaultSynthGuideMix);
      audioEngine.setOutputDevice(loadedSettings.outputDeviceId || 'default').catch(() => {});

      const demo = getDemoSongRecord();
      const merged = [demo, ...loadedSongs.filter((s) => s.id !== DEMO_SONG_ID)];
      setSongs(merged);
      setActiveSongId(loadedSongs[0]?.id || DEMO_SONG_ID);
    };
    boot();

    window.cadence.updater.getStatus().then(setUpdaterStatus).catch(() => {});
    const offUpdater = window.cadence.updater.onStatus((status) => {
      setUpdaterStatus(status);
      if (status.status === 'available' || status.status === 'ready') {
        setUpdateDismissed(false);
      }
    });
    return () => {
      offUpdater();
    };
  }, []);

  // Apply Material 3 Expressive dynamic theme palette & graphics quality tier
  useEffect(() => {
    if (!settings) return;
    const gfx = settings.graphicsQuality || (isAndroidApp() ? 'performance' : 'balanced');
    document.documentElement.setAttribute('data-graphics', gfx);

    const isDark =
      settings.themeMode === 'dark' ||
      (settings.themeMode === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);

    const applySeed = (hex: string) => {
      const vars = buildM3EPalette(hex, isDark);
      applyPaletteToRoot(vars, isDark);
      setThemeKey(`${isDark ? 'd' : 'l'}-${gfx}-${hex}`);
    };

    const cover = activeSong?.coverDataUrl || activeSong?.coverUrl;
    if (settings.dynamicArtColor && cover) {
      extractSeedColorFromImage(cover, settings.fallbackSeedColor).then(applySeed);
    } else {
      applySeed(activeSong?.seedColor || settings.fallbackSeedColor);
    }
  }, [settings?.themeMode, settings?.graphicsQuality, settings?.fallbackSeedColor, settings?.dynamicArtColor, activeSong?.id, activeSong?.coverDataUrl, activeSong?.coverUrl]);

  // Load audio buffers whenever active song changes
  useEffect(() => {
    if (!activeSong) return;
    let cancelled = false;

    const load = async () => {
      setIsPlaying(false);
      setCurrentTimeSec(0);
      setLoopRange(null);
      audioEngine.setLoopRange(null);
      setLiveTrail([]);
      liveTrailRef.current = [];
      samplesRef.current = [];
      inTuneCountRef.current = 0;
      setLiveScore(0);

      if (activeSong.isDemo) {
        const bufs = await renderDemoBuffers();
        if (cancelled) return;
        audioEngine.loadBuffers({
          inst: bufs.inst,
          guide: bufs.guide,
          noteBlocks: activeSong.noteBlocks,
          refPitch: activeSong.referencePitch,
          preferContinuousSynth: false,
        });
        setDurationSec(audioEngine.getDurationSec());
      } else {
        let inst: AudioBuffer | null = null;
        let guide: AudioBuffer | null = null;
        let full: AudioBuffer | null = null;

        if (activeSong.instAudioPath) {
          inst = await audioEngine.decodeFromMediaUrl(await window.cadence.files.getMediaUrl(activeSong.instAudioPath));
        }
        if (activeSong.guideAudioPath) {
          const baseUrl = await window.cadence.files.getMediaUrl(activeSong.guideAudioPath);
          guide = await audioEngine.decodeFromMediaUrl(`${baseUrl}${baseUrl.includes('?') ? '&' : '?'}v=${audioReloadTick}`);
        }
        if (activeSong.fullAudioPath) {
          full = await audioEngine.decodeFromMediaUrl(await window.cadence.files.getMediaUrl(activeSong.fullAudioPath));
        }
        if (cancelled) return;
        audioEngine.loadBuffers({
          inst,
          guide,
          full,
          noteBlocks: activeSong.noteBlocks,
          refPitch: activeSong.referencePitch,
          preferContinuousSynth:
            (settings?.synthGuideMode !== 'notes') &&
            (activeSong.noteSource === 'fcpe' || activeSong.noteSource === 'swiftf0' || activeSong.noteSource === 'yin-extract'),
        });
        setDurationSec(audioEngine.getDurationSec() || activeSong.durationSec);
      }

      audioEngine.setInstOffsetMs(activeSong.instOffsetMs ?? activeSong.phaseMeta?.offsetMs ?? 0, false);
      audioEngine.setMix(instMix, guideMix, synthMix, soloMode);
      audioEngine.setTranspose(transpose);
      audioEngine.setPlaybackRate(speed);
    };

    load().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeSong?.id, activeSong?.guideAudioPath, audioReloadTick]);

  // Keep guides synced cleanly when UltraStar / MIDI / FCPE / SwiftF0 / YIN notes update
  useEffect(() => {
    if (activeSong) {
      const continuous =
        (settings?.synthGuideMode !== 'notes') &&
        (activeSong.noteSource === 'fcpe' || activeSong.noteSource === 'swiftf0' || activeSong.noteSource === 'yin-extract');
      audioEngine.setGuides(activeSong.noteBlocks, activeSong.referencePitch, continuous);
    }
  }, [activeSong?.noteBlocks, activeSong?.referencePitch, activeSong?.noteSource, settings?.synthGuideMode]);

  // Auto-romanize Japanese lyrics locally if enabled and missing (works on existing saved songs too!)
  useEffect(() => {
    if (!settings || settings.autoRomanizeJapanese === false || !activeSong?.lyrics?.lines?.length) return;
    const lines = activeSong.lyrics.lines;
    const hasKana = lines.some((l) => /[\u3040-\u309f\u30a0-\u30ff]/.test(l.text));
    if (!hasKana) return;
    const alreadyDone = lines.some((l) => Boolean(l.romanization));
    if (alreadyDone) return;

    let cancelled = false;
    window.cadence.lyrics
      .romanizeLines(lines, settings.romanizeStyle || 'singable')
      .then((romLines) => {
        if (cancelled) return;
        const added = romLines.some((l) => Boolean(l.romanization));
        if (!added) return;
        const updated: SongRecord = {
          ...activeSong,
          lyrics: { ...activeSong.lyrics!, lines: romLines },
          updatedAt: Date.now(),
        };
        handleSaveSong(updated);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeSong?.id, activeSong?.lyrics?.fetchedAt, settings?.autoRomanizeJapanese]);

  // Build practice report
  const buildSessionReport = useCallback(async (save: boolean): Promise<PracticeSession | null> => {
    const song = activeSongRef.current;
    const cfg = settingsRef.current;
    if (!song) return null;
    const acc = samplesRef.current;

    const total = acc.length;
    const hits = acc.filter((a) => a.inTune).length;
    const pitchScore = total > 0 ? Math.min(100, (hits / total) * 100) : 0;
    const avgCentBias = total > 0 ? acc.reduce((s, a) => s + a.centErr, 0) / total : 0;

    // Stability: inverse variance of error deltas
    let jitter = 0;
    for (let i = 1; i < acc.length; i++) {
      jitter += Math.abs(acc[i].centErr - acc[i - 1].centErr);
    }
    const avgJitter = acc.length > 1 ? jitter / (acc.length - 1) : 0;
    const stabilityScore = total > 0 ? Math.max(0, Math.min(100, 100 - avgJitter * 0.9)) : 0;
    const timingScore = total > 0 ? Math.max(0, Math.min(100, 72 + pitchScore * 0.28)) : 0;
    const overallScore = pitchScore * 0.62 + stabilityScore * 0.2 + timingScore * 0.18;

    const lines = song.lyrics?.lines || [];
    const offsetMs = song.lyrics?.offsetMs || 0;
    const lineScores: LineScore[] = lines
      .map((l) => {
        const ls = l.startMs + offsetMs;
        const le = l.endMs + offsetMs;
        const inLine = acc.filter((a) => a.songTimeMs >= ls && a.songTimeMs <= le);
        if (inLine.length < 3) return null;
        const hitR = inLine.filter((a) => a.inTune).length / inLine.length;
        const avgErr = inLine.reduce((s, a) => s + a.centErr, 0) / inLine.length;
        return {
          lineId: l.id,
          text: l.text,
          startMs: ls,
          endMs: le,
          accuracy: Math.round(hitR * 100),
          avgCentError: Math.round(avgErr),
          hitRatio: hitR,
        };
      })
      .filter((x): x is LineScore => x !== null);

    const session: PracticeSession = {
      id: uid('sess'),
      songId: song.id,
      timestamp: Date.now(),
      overallScore,
      pitchScore,
      timingScore,
      stabilityScore,
      avgCentBias,
      transposeSemitones: transposeRef.current,
      octaveFold: cfg?.mic.octaveFold ?? true,
      lineScores,
      recordingPath: lastRecordingPathRef.current,
    };

    if (save && total >= 8) {
      await window.cadence.library.saveSession(session);
    }
    return session;
  }, []);

  // Wire audio engine pitch & ended callbacks (throttled ~12 Hz to React; mutable ref feeds 60fps Canvas!)
  useEffect(() => {
    audioEngine.onPitch = (evt) => {
      const song = activeSongRef.current;
      const cfg = settingsRef.current;
      if (!cfg) return;

      const target =
        evt.midi > 0
          ? getTargetMidiAtTime(
              evt.songTimeMs,
              song?.noteBlocks,
              song?.referencePitch,
              transposeRef.current
            )
          : null;
      const err =
        evt.midi > 0 && target !== null
          ? signedCentError(evt.midi, target, cfg.mic.octaveFold)
          : null;

      if (evt.midi > 0 && audioEngine.getIsPlaying()) {
        const buf = liveTrailRef.current;
        buf.push({ timeMs: evt.songTimeMs, midi: evt.midi, centError: err });
        if (buf.length > 260) buf.splice(0, buf.length - 260);

        if (err !== null) {
          const inTune = Math.abs(err) <= cfg.mic.centsTolerance;
          samplesRef.current.push({ songTimeMs: evt.songTimeMs, centErr: err, inTune });
          if (inTune) inTuneCountRef.current++;
        }
      }

      // Skip all React setState calls when no pitch readout UI is visible
      const needsUi =
        tabRef.current === 'stage' ||
        tabRef.current === 'warmup' ||
        showMicWizardRef.current;
      if (!needsUi) return;

      const now = performance.now();
      if (now - lastPitchUiEmitRef.current < 75) return;
      lastPitchUiEmitRef.current = now;

      setLiveRms(evt.rms);
      setLiveFreq(evt.freq);
      setLiveMidi(evt.midi);
      setLiveConfidence(evt.confidence);
      setLiveCentError(err);

      const total = samplesRef.current.length;
      if (total > 0 && audioEngine.getIsPlaying()) {
        setLiveScore((inTuneCountRef.current / total) * 100);
      }
    };

    audioEngine.onEnded = async () => {
      setIsPlaying(false);
      if (recording) {
        const buf = await audioEngine.stopRecording();
        setRecording(false);
        if (buf && activeSongRef.current) {
          lastRecordingPathRef.current = await window.cadence.files.saveRecording(
            activeSongRef.current.id,
            `take_${Date.now()}.webm`,
            buf
          );
        }
      }
      const sess = await buildSessionReport(true);
      if (sess && samplesRef.current.length >= 6) {
        setReportSession(sess);
      }
    };

    return () => {
      audioEngine.onPitch = undefined;
      audioEngine.onEnded = undefined;
    };
  }, [buildSessionReport, recording]);

  // Playback clock polling (~20 Hz, only when Stage/SyncLab is visible; PitchRibbon runs its own 60fps clock!)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!audioEngine.getIsPlaying()) return;
      if (tabRef.current !== 'stage' && !syncLabOpenRef.current) return;
      setCurrentTimeSec(audioEngine.getCurrentTimeSec());
    }, 50);
    return () => window.clearInterval(id);
  }, []);

  const handleTogglePlay = async () => {
    if (isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
    } else {
      await audioEngine.play();
      setIsPlaying(true);
    }
  };

  const handleSeek = (sec: number) => {
    audioEngine.seek(sec);
    setCurrentTimeSec(sec);
  };

  const showToast = useCallback((msg: string) => {
    setAppToast(msg);
    window.setTimeout(() => setAppToast((cur) => (cur === msg ? null : cur)), 3800);
  }, []);

  const handleToggleMic = async () => {
    if (!settings) return;
    if (micActive) {
      audioEngine.stopMic();
      setMicActive(false);
      setRecording(false);
    } else {
      try {
        await audioEngine.startMic(settings.mic);
        setMicActive(true);
      } catch (err: any) {
        setMicActive(false);
        showToast(err?.message || 'Microphone access denied — allow mic permission in Settings.');
        throw err;
      }
    }
  };

  const handleUpdateSettings = async (next: AppSettings) => {
    const prev = settingsRef.current;
    setSettings(next);
    audioEngine.applyMicSettings(next.mic);
    if (prev && next.outputDeviceId !== prev.outputDeviceId) {
      audioEngine.setOutputDevice(next.outputDeviceId || 'default').catch(() => {});
    }
    if (prev && micActive && next.mic.deviceId !== prev.mic.deviceId) {
      audioEngine.startMic(next.mic).catch(() => {});
    }
    await window.cadence.library.saveSettings(next);
    // Re-romanize active Japanese song live when user toggles Singable ↔ Macron style
    if (
      prev &&
      next.romanizeStyle !== prev.romanizeStyle &&
      activeSongRef.current?.lyrics?.lines?.some((l) => /[\u3040-\u309f\u30a0-\u30ff]/.test(l.text))
    ) {
      const target = activeSongRef.current;
      const romLines = await window.cadence.lyrics.romanizeLines(target.lyrics!.lines, next.romanizeStyle);
      await handleSaveSong({ ...target, lyrics: { ...target.lyrics!, lines: romLines }, updatedAt: Date.now() });
    }
  };

  const handleSaveSong = async (song: SongRecord) => {
    if (!song.isDemo) {
      await window.cadence.library.saveSong(song);
    }
    setSongs((prev) => {
      const idx = prev.findIndex((s) => s.id === song.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = song;
        return copy;
      }
      return [prev[0], song, ...prev.slice(1)].filter(Boolean);
    });
  };

  const handleDeleteSong = async (songId: string) => {
    await window.cadence.library.deleteSong(songId);
    setSongs((prev) => prev.filter((s) => s.id !== songId));
    if (activeSongId === songId) setActiveSongId(DEMO_SONG_ID);
  };

  const handleApplyLyrics = async (lyrics: LyricDoc, shouldAlignNotes = true) => {
    if (!lyricsModalSong) return;
    let finalLyrics = lyrics;
    if (
      settings?.autoRomanizeJapanese !== false &&
      lyrics.lines.some((l) => /[\u3040-\u309f\u30a0-\u30ff]/.test(l.text))
    ) {
      try {
        const romLines = await window.cadence.lyrics.romanizeLines(
          lyrics.lines,
          settings?.romanizeStyle || 'singable'
        );
        finalLyrics = { ...lyrics, lines: romLines };
      } catch {
        // keep original lyrics if analyzer fails
      }
    }

    let nextPitch = lyricsModalSong.referencePitch;
    let nextNotes = lyricsModalSong.noteBlocks;
    if (
      shouldAlignNotes &&
      lyricsModalSong.noteSource !== 'ultrastar' &&
      lyricsModalSong.noteSource !== 'midi' &&
      (nextPitch?.length || nextNotes?.length)
    ) {
      const aligned = alignNotesToLyrics(nextPitch || [], nextNotes || [], finalLyrics, {
        preferRomajiLabels: settings?.showRomanization !== false,
      });
      nextPitch = aligned.pitch;
      nextNotes = aligned.notes;
    }

    const updated: SongRecord = {
      ...lyricsModalSong,
      lyrics: finalLyrics,
      referencePitch: nextPitch,
      noteBlocks: nextNotes,
      updatedAt: Date.now(),
    };
    await handleSaveSong(updated);
    setLyricsModalSong(null);
  };

  const handleAlignNotesToLyrics = async () => {
    if (!activeSong?.lyrics?.lines?.length) return;
    const aligned = alignNotesToLyrics(
      activeSong.referencePitch || [],
      activeSong.noteBlocks || [],
      activeSong.lyrics,
      { preferRomajiLabels: settings?.showRomanization !== false }
    );
    await handleSaveSong({
      ...activeSong,
      referencePitch: aligned.pitch,
      noteBlocks: aligned.notes,
      updatedAt: Date.now(),
    });
  };

  const handleUpgradePitch = async () => {
    if (!activeSong?.guideAudioPath || upgradingPitch) return;
    setUpgradingPitch(true);
    try {
      const gUrl = await window.cadence.files.getMediaUrl(activeSong.guideAudioPath);
      const gBuf = await audioEngine.decodeFromMediaUrl(`${gUrl}${gUrl.includes('?') ? '&' : '?'}v=${audioReloadTick}`);
      let instBuf: AudioBuffer | null = null;
      if (activeSong.instAudioPath) {
        const iUrl = await window.cadence.files.getMediaUrl(activeSong.instAudioPath);
        instBuf = await audioEngine.decodeFromMediaUrl(iUrl);
      }
      const extracted = await extractMelodyFromAcapella(gBuf, undefined, {
        engine: settings?.pitchEngine || 'fcpe',
        instBuffer: instBuf,
        instOffsetMs: activeSong.instOffsetMs ?? activeSong.phaseMeta?.offsetMs ?? 0,
      });
      let finalPitch = extracted.pitch;
      let finalNotes = extracted.notes;
      if (activeSong.lyrics?.lines?.length) {
        const aligned = alignNotesToLyrics(finalPitch, finalNotes, activeSong.lyrics, {
          preferRomajiLabels: settings?.showRomanization !== false,
        });
        finalPitch = aligned.pitch;
        finalNotes = aligned.notes;
      }
      const updated: SongRecord = {
        ...activeSong,
        referencePitch: finalPitch,
        noteBlocks: finalNotes,
        noteSource: extracted.engine,
        updatedAt: Date.now(),
      };
      await handleSaveSong(updated);
    } catch (err) {
      console.error('Pitch upgrade failed:', err);
    } finally {
      setUpgradingPitch(false);
    }
  };

  const handleToggleRecord = async () => {
    if (!activeSong) return;
    if (!micActive) {
      try {
        await handleToggleMic();
      } catch {
        return;
      }
    }
    if (recording) {
      const buf = await audioEngine.stopRecording();
      setRecording(false);
      if (buf) {
        const savedPath = await window.cadence.files.saveRecording(
          activeSong.id,
          `take_${Date.now()}.webm`,
          buf
        );
        lastRecordingPathRef.current = savedPath;
        showToast('Take saved locally!');
      }
    } else {
      const ok = audioEngine.startRecording();
      if (ok) {
        setRecording(true);
        if (!isPlaying) await handleTogglePlay();
      } else {
        showToast('Recording is unavailable on this audio setup.');
      }
    }
  };

  const currentTargetMidi = activeSong
    ? getTargetMidiAtTime(currentTimeSec * 1000, activeSong.noteBlocks, activeSong.referencePitch, transpose)
    : null;

  const backdropArt = activeSong?.coverDataUrl || activeSong?.coverUrl;

  // Android hardware back button, keep-screen-on, headset unplug pause & incoming share intents
  useEffect(() => {
    if (!isAndroidApp()) return;
    cadenceSetKeepScreenOn(
      isPlaying || (tab === 'stage' && micActive) || (tab === 'warmup' && micActive)
    );
  }, [isPlaying, tab, micActive]);

  useEffect(() => {
    if (!isAndroidApp()) return;
    const onNoisy = () => {
      if (audioEngine.getIsPlaying()) {
        audioEngine.pause();
        setIsPlaying(false);
        showToast('Headphones disconnected — playback paused.');
      }
    };
    const handleSharePayload = async (type?: string, value?: string) => {
      if (!type || !value) return;
      if (type === 'url') {
        const urlMatch = value.match(/https?:\/\/\S+/);
        setSharedSearchQuery(urlMatch ? urlMatch[0] : value.trim());
        setShowAutoSearch(true);
      } else if (type === 'audio') {
        try {
          const copied = await cadenceCopyContentUriToImport(value);
          if (copied?.path) {
            setSharedAudioPath(copied.path);
            switchTab('library');
            setShowAddModal(true);
          }
        } catch (err: any) {
          showToast(err?.message || 'Could not import shared audio file.');
        }
      }
    };
    const onShareEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string; value?: string }>).detail;
      cadenceConsumePendingShare().catch(() => {});
      handleSharePayload(detail?.type, detail?.value);
    };
    cadenceConsumePendingShare().then((s) => {
      if (s?.type && s?.value) handleSharePayload(s.type, s.value);
    });
    window.addEventListener('cadence:audio-noisy', onNoisy);
    window.addEventListener('cadence:share-intent', onShareEvent);
    return () => {
      window.removeEventListener('cadence:audio-noisy', onNoisy);
      window.removeEventListener('cadence:share-intent', onShareEvent);
    };
  }, [showToast, switchTab]);

  useEffect(() => {
    const onBack = (evt: Event) => {
      if (showAutoSearch) { setShowAutoSearch(false); evt.preventDefault(); return; }
      if (lyricsModalSong) { setLyricsModalSong(null); evt.preventDefault(); return; }
      if (syncLabSong) { setSyncLabSong(null); evt.preventDefault(); return; }
      if (showMicWizard) { setShowMicWizard(false); evt.preventDefault(); return; }
      if (reportSession) { setReportSession(null); evt.preventDefault(); return; }
      if (showAddModal) { setShowAddModal(false); evt.preventDefault(); return; }
      if (tab !== 'stage') { setTab('stage'); evt.preventDefault(); }
    };
    window.addEventListener('cadence:android-back', onBack);
    return () => window.removeEventListener('cadence:android-back', onBack);
  }, [showAutoSearch, lyricsModalSong, syncLabSong, showMicWizard, reportSession, showAddModal, tab]);

  if (!settings) return null;

  return (
    <div className="app-shell">
      {/* Android 17 Ambient Blurred Album Art + Dynamic Auras */}
      <div className="ambient-backdrop">
        {backdropArt && (
          <div className="ambient-art" style={{ backgroundImage: `url("${backdropArt}")` }} />
        )}
        <div className="ambient-aura one" />
        <div className="ambient-aura two" />
        <div className="ambient-aura three" />
      </div>

      {!isAndroidApp() && <TitleBar activeSongTitle={activeSong?.title} />}

      <div className="workspace-body">
        <SidebarRail
          active={tab}
          onChange={switchTab}
          onAutoSearch={() => setShowAutoSearch(true)}
          onQuickAddSong={() => {
            switchTab('library');
            setShowAddModal(true);
          }}
          onImportKaraoke={() => switchTab('library')}
          onOpenMicWizard={() => setShowMicWizard(true)}
          micActive={micActive}
        />

        <main className="main-content glass-surface">
          {/* Keep visited tabs mounted for instant 0ms tab switching (no unmount/remount or IPC stalls!) */}
          <div style={{ display: tab === 'stage' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
            <PracticeStage
              song={activeSong}
              isPlaying={isPlaying}
              visible={tab === 'stage'}
              themeKey={themeKey}
              currentTimeSec={currentTimeSec}
              durationSec={durationSec}
              liveTrail={liveTrail}
              liveTrailRef={liveTrailRef}
              liveMidi={liveMidi}
              targetMidi={currentTargetMidi}
              liveCentError={liveCentError}
              micActive={micActive}
              recording={recording}
              transpose={transpose}
              speed={speed}
              instMix={instMix}
              guideMix={guideMix}
              synthMix={synthMix}
              soloMode={soloMode}
              octaveFold={settings.mic.octaveFold}
              centsTolerance={settings.mic.centsTolerance}
              vocalRangeLow={settings.vocalRangeLowMidi}
              vocalRangeHigh={settings.vocalRangeHighMidi}
              loopRange={loopRange}
              liveScore={liveScore}
              onTogglePlay={handleTogglePlay}
              onSeek={handleSeek}
              onTranspose={(delta) => {
                setTranspose((prev) => {
                  const next = Math.max(-6, Math.min(6, prev + delta));
                  audioEngine.setTranspose(next);
                  return next;
                });
              }}
              onSpeed={(rate) => {
                setSpeed(rate);
                audioEngine.setPlaybackRate(rate);
              }}
              onMixChange={(i, g, s, solo) => {
                setInstMix(i);
                setGuideMix(g);
                setSynthMix(s);
                if (solo) setSoloMode(solo);
                audioEngine.setMix(i, g, s, solo);
              }}
              onToggleLoopLine={(startSec, endSec) => {
                const r = { startSec, endSec };
                setLoopRange(r);
                audioEngine.setLoopRange(r);
                handleSeek(startSec);
              }}
              onClearLoop={() => {
                setLoopRange(null);
                audioEngine.setLoopRange(null);
              }}
              onToggleRecord={handleToggleRecord}
              onOpenLyrics={() => activeSong && setLyricsModalSong(activeSong)}
              onOpenSyncLab={() => activeSong && setSyncLabSong(activeSong)}
              onOpenMicWizard={() => setShowMicWizard(true)}
              onToggleMic={handleToggleMic}
              onOpenReport={async () => {
                const sess = await buildSessionReport(false);
                if (sess) setReportSession(sess);
              }}
              showRomanization={settings.showRomanization !== false}
              onToggleRomanization={() =>
                handleUpdateSettings({
                  ...settings,
                  showRomanization: settings.showRomanization === false,
                })
              }
              onUpgradePitch={handleUpgradePitch}
              upgradingPitch={upgradingPitch}
              pitchEngine={settings.pitchEngine || 'fcpe'}
              synthGuideMode={settings.synthGuideMode || 'exact'}
              onSynthGuideModeChange={(mode) =>
                handleUpdateSettings({ ...settings, synthGuideMode: mode })
              }
              onAlignNotesToLyrics={handleAlignNotesToLyrics}
            />
          </div>

          {visitedTabs.library && (
            <div style={{ display: tab === 'library' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
              <LibraryView
                songs={songs}
                activeSongId={activeSongId}
                onSelectSong={(s) => {
                  setActiveSongId(s.id);
                  switchTab('stage');
                }}
                onSaveSong={handleSaveSong}
                onDeleteSong={handleDeleteSong}
                onOpenLyrics={(s) => setLyricsModalSong(s)}
                onOpenSyncLab={(s) => {
                  setActiveSongId(s.id);
                  setSyncLabSong(s);
                }}
                showAddModal={showAddModal}
                onOpenAddModal={() => setShowAddModal(true)}
                onCloseAddModal={() => {
                  setShowAddModal(false);
                  setSharedAudioPath(null);
                }}
                onOpenAutoSearch={() => setShowAutoSearch(true)}
                initialAudioPath={sharedAudioPath}
                pitchEngine={settings.pitchEngine || 'fcpe'}
              />
            </div>
          )}

          {visitedTabs.acapella && (
            <div style={{ display: tab === 'acapella' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
              <AcapellaLabView
                outputDeviceId={settings.outputDeviceId || 'default'}
                pitchEngine={settings.pitchEngine || 'fcpe'}
                onAddToLibrary={async (song) => {
                  await handleSaveSong(song);
                  setActiveSongId(song.id);
                  switchTab('stage');
                }}
              />
            </div>
          )}

          {visitedTabs.warmup && (
            <div style={{ display: tab === 'warmup' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
              <WarmupView
                micActive={micActive}
                liveMidi={liveMidi}
                liveConfidence={liveConfidence}
                octaveFold={settings.mic.octaveFold}
                vocalRangeLow={settings.vocalRangeLowMidi}
                vocalRangeHigh={settings.vocalRangeHighMidi}
                onToggleMic={handleToggleMic}
                onSaveRange={(low, high) =>
                  handleUpdateSettings({ ...settings, vocalRangeLowMidi: low, vocalRangeHighMidi: high })
                }
              />
            </div>
          )}

          {visitedTabs.guides && (
            <div style={{ display: tab === 'guides' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
              <GuidesView
                onOpenMicWizard={() => setShowMicWizard(true)}
                onOpenLibrary={() => {
                  switchTab('library');
                  setShowAddModal(true);
                }}
              />
            </div>
          )}

          {visitedTabs.settings && (
            <div style={{ display: tab === 'settings' ? 'flex' : 'none', flexDirection: 'column', height: '100%', minHeight: 0 }}>
              <SettingsView
                settings={settings}
                onChange={handleUpdateSettings}
                onOpenGuides={() => switchTab('guides')}
              />
            </div>
          )}
        </main>
      </div>

      {/* Modals */}
      <AnimatePresence>
        {showAutoSearch && (
          <AutoSearchModal
            pitchEngine={settings.pitchEngine || 'fcpe'}
            autoRomanize={settings.autoRomanizeJapanese !== false}
            romanizeStyle={settings.romanizeStyle || 'singable'}
            showRomanization={settings.showRomanization !== false}
            initialQuery={sharedSearchQuery}
            onCreated={async (song) => {
              await handleSaveSong(song);
              setActiveSongId(song.id);
              setTab('stage');
            }}
            onClose={() => {
              setShowAutoSearch(false);
              setSharedSearchQuery('');
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {lyricsModalSong && (
          <LyricsModal
            song={lyricsModalSong}
            onApply={handleApplyLyrics}
            onApplyKaraokeData={async (data) => {
              const updated: SongRecord = {
                ...lyricsModalSong,
                noteBlocks: data.notes,
                referencePitch: data.pitch,
                noteSource: data.source,
                lyrics: data.lyrics.lines.length > 0 ? data.lyrics : lyricsModalSong.lyrics,
                updatedAt: Date.now(),
              };
              await handleSaveSong(updated);
              setLyricsModalSong(null);
            }}
            onClose={() => setLyricsModalSong(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {syncLabSong && (
          <SyncLabModal
            song={syncLabSong}
            isPlaying={isPlaying}
            pitchEngine={settings.pitchEngine || 'fcpe'}
            onTogglePlay={handleTogglePlay}
            onSaved={async (updated) => {
              await handleSaveSong(updated);
              setSyncLabSong(updated);
              setAudioReloadTick((t) => t + 1);
            }}
            onClose={() => setSyncLabSong(null)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showMicWizard && (
          <MicWizardModal
            settings={settings.mic}
            micActive={micActive}
            liveFreq={liveFreq}
            liveMidi={liveMidi}
            liveRms={liveRms}
            onUpdate={(mic) => handleUpdateSettings({ ...settings, mic })}
            onToggleMic={handleToggleMic}
            onClose={() => setShowMicWizard(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reportSession && activeSong && (
          <ReportModal
            song={activeSong}
            session={reportSession}
            outputDeviceId={settings.outputDeviceId}
            onLoopLine={(line) => {
              const r = {
                startSec: Math.max(0, line.startMs / 1000 - 0.35),
                endSec: Math.min(durationSec, line.endMs / 1000 + 0.5),
              };
              setLoopRange(r);
              audioEngine.setLoopRange(r);
              handleSeek(r.startSec);
              setTab('stage');
            }}
            onClose={() => setReportSession(null)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {!updateDismissed &&
          updaterStatus &&
          (updaterStatus.status === 'available' ||
            updaterStatus.status === 'downloading' ||
            updaterStatus.status === 'ready') && (
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 360, damping: 26 }}
              className="glass-strong updater-toast"
            >
              <Sparkles size={15} color="var(--md-primary)" />
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                {updaterStatus.status === 'available' && `Cadence v${updaterStatus.availableVersion} available`}
                {updaterStatus.status === 'downloading' && `Downloading v${updaterStatus.availableVersion}… ${updaterStatus.progress}%`}
                {updaterStatus.status === 'ready' && `v${updaterStatus.availableVersion} ready`}
              </span>
              {updaterStatus.status === 'available' && (
                <button
                  className="btn-primary"
                  style={{ padding: '5px 12px', fontSize: 11.5 }}
                  onClick={() => window.cadence.updater.download().catch(() => {})}
                >
                  <Download size={12} /> Download
                </button>
              )}
              {updaterStatus.status === 'ready' && (
                <button
                  className="btn-primary"
                  style={{ padding: '5px 12px', fontSize: 11.5 }}
                  onClick={() => window.cadence.updater.applyAndRestart()}
                >
                  <RotateCcw size={12} /> Restart
                </button>
              )}
              <button
                className="win-btn"
                style={{ width: 24, height: 24 }}
                title="Dismiss"
                onClick={() => setUpdateDismissed(true)}
              >
                <X size={13} />
              </button>
            </motion.div>
          )}
      </AnimatePresence>
      <AnimatePresence>
        {appToast && (
          <motion.div
            initial={{ opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 380, damping: 26 }}
            className="glass-strong"
            style={{
              position: 'fixed',
              top: 'calc(14px + var(--safe-top, env(safe-area-inset-top, 0px)))',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 160,
              padding: '10px 18px',
              borderRadius: 999,
              fontSize: 13,
              fontWeight: 700,
              maxWidth: 'calc(100vw - 24px)',
              textAlign: 'center',
              pointerEvents: 'none',
            }}
          >
            {appToast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
