package app.cadence.studio;

import android.content.Context;
import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OnnxValue;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Native ONNX Runtime Android runner for SwiftF0 (132 KB bundled model).
 * Mirrors electron/pitch/swiftF0.ts: 30s overlapping chunks, hysteresis voicing,
 * optional vocal-vs-instrumental SNR gating, median smoothing, and note segmentation.
 */
public class SwiftF0Runner {
    private static volatile OrtEnvironment env;
    private static volatile OrtSession session;

    private static synchronized OrtSession getSession(Context ctx) throws Exception {
        if (session != null) return session;
        env = OrtEnvironment.getEnvironment();
        byte[] modelBytes;
        try (InputStream is = ctx.getAssets().open("models/swift-f0.onnx");
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            modelBytes = bos.toByteArray();
        }
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        session = env.createSession(modelBytes, opts);
        return session;
    }

    private static float[] bytesToFloatsLE(byte[] bytes) {
        if (bytes == null || bytes.length < 4) return new float[0];
        FloatBuffer fb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        float[] out = new float[fb.remaining()];
        fb.get(out);
        return out;
    }

    private static float[] flattenToFloatArray(Object value) {
        if (value instanceof float[]) return (float[]) value;
        if (value instanceof float[][]) {
            float[][] arr = (float[][]) value;
            int total = 0;
            for (float[] row : arr) total += row.length;
            float[] out = new float[total];
            int pos = 0;
            for (float[] row : arr) {
                System.arraycopy(row, 0, out, pos, row.length);
                pos += row.length;
            }
            return out;
        }
        return new float[0];
    }

    private static float rmsAtSample(float[] mono, int center, int win) {
        int half = win >> 1;
        int s = Math.max(0, center - half);
        int e = Math.min(mono.length, center + half);
        double sum = 0;
        int len = Math.max(1, e - s);
        for (int i = s; i < e; i += 2) sum += mono[i] * mono[i];
        return (float) Math.sqrt((sum * 2.0) / len);
    }

    private static double freqToMidi(double freq) {
        return 69.0 + 12.0 * (Math.log(freq / 440.0) / Math.log(2.0));
    }

    private static class Pt {
        final int timeMs;
        double midi;
        double freq;
        final double confidence;
        final double rms;

        Pt(int timeMs, double midi, double freq, double confidence, double rms) {
            this.timeMs = timeMs;
            this.midi = midi;
            this.freq = freq;
            this.confidence = confidence;
            this.rms = rms;
        }
    }

    public static JSObject extract(Context ctx, byte[] pcmBytes, byte[] instBytes, float fmin, float fmax) throws Exception {
        float[] mono = bytesToFloatsLE(pcmBytes);
        float[] inst = instBytes != null ? bytesToFloatsLE(instBytes) : null;
        JSObject result = new JSObject();
        result.put("engine", "swiftf0");
        if (mono.length < 1024) {
            result.put("pitch", new JSArray());
            result.put("notes", new JSArray());
            return result;
        }

        OrtSession sess = getSession(ctx);
        int sr = 16000;
        int hop = 256;
        int chunkSamples = sr * 30;
        int overlapSamples = sr / 2;
        float enterConf = 0.87f;
        float stayConf = 0.64f;

        List<Pt> rawPts = new ArrayList<>();
        try (OnnxTensor fminT = OnnxTensor.createTensor(env, FloatBuffer.wrap(new float[]{fmin}), new long[]{1});
             OnnxTensor fmaxT = OnnxTensor.createTensor(env, FloatBuffer.wrap(new float[]{fmax}), new long[]{1})) {

            for (int start = 0; start < mono.length; start += chunkSamples) {
                int padStart = Math.max(0, start - overlapSamples);
                int padEnd = Math.min(mono.length, start + chunkSamples + overlapSamples);
                int sliceLen = padEnd - padStart;
                if (sliceLen < 1024) break;
                float[] slice = Arrays.copyOfRange(mono, padStart, padEnd);

                Map<String, OnnxTensor> inputs = new HashMap<>();
                try (OnnxTensor audioT = OnnxTensor.createTensor(env, FloatBuffer.wrap(slice), new long[]{1, sliceLen})) {
                    inputs.put("audio", audioT);
                    inputs.put("fmin", fminT);
                    inputs.put("fmax", fmaxT);
                    try (OrtSession.Result out = sess.run(inputs)) {
                        OnnxValue pitchVal = out.get("pitch").orElse(null);
                        OnnxValue confVal = out.get("confidence").orElse(null);
                        if (pitchVal == null || confVal == null) continue;
                        float[] hzData = flattenToFloatArray(pitchVal.getValue());
                        float[] confData = flattenToFloatArray(confVal.getValue());
                        int nFrames = Math.min(hzData.length, confData.length);
                        float[] rmsArr = new float[nFrames];
                        for (int i = 0; i < nFrames; i++) {
                            rmsArr[i] = rmsAtSample(slice, i * hop + (hop >> 1), 1024);
                        }
                        float[] sortedRms = rmsArr.clone();
                        Arrays.sort(sortedRms);
                        float p92 = sortedRms.length > 0 ? sortedRms[(int) (sortedRms.length * 0.92)] : 0.05f;
                        if (p92 <= 0) p92 = 0.05f;
                        float silenceFloor = Math.max(0.004f, p92 * 0.05f);
                        int keepEnd = Math.min(mono.length, start + chunkSamples);
                        boolean voiced = false;

                        for (int i = 0; i < nFrames; i++) {
                            int globalSample = padStart + i * hop + (hop >> 1);
                            if (globalSample < start || globalSample >= keepEnd) continue;
                            float hz = hzData[i];
                            float conf = confData[i];
                            float rms = rmsArr[i];
                            boolean snrOk = true;
                            if (inst != null && globalSample < inst.length) {
                                float iRms = rmsAtSample(inst, globalSample, 640);
                                if (iRms > p92 * 0.15f && rms / (iRms + 1e-6f) < 0.09f) snrOk = false;
                            }
                            if (hz < fmin || hz > fmax || rms < silenceFloor || !snrOk) {
                                voiced = false;
                                continue;
                            }
                            if (!voiced) {
                                if (conf >= enterConf) voiced = true;
                                else continue;
                            } else if (conf < stayConf) {
                                voiced = false;
                                continue;
                            }
                            int timeMs = Math.round((globalSample * 1000f) / sr);
                            rawPts.add(new Pt(timeMs, freqToMidi(hz), hz, conf, Math.min(1.0, rms / Math.max(1e-4, p92))));
                        }
                    }
                }
            }
        }

        // Drop isolated short blips (< 32 ms)
        List<Pt> kept = new ArrayList<>();
        int rStart = 0;
        for (int i = 1; i <= rawPts.size(); i++) {
            boolean broken = i == rawPts.size() || (rawPts.get(i).timeMs - rawPts.get(i - 1).timeMs) > 48;
            if (broken) {
                if (i - rStart >= 2) {
                    kept.addAll(rawPts.subList(rStart, i));
                }
                rStart = i;
            }
        }

        // Gentle 3-frame median smooth
        List<Pt> smoothed = new ArrayList<>(kept.size());
        for (int i = 0; i < kept.size(); i++) {
            Pt curr = kept.get(i);
            List<Double> win = new ArrayList<>(3);
            for (int j = Math.max(0, i - 1); j <= Math.min(kept.size() - 1, i + 1); j++) {
                if (Math.abs(kept.get(j).timeMs - curr.timeMs) <= 36) win.add(kept.get(j).midi);
            }
            Collections.sort(win);
            double med = win.isEmpty() ? curr.midi : win.get(win.size() / 2);
            if (win.size() >= 3 && Math.abs(curr.midi - med) > 4.0) {
                double freq = 440.0 * Math.pow(2.0, (med - 69.0) / 12.0);
                smoothed.add(new Pt(curr.timeMs, med, freq, curr.confidence, curr.rms));
            } else {
                smoothed.add(curr);
            }
        }

        // Trim breathy upward release swoops
        List<Pt> filtered = new ArrayList<>();
        for (int i = 0; i < smoothed.size(); i++) {
            Pt curr = smoothed.get(i);
            Pt next = i + 1 < smoothed.size() ? smoothed.get(i + 1) : null;
            Pt prev = i > 0 ? smoothed.get(i - 1) : null;
            boolean isEnding = next == null || (next.timeMs - curr.timeMs) > 48;
            if (isEnding && prev != null && (curr.timeMs - prev.timeMs) <= 36
                    && (curr.midi - prev.midi) > 2.2 && curr.rms < prev.rms * 0.65) {
                continue;
            }
            filtered.add(curr);
        }

        // Global median octave outlier cleanup
        List<Double> allMidis = new ArrayList<>(filtered.size());
        for (Pt p : filtered) allMidis.add(p.midi);
        Collections.sort(allMidis);
        double globalMed = allMidis.isEmpty() ? 64.0 : allMidis.get(allMidis.size() / 2);

        JSArray pitchArr = new JSArray();
        List<Pt> finalPts = new ArrayList<>();
        for (Pt p : filtered) {
            if (p.midi < globalMed - 15 && p.confidence < 0.92) continue;
            if (p.midi > globalMed + 16 && p.confidence < 0.92) continue;
            finalPts.add(p);
            JSObject obj = new JSObject();
            obj.put("timeMs", p.timeMs);
            obj.put("midi", p.midi);
            obj.put("freq", p.freq);
            obj.put("confidence", p.confidence);
            obj.put("rms", p.rms);
            pitchArr.put(obj);
        }

        // Segment pitch curve into singable NoteBlocks
        JSArray notesArr = new JSArray();
        if (!finalPts.isEmpty()) {
            int runStart = finalPts.get(0).timeMs;
            int runLast = runStart;
            List<Double> runMidis = new ArrayList<>();
            runMidis.add(finalPts.get(0).midi);
            int idx = 0;

            for (int i = 1; i <= finalPts.size(); i++) {
                boolean flush = i == finalPts.size();
                if (!flush) {
                    Pt p = finalPts.get(i);
                    Pt prev = finalPts.get(i - 1);
                    double sum = 0;
                    for (double m : runMidis) sum += m;
                    double avg = sum / runMidis.size();
                    if ((p.timeMs - prev.timeMs) <= 56 && Math.abs(p.midi - avg) <= 0.65) {
                        runLast = p.timeMs;
                        runMidis.add(p.midi);
                    } else {
                        flush = true;
                    }
                }
                if (flush) {
                    if ((runLast - runStart) >= 65 && runMidis.size() >= 2) {
                        Collections.sort(runMidis);
                        int medMidi = (int) Math.round(runMidis.get(runMidis.size() / 2));
                        JSObject n = new JSObject();
                        n.put("id", "sf-" + (idx++));
                        n.put("startMs", runStart);
                        n.put("endMs", runLast + 18);
                        n.put("midi", medMidi);
                        n.put("type", "normal");
                        notesArr.put(n);
                    }
                    if (i < finalPts.size()) {
                        Pt p = finalPts.get(i);
                        runStart = p.timeMs;
                        runLast = p.timeMs;
                        runMidis.clear();
                        runMidis.add(p.midi);
                    }
                }
            }
        }

        result.put("pitch", pitchArr);
        result.put("notes", notesArr);
        return result;
    }
}
