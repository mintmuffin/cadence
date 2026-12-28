import { MicSettings, NoteBlock, PitchPoint } from '../types';
import { getSynthTargetAtTime, midiToFreq } from '../utils/music';
import {
  PITCH_SHIFTER_WORKLET_CODE,
  PITCH_WORKLET_CODE,
  createWorkletBlobUrl,
} from './pitchWorklet';

export interface LivePitchEvent {
  freq: number;
  midi: number;
  confidence: number;
  rms: number;
  songTimeMs: number;
}

function createSoftReverbImpulse(ctx: AudioContext, seconds = 1.4): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const ch = impulse.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 2.8);
      ch[i] = (Math.random() * 2 - 1) * env * 0.35;
    }
  }
  return impulse;
}

export class CadenceAudioEngine {
  private ctx: AudioContext | null = null;
  private workletsReady = false;

  // Song buffers
  private instBuffer: AudioBuffer | null = null;
  private guideBuffer: AudioBuffer | null = null;
  private fullBuffer: AudioBuffer | null = null;
  private noteBlocks: NoteBlock[] = [];
  private refPitch: PitchPoint[] = [];
  private preferContinuousSynth = false;
  private lastSynthMidi: number | null = null;

  // Active playback nodes
  private instSource: AudioBufferSourceNode | null = null;
  private guideSource: AudioBufferSourceNode | null = null;
  private fullSource: AudioBufferSourceNode | null = null;
  private instGain: GainNode | null = null;
  private guideGain: GainNode | null = null;
  private fullGain: GainNode | null = null;
  private mixBus: GainNode | null = null;
  private shifterNode: AudioWorkletNode | null = null;
  private masterGain: GainNode | null = null;

  // Synth guide melody voice
  private synthOsc: OscillatorNode | null = null;
  private synthOsc2: OscillatorNode | null = null;
  private synthGain: GainNode | null = null;
  private synthFilter: BiquadFilterNode | null = null;
  private synthTimer: number | null = null;

  // Playback state
  private isPlaying = false;
  private startCtxTime = 0;
  private startOffsetSec = 0;
  private durationSec = 0;
  private playbackRate = 1.0;
  private transposeSemitones = 0;
  private instMix = 0.9;
  private guideMix = 0.35;
  private synthMix = 0.2;
  private soloMode: 'mix' | 'full' | 'inst' | 'guide' = 'mix';
  private syncPreview: 'off' | 'sum' | 'null' = 'off';
  private instOffsetMs = 0;
  private loopRange: { startSec: number; endSec: number } | null = null;
  private latencyOffsetMs = 45;
  private outputDeviceId = 'default';

  // Mic & recording
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micGainNode: GainNode | null = null;
  private micPitchNode: AudioWorkletNode | null = null;
  private monitorGainNode: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private recorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private micActive = false;

  public onPitch?: (evt: LivePitchEvent) => void;
  public onEnded?: () => void;

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.mixBus = this.ctx.createGain();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;

      this.instGain = this.ctx.createGain();
      this.guideGain = this.ctx.createGain();
      this.fullGain = this.ctx.createGain();

      this.instGain.connect(this.mixBus);
      this.guideGain.connect(this.mixBus);
      this.fullGain.connect(this.mixBus);

      // Synth melody guide
      this.synthOsc = this.ctx.createOscillator();
      this.synthOsc2 = this.ctx.createOscillator();
      this.synthOsc.type = 'triangle';
      this.synthOsc2.type = 'sine';
      this.synthFilter = this.ctx.createBiquadFilter();
      this.synthFilter.type = 'lowpass';
      this.synthFilter.frequency.value = 1600;
      this.synthGain = this.ctx.createGain();
      this.synthGain.gain.value = 0;

      this.synthOsc.connect(this.synthFilter);
      this.synthOsc2.connect(this.synthFilter);
      this.synthFilter.connect(this.synthGain);
      this.synthGain.connect(this.masterGain);
      this.synthOsc.start();
      this.synthOsc2.start();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.workletsReady) {
      const pitchUrl = createWorkletBlobUrl(PITCH_WORKLET_CODE);
      const shiftUrl = createWorkletBlobUrl(PITCH_SHIFTER_WORKLET_CODE);
      await this.ctx.audioWorklet.addModule(pitchUrl);
      await this.ctx.audioWorklet.addModule(shiftUrl);
      URL.revokeObjectURL(pitchUrl);
      URL.revokeObjectURL(shiftUrl);

      this.shifterNode = new AudioWorkletNode(this.ctx, 'cadence-pitch-shifter', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.mixBus!.connect(this.shifterNode);
      this.shifterNode.connect(this.masterGain!);
      this.masterGain!.connect(this.ctx.destination);
      this.workletsReady = true;
    }

    this.applyPitchRatio();
    this.applyMixGains();
    await this.applySinkId();
    return this.ctx;
  }

  private async applySinkId(): Promise<void> {
    if (!this.ctx) return;
    const ctxAny = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof ctxAny.setSinkId !== 'function') return;
    try {
      const target = !this.outputDeviceId || this.outputDeviceId === 'default' ? '' : this.outputDeviceId;
      await ctxAny.setSinkId(target);
    } catch {
      // Device may have been unplugged; fall back quietly to system default
    }
  }

  async setOutputDevice(deviceId: string): Promise<boolean> {
    this.outputDeviceId = deviceId || 'default';
    if (!this.ctx) return true;
    const ctxAny = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof ctxAny.setSinkId !== 'function') return false;
    const target = !this.outputDeviceId || this.outputDeviceId === 'default' ? '' : this.outputDeviceId;
    await ctxAny.setSinkId(target);
    return true;
  }

  async decodeFromMediaUrl(url: string): Promise<AudioBuffer> {
    const ctx = await this.ensureContext();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load audio (${res.status})`);
    const arr = await res.arrayBuffer();
    return ctx.decodeAudioData(arr);
  }

  loadBuffers(params: {
    inst?: AudioBuffer | null;
    guide?: AudioBuffer | null;
    full?: AudioBuffer | null;
    noteBlocks?: NoteBlock[];
    refPitch?: PitchPoint[];
    preferContinuousSynth?: boolean;
  }): void {
    this.stop();
    this.instBuffer = params.inst ?? null;
    this.guideBuffer = params.guide ?? null;
    this.fullBuffer = params.full ?? null;
    this.noteBlocks = params.noteBlocks ?? [];
    this.refPitch = params.refPitch ?? [];
    this.preferContinuousSynth = Boolean(params.preferContinuousSynth);
    this.lastSynthMidi = null;
    this.durationSec = Math.max(
      this.instBuffer?.duration ?? 0,
      this.guideBuffer?.duration ?? 0,
      this.fullBuffer?.duration ?? 0
    );
    this.startOffsetSec = 0;
  }

  setGuides(noteBlocks?: NoteBlock[], refPitch?: PitchPoint[], preferContinuousSynth?: boolean): void {
    this.noteBlocks = noteBlocks ?? [];
    this.refPitch = refPitch ?? [];
    if (typeof preferContinuousSynth === 'boolean') {
      this.preferContinuousSynth = preferContinuousSynth;
    }
  }

  getDurationSec(): number {
    return this.durationSec;
  }

  getCurrentTimeSec(): number {
    if (!this.ctx || !this.isPlaying) return this.startOffsetSec;
    const elapsed = (this.ctx.currentTime - this.startCtxTime) * this.playbackRate;
    const pos = this.startOffsetSec + elapsed;
    if (this.loopRange && pos >= this.loopRange.endSec) {
      this.seek(this.loopRange.startSec);
      return this.loopRange.startSec;
    }
    return Math.min(this.durationSec, Math.max(0, pos));
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  setLoopRange(range: { startSec: number; endSec: number } | null): void {
    this.loopRange = range;
  }

  getLoadedBuffers(): { full: AudioBuffer | null; inst: AudioBuffer | null; guide: AudioBuffer | null } {
    return { full: this.fullBuffer, inst: this.instBuffer, guide: this.guideBuffer };
  }

  setInstOffsetMs(ms: number, restartIfPlaying = true): void {
    this.instOffsetMs = ms;
    if (this.isPlaying && restartIfPlaying) {
      this.startFrom(this.getCurrentTimeSec());
    }
  }

  setSyncPreview(mode: 'off' | 'sum' | 'null'): void {
    this.syncPreview = mode;
    this.applyMixGains();
  }

  setMix(instMix: number, guideMix: number, synthMix: number, soloMode?: 'mix' | 'full' | 'inst' | 'guide'): void {
    this.instMix = instMix;
    this.guideMix = guideMix;
    this.synthMix = synthMix;
    if (soloMode) this.soloMode = soloMode;
    this.applyMixGains();
  }

  setTranspose(semitones: number): void {
    this.transposeSemitones = semitones;
    this.applyPitchRatio();
  }

  setPlaybackRate(rate: number): void {
    if (Math.abs(rate - this.playbackRate) < 0.001) return;
    const curr = this.getCurrentTimeSec();
    this.playbackRate = rate;
    this.applyPitchRatio();
    if (this.isPlaying) {
      this.startFrom(curr);
    }
  }

  setLatencyOffsetMs(ms: number): void {
    this.latencyOffsetMs = ms;
  }

  private applyPitchRatio(): void {
    if (!this.shifterNode || !this.ctx) return;
    const targetPitchFactor = Math.pow(2, this.transposeSemitones / 12);
    // Counteract playbackRate pitch change so speed changes preserve key!
    const compensated = Math.max(0.5, Math.min(2.0, targetPitchFactor / this.playbackRate));
    const param = this.shifterNode.parameters.get('pitchRatio');
    param?.setValueAtTime(compensated, this.ctx.currentTime);
  }

  private applyMixGains(): void {
    if (!this.ctx || !this.instGain || !this.guideGain || !this.fullGain) return;
    const now = this.ctx.currentTime;
    const hasInst = Boolean(this.instBuffer);
    const hasGuide = Boolean(this.guideBuffer);
    const hasFull = Boolean(this.fullBuffer);

    let iG = 0;
    let gG = 0;
    let fG = 0;

    if (this.syncPreview === 'sum' && hasFull && hasInst) {
      fG = 0.6;
      iG = 0.6;
      gG = 0;
    } else if (this.syncPreview === 'null' && hasFull && hasInst) {
      // Polarity-flipped live preview! When aligned down to 1 ms, music vanishes and only vocals remain!
      fG = 0.85;
      iG = -0.85;
      gG = 0;
    } else if (this.soloMode === 'full' && hasFull) {
      fG = 1;
    } else if (this.soloMode === 'inst' && hasInst) {
      iG = 1;
    } else if (this.soloMode === 'guide' && hasGuide) {
      gG = 1;
    } else {
      if (hasInst) iG = this.instMix;
      else if (hasFull) fG = this.instMix;
      if (hasGuide) gG = this.guideMix;
    }

    this.instGain.gain.setTargetAtTime(iG, now, 0.025);
    this.guideGain.gain.setTargetAtTime(gG, now, 0.025);
    this.fullGain.gain.setTargetAtTime(fG, now, 0.025);
  }

  async play(fromSec?: number): Promise<void> {
    await this.ensureContext();
    const pos = typeof fromSec === 'number' ? fromSec : this.startOffsetSec;
    this.startFrom(pos >= this.durationSec - 0.1 ? 0 : pos);
  }

  private tearDownSources(): void {
    for (const src of [this.instSource, this.guideSource, this.fullSource]) {
      if (src) {
        try {
          src.onended = null;
          src.stop();
          src.disconnect();
        } catch {
          // ignore
        }
      }
    }
    this.instSource = null;
    this.guideSource = null;
    this.fullSource = null;
    if (this.synthTimer) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    if (this.synthGain && this.ctx) {
      this.synthGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    }
  }

  private startFrom(offsetSec: number): void {
    if (!this.ctx) return;
    this.tearDownSources();
    const clamped = Math.max(0, Math.min(Math.max(0, this.durationSec - 0.02), offsetSec));
    this.startOffsetSec = clamped;
    this.startCtxTime = this.ctx.currentTime + 0.015;
    const when = this.startCtxTime;
    let primary: AudioBufferSourceNode | null = null;

    if (this.instBuffer && this.instGain) {
      const s = this.ctx.createBufferSource();
      s.buffer = this.instBuffer;
      s.playbackRate.value = this.playbackRate;
      s.connect(this.instGain);
      // Alignment math: full[t] ≈ inst[t - offset], so at song time `clamped`, inst plays at `clamped - instOffsetSec`
      const instOffsetSec = this.instOffsetMs / 1000;
      const instPos = clamped - instOffsetSec;
      if (instPos >= 0 && instPos < this.instBuffer.duration - 0.01) {
        s.start(when, instPos);
      } else if (instPos < 0) {
        const delayRealSec = (-instPos) / this.playbackRate;
        s.start(when + delayRealSec, 0);
      }
      this.instSource = s;
      primary = s;
    }

    if (this.guideBuffer && this.guideGain) {
      const s = this.ctx.createBufferSource();
      s.buffer = this.guideBuffer;
      s.playbackRate.value = this.playbackRate;
      s.connect(this.guideGain);
      s.start(when, Math.min(clamped, Math.max(0, this.guideBuffer.duration - 0.01)));
      this.guideSource = s;
      if (!primary) primary = s;
    }

    if (this.fullBuffer && this.fullGain) {
      const s = this.ctx.createBufferSource();
      s.buffer = this.fullBuffer;
      s.playbackRate.value = this.playbackRate;
      s.connect(this.fullGain);
      s.start(when, Math.min(clamped, Math.max(0, this.fullBuffer.duration - 0.01)));
      this.fullSource = s;
      if (!primary) primary = s;
    }

    if (primary) {
      primary.onended = () => {
        if (!this.isPlaying) return;
        const pos = this.getCurrentTimeSec();
        if (this.loopRange) {
          this.startFrom(this.loopRange.startSec);
        } else if (pos >= this.durationSec - 0.25) {
          this.isPlaying = false;
          this.startOffsetSec = 0;
          this.tearDownSources();
          this.onEnded?.();
        }
      };
    }

    this.isPlaying = true;
    this.startSynthScheduler();
  }

  private startSynthScheduler(): void {
    if (this.synthTimer) window.clearInterval(this.synthTimer);
    this.synthTimer = window.setInterval(() => {
      if (!this.ctx || !this.synthGain || !this.synthOsc || !this.synthOsc2) return;
      if (!this.isPlaying) return;
      const now = this.ctx.currentTime;
      const effectiveSynthVol = this.soloMode === 'mix' ? this.synthMix * 0.24 : 0;
      if (effectiveSynthVol < 0.004 || (this.refPitch.length === 0 && this.noteBlocks.length === 0)) {
        if (this.lastSynthMidi !== null) {
          this.synthGain.gain.setTargetAtTime(0, now, 0.018);
          this.lastSynthMidi = null;
        }
        return;
      }
      const songMs = this.getCurrentTimeSec() * 1000;
      const target = getSynthTargetAtTime(
        songMs,
        this.refPitch,
        this.noteBlocks,
        this.transposeSemitones,
        this.preferContinuousSynth
      );
      if (target === null) {
        if (this.lastSynthMidi !== null) {
          this.synthGain.gain.setTargetAtTime(0, now, 0.014);
          this.lastSynthMidi = null;
        }
      } else {
        const freq = midiToFreq(target.midi);
        const isJump = this.lastSynthMidi === null || Math.abs(target.midi - this.lastSynthMidi) > 1.2;
        const glideTc = isJump ? 0.003 : 0.01;
        const envScale = Math.max(0.28, Math.min(1.0, Math.pow(target.rms, 0.65)));
        this.synthOsc.frequency.setTargetAtTime(freq, now, glideTc);
        this.synthOsc2.frequency.setTargetAtTime(freq * 2, now, glideTc);
        this.synthGain.gain.setTargetAtTime(effectiveSynthVol * envScale, now, 0.012);
        this.lastSynthMidi = target.midi;
      }
    }, 24);
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.startOffsetSec = this.getCurrentTimeSec();
    this.isPlaying = false;
    this.tearDownSources();
  }

  stop(): void {
    this.isPlaying = false;
    this.startOffsetSec = 0;
    this.tearDownSources();
  }

  seek(sec: number): void {
    const clamped = Math.max(0, Math.min(this.durationSec, sec));
    this.startOffsetSec = clamped;
    if (this.isPlaying) {
      this.startFrom(clamped);
    }
  }

  // Play a clean reference tone for Warmup / Range finder
  async playReferenceTone(midi: number, durationMs = 650): Promise<void> {
    const ctx = await this.ensureContext();
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const env = ctx.createGain();
    const filt = ctx.createBiquadFilter();
    osc.type = 'triangle';
    osc2.type = 'sine';
    const f = midiToFreq(midi);
    osc.frequency.value = f;
    osc2.frequency.value = f * 2;
    filt.type = 'lowpass';
    filt.frequency.value = 1800;

    const now = ctx.currentTime;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.22, now + 0.04);
    env.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);

    osc.connect(filt);
    osc2.connect(filt);
    filt.connect(env);
    env.connect(ctx.destination);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + durationMs / 1000 + 0.05);
    osc2.stop(now + durationMs / 1000 + 0.05);
  }

  async playClickBeep(freq = 880): Promise<void> {
    const ctx = await this.ensureContext();
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const now = ctx.currentTime;
    env.gain.setValueAtTime(0.25, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(env);
    env.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  // Mic handling
  async startMic(settings: MicSettings): Promise<void> {
    const ctx = await this.ensureContext();
    this.stopMic();

    const baseAudio: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    };
    const constraints: MediaStreamConstraints = {
      audio:
        settings.deviceId && settings.deviceId !== 'default'
          ? { ...baseAudio, deviceId: { exact: settings.deviceId } }
          : baseAudio,
    };

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err: any) {
      if (
        settings.deviceId &&
        settings.deviceId !== 'default' &&
        (err?.name === 'OverconstrainedError' || err?.name === 'NotFoundError')
      ) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
      } else {
        throw err;
      }
    }
    this.micStream = stream;
    this.micSource = ctx.createMediaStreamSource(stream);
    this.micGainNode = ctx.createGain();
    this.micGainNode.gain.value = settings.inputGain;

    this.micPitchNode = new AudioWorkletNode(ctx, 'cadence-pitch-processor');
    this.applyMicSettings(settings);

    this.micPitchNode.port.onmessage = (e) => {
      const { freq, confidence, rms } = e.data || {};
      const songMs = Math.max(0, this.getCurrentTimeSec() * 1000 - this.latencyOffsetMs);
      const midi = freq > 0 ? 69 + 12 * Math.log2(freq / 440) : 0;
      this.onPitch?.({
        freq: freq || 0,
        midi,
        confidence: confidence || 0,
        rms: rms || 0,
        songTimeMs: songMs,
      });
    };

    // Optional live monitor with light studio reverb (lazy-created only when monitor is enabled!)
    this.monitorGainNode = ctx.createGain();
    this.monitorGainNode.gain.value = settings.monitorEnabled ? settings.monitorVolume * 0.65 : 0;

    this.micSource.connect(this.micGainNode);
    this.micGainNode.connect(this.micPitchNode);
    this.micPitchNode.connect(this.monitorGainNode);
    this.monitorGainNode.connect(ctx.destination);
    if (settings.monitorEnabled) {
      this.ensureMonitorReverb();
    }

    this.micActive = true;
  }

  private ensureMonitorReverb(): void {
    if (!this.ctx || !this.monitorGainNode || this.reverbNode) return;
    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = createSoftReverbImpulse(this.ctx);
    this.reverbWetGain = this.ctx.createGain();
    this.reverbWetGain.gain.value = 0.22;
    this.monitorGainNode.connect(this.reverbNode);
    this.reverbNode.connect(this.reverbWetGain);
    this.reverbWetGain.connect(this.ctx.destination);
  }

  applyMicSettings(settings: MicSettings): void {
    this.latencyOffsetMs = settings.latencyOffsetMs;
    if (this.micGainNode && this.ctx) {
      this.micGainNode.gain.setTargetAtTime(settings.inputGain, this.ctx.currentTime, 0.02);
    }
    if (this.micPitchNode) {
      const linearGate = Math.pow(10, settings.noiseGateDb / 20);
      this.micPitchNode.port.postMessage({ noiseGateLinear: linearGate });
    }
    if (settings.monitorEnabled && this.monitorGainNode && !this.reverbNode) {
      this.ensureMonitorReverb();
    }
    if (this.monitorGainNode && this.ctx) {
      this.monitorGainNode.gain.setTargetAtTime(
        settings.monitorEnabled ? settings.monitorVolume * 0.65 : 0,
        this.ctx.currentTime,
        0.025
      );
    }
  }

  stopMic(): void {
    this.stopRecording();
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    for (const n of [this.micSource, this.micGainNode, this.micPitchNode, this.monitorGainNode, this.reverbNode, this.reverbWetGain]) {
      if (n) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
    }
    this.micSource = null;
    this.micGainNode = null;
    this.micPitchNode = null;
    this.monitorGainNode = null;
    this.reverbNode = null;
    this.reverbWetGain = null;
    this.micActive = false;
  }

  isMicActive(): boolean {
    return this.micActive;
  }

  startRecording(): boolean {
    if (!this.micStream) return false;
    try {
      this.recordedChunks = [];
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      this.recorder = new MediaRecorder(this.micStream, { mimeType: mime });
      this.recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
      };
      this.recorder.start(250);
      return true;
    } catch {
      return false;
    }
  }

  async stopRecording(): Promise<ArrayBuffer | null> {
    if (!this.recorder || this.recorder.state === 'inactive') return null;
    return new Promise((resolve) => {
      const rec = this.recorder!;
      rec.onstop = async () => {
        const blob = new Blob(this.recordedChunks, { type: rec.mimeType || 'audio/webm' });
        this.recordedChunks = [];
        this.recorder = null;
        if (blob.size === 0) resolve(null);
        else resolve(await blob.arrayBuffer());
      };
      rec.stop();
    });
  }
}

export const audioEngine = new CadenceAudioEngine();
