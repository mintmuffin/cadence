package app.cadence.studio;

import android.content.Context;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;
import java.io.File;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;
import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamExtractor;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;

/**
 * Dual-engine YouTube search & audio downloader for Android:
 *   1) Primary: NewPipeExtractor (lightweight native JVM, tries all progressive audio streams + Range fallback)
 *   2) Fallback: youtubedl-android (full yt-dlp with HTTP-progressive preference + IPv4 retry)
 * Reports full diagnostic errors from BOTH engines if both fail — never bare "null".
 */
public class YouTubeService {
    private static final String TAG = "YouTubeService";

    public interface DownloadProgressListener {
        void onProgress(int pct, String stage);
    }

    private static String safeName(String s) {
        return (s == null ? "file" : s).replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private static int scoreTitle(String title, String channel, String kind) {
        String t = title.toLowerCase(Locale.US);
        String c = channel.toLowerCase(Locale.US);
        int score = 0;
        if (c.contains("topic") || c.contains("vevo")) score += 20;
        if ("inst".equals(kind)) {
            if (t.contains("instrumental") || t.contains("off vocal") || t.contains("karaoke")) score += 45;
            if (t.contains("cover") || t.contains("piano")) score -= 25;
        } else {
            if (t.contains("official audio") || t.contains("provided to youtube")) score += 35;
            if (t.contains("instrumental") || t.contains("karaoke") || t.contains("off vocal")) score -= 45;
        }
        return score;
    }

    private static Map<String, String> youtubeDownloadHeaders() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Referer", "https://www.youtube.com/");
        headers.put("Origin", "https://www.youtube.com");
        headers.put("Accept", "*/*");
        return headers;
    }

    public static JSObject search(Context ctx, String query, String kind, int limit) throws Exception {
        String newPipeErr = null;
        Throwable initErr = CadenceApp.getNewPipeInitError();
        if (initErr != null) {
            newPipeErr = "init: " + CadenceApp.describeThrowable(initErr);
        } else {
            // 1) Primary: NewPipeExtractor
            try {
                SearchExtractor extractor = ServiceList.YouTube.getSearchExtractor(query);
                extractor.fetchPage();
                List<InfoItem> items = extractor.getInitialPage().getItems();
                List<JSObject> list = new ArrayList<>();
                for (InfoItem item : items) {
                    if (!(item instanceof StreamInfoItem)) continue;
                    StreamInfoItem s = (StreamInfoItem) item;
                    String title = s.getName() != null ? s.getName() : "";
                    String uploader = s.getUploaderName() != null ? s.getUploaderName() : "";
                    String url = s.getUrl() != null ? s.getUrl() : "";
                    if (url.isEmpty()) continue;

                    String thumb = "";
                    List<Image> thumbs = s.getThumbnails();
                    if (thumbs != null && !thumbs.isEmpty()) {
                        thumb = thumbs.get(thumbs.size() - 1).getUrl();
                    }

                    String id = url;
                    int vIdx = url.indexOf("v=");
                    if (vIdx >= 0) {
                        id = url.substring(vIdx + 2);
                        int amp = id.indexOf('&');
                        if (amp >= 0) id = id.substring(0, amp);
                    }

                    JSObject row = new JSObject();
                    row.put("id", id);
                    row.put("url", url);
                    row.put("title", title);
                    row.put("channel", uploader);
                    row.put("durationSec", Math.max(0, s.getDuration()));
                    if (!thumb.isEmpty()) row.put("thumbnail", thumb);
                    row.put("score", scoreTitle(title, uploader, kind));
                    row.put("kind", kind);
                    list.add(row);
                    if (list.size() >= Math.max(limit * 2, 10)) break;
                }
                if (!list.isEmpty()) {
                    list.sort(Comparator.comparingInt((JSObject o) -> o.optInt("score", 0)).reversed());
                    JSArray arr = new JSArray();
                    for (int i = 0; i < Math.min(limit, list.size()); i++) arr.put(list.get(i));
                    JSObject res = new JSObject();
                    res.put("candidates", arr);
                    res.put("engine", "newpipe");
                    return res;
                }
                newPipeErr = "No search results returned";
            } catch (Throwable t) {
                newPipeErr = CadenceApp.describeThrowable(t);
                Log.w(TAG, "NewPipe search failed, falling back to yt-dlp: " + newPipeErr, t);
            }
        }

        // 2) Fallback: youtubedl-android (yt-dlp)
        String ytDlpErr;
        try {
            CadenceApp.ensureYoutubeDL(ctx);
            YoutubeDLRequest req = new YoutubeDLRequest("ytsearch" + Math.max(limit, 6) + ":" + query);
            req.addOption("--flat-playlist");
            req.addOption("--dump-json");
            req.addOption("--no-warnings");
            YoutubeDLResponse ytRes = YoutubeDL.getInstance().execute(req);
            String stdout = ytRes.getOut() != null ? ytRes.getOut() : "";
            JSArray arr = new JSArray();
            List<JSObject> list = new ArrayList<>();
            for (String line : stdout.split("\\r?\\n")) {
                if (line.trim().isEmpty()) continue;
                try {
                    JSONObject j = new JSONObject(line);
                    String id = j.optString("id", "");
                    String url = j.optString("webpage_url", j.optString("url", ""));
                    if (!url.startsWith("http") && !id.isEmpty()) {
                        url = "https://www.youtube.com/watch?v=" + id;
                    }
                    String title = j.optString("title", "");
                    String channel = j.optString("channel", j.optString("uploader", ""));
                    String thumb = j.optString("thumbnail", id.isEmpty() ? "" : "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg");
                    JSObject row = new JSObject();
                    row.put("id", id);
                    row.put("url", url);
                    row.put("title", title);
                    row.put("channel", channel);
                    row.put("durationSec", Math.max(0, j.optInt("duration", 0)));
                    if (!thumb.isEmpty()) row.put("thumbnail", thumb);
                    row.put("score", scoreTitle(title, channel, kind));
                    row.put("kind", kind);
                    list.add(row);
                } catch (Exception ignored) {}
            }
            if (!list.isEmpty()) {
                list.sort(Comparator.comparingInt((JSObject o) -> o.optInt("score", 0)).reversed());
                for (int i = 0; i < Math.min(limit, list.size()); i++) arr.put(list.get(i));
                JSObject res = new JSObject();
                res.put("candidates", arr);
                res.put("engine", "yt-dlp");
                return res;
            }
            ytDlpErr = ytRes.getErr() != null && !ytRes.getErr().trim().isEmpty()
                    ? ytRes.getErr().trim()
                    : "No search results returned";
        } catch (Throwable t) {
            ytDlpErr = CadenceApp.describeThrowable(t);
            Log.e(TAG, "yt-dlp search fallback failed: " + ytDlpErr, t);
        }

        throw new Exception("Search failed — NewPipe: " + newPipeErr + " | yt-dlp: " + ytDlpErr);
    }

    public static JSObject downloadAudio(
            Context ctx,
            String url,
            String songId,
            String role,
            DownloadProgressListener progress
    ) throws Exception {
        if (url == null || url.trim().isEmpty()) {
            throw new Exception("Empty YouTube URL");
        }
        String safeRole = safeName(role);
        File songDir = new File(ctx.getFilesDir(), "cadence-data/songs/" + safeName(songId));
        if (!songDir.exists() && !songDir.mkdirs()) {
            throw new Exception("Cannot create song folder: " + songDir.getAbsolutePath());
        }

        // Remove stale files for this role
        File[] existing = songDir.listFiles();
        if (existing != null) {
            for (File f : existing) {
                if (f.getName().startsWith(safeRole + ".")) f.delete();
            }
        }

        // 1) Primary: NewPipeExtractor direct progressive audio stream download
        String newPipeErr = null;
        Throwable initErr = CadenceApp.getNewPipeInitError();
        if (initErr != null) {
            newPipeErr = "init: " + CadenceApp.describeThrowable(initErr);
        } else {
            try {
                if (progress != null) progress.onProgress(5, "Resolving audio stream (NewPipe)…");
                StreamExtractor extractor = ServiceList.YouTube.getStreamExtractor(url.trim());
                extractor.fetchPage();
                List<AudioStream> streams = extractor.getAudioStreams();
                List<AudioStream> candidates = new ArrayList<>();
                for (AudioStream s : streams) {
                    String content = s.getContent();
                    if (content == null || content.isEmpty() || !s.isUrl()) continue;
                    if (s.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP) continue;
                    String suffix = s.getFormat() != null ? s.getFormat().getSuffix() : "";
                    if ("m4a".equalsIgnoreCase(suffix) || "webm".equalsIgnoreCase(suffix)) {
                        candidates.add(s);
                    }
                }
                candidates.sort((a, b) -> {
                    String sa = a.getFormat() != null ? a.getFormat().getSuffix() : "";
                    String sb = b.getFormat() != null ? b.getFormat().getSuffix() : "";
                    int scoreA = ("m4a".equalsIgnoreCase(sa) ? 1000 : 500) + Math.max(0, a.getAverageBitrate());
                    int scoreB = ("m4a".equalsIgnoreCase(sb) ? 1000 : 500) + Math.max(0, b.getAverageBitrate());
                    return Integer.compare(scoreB, scoreA);
                });

                if (candidates.isEmpty()) {
                    newPipeErr = "No progressive m4a/webm audio streams found (" + streams.size() + " total)";
                } else {
                    String lastStreamErr = null;
                    Map<String, String> headers = youtubeDownloadHeaders();
                    for (int i = 0; i < Math.min(candidates.size(), 4); i++) {
                        AudioStream s = candidates.get(i);
                        String ext = s.getFormat() != null ? s.getFormat().getSuffix() : "m4a";
                        File dest = new File(songDir, safeRole + "." + ext);
                        try {
                            OkHttpDownloader.getInstance().downloadToFile(
                                    s.getContent(),
                                    dest,
                                    headers,
                                    false,
                                    (rec, tot) -> {
                                        if (progress != null && tot > 0) {
                                            int pct = Math.min(99, Math.round((rec * 100f) / tot));
                                            progress.onProgress(pct, "Downloading audio (NewPipe)… " + pct + "%");
                                        }
                                    }
                            );
                            if (dest.exists() && dest.length() > 10_000) {
                                if (progress != null) progress.onProgress(100, "Downloaded");
                                JSObject res = new JSObject();
                                res.put("path", dest.getAbsolutePath());
                                res.put("engine", "newpipe");
                                return res;
                            }
                            if (dest.exists()) dest.delete();
                            lastStreamErr = "Downloaded file too small";
                        } catch (Throwable st) {
                            lastStreamErr = CadenceApp.describeThrowable(st);
                            if (dest.exists()) dest.delete();
                            Log.w(TAG, "NewPipe stream #" + i + " failed: " + lastStreamErr);
                        }
                    }
                    newPipeErr = lastStreamErr != null ? lastStreamErr : "All candidate streams failed";
                }
            } catch (Throwable t) {
                newPipeErr = CadenceApp.describeThrowable(t);
                Log.w(TAG, "NewPipe download failed, falling back to yt-dlp: " + newPipeErr, t);
            }
        }

        // 2) Fallback: youtubedl-android (yt-dlp)
        String ytDlpErr = "Unknown error";
        try {
            if (progress != null) progress.onProgress(8, "Trying yt-dlp fallback…");
            CadenceApp.ensureYoutubeDL(ctx);
            String template = new File(songDir, safeRole + ".%(ext)s").getAbsolutePath();
            String formatSpec = "bestaudio[ext=m4a][protocol^=http]/bestaudio[ext=webm][protocol^=http]/bestaudio[protocol^=http]/bestaudio";

            for (int attempt = 0; attempt < 2; attempt++) {
                YoutubeDLRequest req = new YoutubeDLRequest(url.trim());
                req.addOption("-f", formatSpec);
                req.addOption("--no-playlist");
                req.addOption("--no-warnings");
                if (attempt == 1) req.addOption("--force-ipv4");
                req.addOption("-o", template);

                try {
                    YoutubeDLResponse ytRes = YoutubeDL.getInstance().execute(
                            req,
                            "cadence_" + safeName(songId) + "_" + safeRole + "_" + attempt,
                            (pct, eta, line) -> {
                                if (progress != null && pct >= 0) {
                                    progress.onProgress(Math.min(99, Math.round(pct)), "Downloading (yt-dlp fallback)… " + Math.round(pct) + "%");
                                }
                                return kotlin.Unit.INSTANCE;
                            }
                    );
                    File found = findCompletedRoleFile(songDir, safeRole);
                    if (found != null) {
                        if (progress != null) progress.onProgress(100, "Downloaded");
                        JSObject res = new JSObject();
                        res.put("path", found.getAbsolutePath());
                        res.put("engine", "yt-dlp");
                        return res;
                    }
                    String errOut = ytRes.getErr() != null ? ytRes.getErr().trim() : "";
                    ytDlpErr = errOut.isEmpty() ? "No audio file produced" : truncate(errOut, 220);
                } catch (Throwable at) {
                    ytDlpErr = truncate(CadenceApp.describeThrowable(at), 260);
                    Log.w(TAG, "yt-dlp attempt " + attempt + " failed: " + ytDlpErr, at);
                }
            }
        } catch (Throwable t) {
            ytDlpErr = truncate(CadenceApp.describeThrowable(t), 260);
            Log.e(TAG, "yt-dlp fallback init/exec failed: " + ytDlpErr, t);
        }

        throw new Exception("NewPipe: " + truncate(newPipeErr, 180) + " | yt-dlp: " + truncate(ytDlpErr, 220));
    }

    private static File findCompletedRoleFile(File dir, String safeRole) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        for (File f : files) {
            String n = f.getName();
            if (n.startsWith(safeRole + ".")
                    && !n.endsWith(".part")
                    && !n.endsWith(".ytdl")
                    && !n.endsWith(".temp")
                    && f.length() > 10_000) {
                return f;
            }
        }
        return null;
    }

    private static String truncate(String s, int max) {
        if (s == null) return "null";
        String clean = s.replaceAll("\\s+", " ").trim();
        return clean.length() <= max ? clean : clean.substring(0, max - 1) + "…";
    }

    public static String updateYtDlp(Context ctx) throws Exception {
        CadenceApp.ensureYoutubeDL(ctx);
        YoutubeDL.UpdateStatus status = YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel._STABLE);
        return status != null ? status.name() : "DONE";
    }
}
