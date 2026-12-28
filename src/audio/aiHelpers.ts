import { encodeWavFromChannels } from './phaseInvert';
import { runCenterCancelExtraction } from './centerCancel';
import { isAndroidApp } from '../platform/cadenceBridge';

/**
 * Resamples any AudioBuffer cleanly to stereo 44.1 kHz (native UVR Kim_Vocal_2.onnx sample rate).
 */
export async function resampleTo441kStereo(buf: AudioBuffer): Promise<{ left: Float32Array; right: Float32Array }> {
  const sr = 44100;
  if (buf.sampleRate === sr && buf.numberOfChannels >= 2) {
    const l = new Float32Array(buf.length);
    const r = new Float32Array(buf.length);
    l.set(buf.getChannelData(0));
    r.set(buf.getChannelData(1));
    return { left: l, right: r };
  }
  const outLen = Math.max(1, Math.round(buf.duration * sr));
  const offline = new OfflineAudioContext(2, outLen, sr);
  const src = offline.createBufferSource();
  src.buffer = buf;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  const l = new Float32Array(rendered.length);
  const r = new Float32Array(rendered.length);
  l.set(rendered.getChannelData(0));
  r.set(rendered.getChannelData(Math.min(1, rendered.numberOfChannels - 1)));
  return { left: l, right: r };
}

/**
 * Runs local UVR Kim_Vocal_2.onnx via Electron onnxruntime-node.
 * Works both as Hybrid residual cleanup (on top of Full - H(f)*Inst) AND standalone full-song separation!
 */
export async function runMdxCleanVocals(
  inputBuf: AudioBuffer,
  onProgress?: (pct: number, stage: string) => void
): Promise<{ wavBuffer: ArrayBuffer; audioBuffer: AudioBuffer; instWavBuffer?: ArrayBuffer }> {
  // On Android phones, swap heavy Kim_Vocal_2.onnx (~64 MB, slow/hot on mobile CPU)
  // for instant Mid/Side Center-Cancel DSP (<0.5s, zero battery/OOM risk).
  if (isAndroidApp()) {
    const mobile = runCenterCancelExtraction(inputBuf, onProgress);
    return {
      wavBuffer: mobile.vocalWavBuffer,
      audioBuffer: mobile.vocalBuffer,
      instWavBuffer: mobile.instWavBuffer,
    };
  }

  const { left, right } = await resampleTo441kStereo(inputBuf);
  const off = window.cadence.audioAI.onMdxProgress(({ pct, stage }) => onProgress?.(pct, stage));
  try {
    const res = await window.cadence.audioAI.separateMdx(left.buffer as ArrayBuffer, right.buffer as ArrayBuffer);
    const outL = new Float32Array(res.left);
    const outR = new Float32Array(res.right);
    const wavBuffer = encodeWavFromChannels([outL, outR], 44100);

    // Also compute complementary instrumental (`input - vocals`) for standalone single-song mode
    const instL = new Float32Array(outL.length);
    const instR = new Float32Array(outR.length);
    for (let i = 0; i < outL.length; i++) {
      instL[i] = Math.max(-1, Math.min(1, left[i] - outL[i]));
      instR[i] = Math.max(-1, Math.min(1, right[i] - outR[i]));
    }
    const instWavBuffer = encodeWavFromChannels([instL, instR], 44100);

    const ctx = new AudioContext({ sampleRate: 44100 });
    const audioBuffer = ctx.createBuffer(2, outL.length, 44100);
    audioBuffer.copyToChannel(outL, 0);
    audioBuffer.copyToChannel(outR, 1);
    ctx.close().catch(() => {});

    return { wavBuffer, audioBuffer, instWavBuffer };
  } finally {
    off();
  }
}
