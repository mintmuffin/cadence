/**
 * Inline AudioWorklet processor scripts loaded via Blob URL (works cleanly in Vite + Electron builds).
 */

export const PITCH_WORKLET_CODE = `
class CadencePitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 2048;
    this.hopSize = 512;
    this.buf = new Float32Array(this.bufferSize);
    this.frameBuf = new Float32Array(this.bufferSize);
    this.diffBuf = new Float32Array((this.bufferSize >> 1) + 1);
    this.cmndfBuf = new Float32Array((this.bufferSize >> 1) + 1);
    this.lastWasSilent = false;
    this.writePos = 0;
    this.samplesSinceEmit = 0;
    this.noiseGateLinear = 0.004;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.noiseGateLinear === 'number') {
        this.noiseGateLinear = e.data.noiseGateLinear;
      }
    };
  }

  detectPitch(frame, sr) {
    let energy = 0;
    for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
    const rms = Math.sqrt(energy / frame.length);
    if (rms < this.noiseGateLinear) {
      return { freq: 0, confidence: 0, rms };
    }

    const half = frame.length >> 1;
    const minTau = Math.max(8, Math.floor(sr / 1100));
    const maxTau = Math.min(half - 2, Math.floor(sr / 68));
    if (maxTau <= minTau) return { freq: 0, confidence: 0, rms };

    // YIN cumulative mean normalized difference (reusing pre-allocated buffers)
    const diff = this.diffBuf;
    for (let tau = 1; tau <= maxTau; tau++) {
      let sum = 0;
      for (let i = 0; i < half; i += 2) {
        const d = frame[i] - frame[i + tau];
        sum += d * d;
      }
      diff[tau] = sum;
    }

    const cmndf = this.cmndfBuf;
    cmndf[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      running += diff[tau];
      cmndf[tau] = running > 0 ? (diff[tau] * tau) / running : 1;
    }

    let tauEst = -1;
    const thresh = 0.15;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmndf[tau] < thresh) {
        while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) tau++;
        tauEst = tau;
        break;
      }
    }
    if (tauEst === -1) {
      let best = 1;
      for (let tau = minTau; tau <= maxTau; tau++) {
        if (cmndf[tau] < best) {
          best = cmndf[tau];
          tauEst = tau;
        }
      }
      if (best > 0.30 || tauEst === -1) return { freq: 0, confidence: 0, rms };
    }

    let betterTau = tauEst;
    if (tauEst > 1 && tauEst < maxTau) {
      const s0 = cmndf[tauEst - 1];
      const s1 = cmndf[tauEst];
      const s2 = cmndf[tauEst + 1];
      const denom = 2 * (2 * s1 - s2 - s0);
      if (Math.abs(denom) > 1e-8) {
        betterTau = tauEst + (s2 - s0) / denom;
      }
    }

    const freq = sr / betterTau;
    const confidence = Math.max(0, Math.min(1, 1 - cmndf[tauEst]));
    if (freq < 68 || freq > 1100 || confidence < 0.62) {
      return { freq: 0, confidence: 0, rms };
    }
    return { freq, confidence, rms };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const chan = input[0];
    const out = outputs[0];
    if (out && out[0]) {
      out[0].set(chan);
    }

    for (let i = 0; i < chan.length; i++) {
      this.buf[this.writePos] = chan[i];
      this.writePos = (this.writePos + 1) % this.bufferSize;
      this.samplesSinceEmit++;
      if (this.samplesSinceEmit >= this.hopSize) {
        this.samplesSinceEmit = 0;
        const frame = this.frameBuf;
        const tail = this.bufferSize - this.writePos;
        frame.set(this.buf.subarray(this.writePos), 0);
        frame.set(this.buf.subarray(0, this.writePos), tail);
        const result = this.detectPitch(frame, sampleRate);
        const isSilent = result.freq === 0 && result.rms < this.noiseGateLinear;
        if (!isSilent || !this.lastWasSilent) {
          this.port.postMessage(result);
        }
        this.lastWasSilent = isSilent;
      }
    }
    return true;
  }
}
registerProcessor('cadence-pitch-processor', CadencePitchProcessor);
`;

/**
 * Real-time dual-tap Hann-windowed granular pitch shifter AudioWorklet.
 * Used for smooth live key transpose (-6..+6 semitones) and pitch-preserving tempo control.
 */
export const PITCH_SHIFTER_WORKLET_CODE = `
class CadencePitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'pitchRatio', defaultValue: 1.0, minValue: 0.5, maxValue: 2.0, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.bufLen = 8192;
    this.grainLen = 2048;
    this.leftBuf = new Float32Array(this.bufLen);
    this.rightBuf = new Float32Array(this.bufLen);
    this.writeIdx = 0;
    this.phase = 0;
    this.delayBase = 2560;
  }

  readLerp(buf, idx) {
    let i = idx % this.bufLen;
    if (i < 0) i += this.bufLen;
    const i0 = Math.floor(i);
    const i1 = (i0 + 1) % this.bufLen;
    const frac = i - i0;
    return buf[i0] * (1 - frac) + buf[i1] * frac;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const ratio = parameters.pitchRatio[0] || 1.0;

    const inL = input && input[0] ? input[0] : null;
    const inR = input && input[1] ? input[1] : inL;
    const outL = output[0];
    const outR = output[1] || output[0];

    // Bypass cleanly when near unity to keep pristine studio fidelity
    if (Math.abs(ratio - 1.0) < 0.002) {
      if (inL) {
        outL.set(inL);
        if (outR !== outL && inR) outR.set(inR);
      } else {
        outL.fill(0);
        if (outR !== outL) outR.fill(0);
      }
      return true;
    }

    const grain = this.grainLen;
    const phaseStep = (1 - ratio) / grain;

    for (let i = 0; i < outL.length; i++) {
      this.leftBuf[this.writeIdx] = inL ? inL[i] : 0;
      this.rightBuf[this.writeIdx] = inR ? inR[i] : 0;

      let p1 = this.phase;
      if (p1 < 0) p1 += 1;
      if (p1 >= 1) p1 -= 1;
      let p2 = p1 + 0.5;
      if (p2 >= 1) p2 -= 1;

      const w1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * p1);
      const w2 = 1.0 - w1;

      const d1 = p1 * grain + 64;
      const d2 = p2 * grain + 64;

      const idx1 = this.writeIdx - d1;
      const idx2 = this.writeIdx - d2;

      outL[i] = w1 * this.readLerp(this.leftBuf, idx1) + w2 * this.readLerp(this.leftBuf, idx2);
      if (outR !== outL) {
        outR[i] = w1 * this.readLerp(this.rightBuf, idx1) + w2 * this.readLerp(this.rightBuf, idx2);
      }

      this.writeIdx = (this.writeIdx + 1) % this.bufLen;
      this.phase += phaseStep;
      if (this.phase >= 1) this.phase -= 1;
      if (this.phase < 0) this.phase += 1;
    }
    return true;
  }
}
registerProcessor('cadence-pitch-shifter', CadencePitchShifter);
`;

export function createWorkletBlobUrl(code: string): string {
  return URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
}
