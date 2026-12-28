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
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;
import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.StreamExtractor;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;

/**
 * Dual-engine YouTube search & audio downloader for Android:
 *   1) Primary: NewPipeExtractor (lightweight native JVM, instant startup)
 *   2) Fallback: youtubedl-android (full yt-dlp whenever NewPipe hits 403/signature/errors)
 */
public class YouTubeService {
    private static final String TAG = "YouTubeService";

    private static String safeName(String s) {
        return s.replaceAll("[^a-zA-Z0-9._-]", "_");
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

    public static JSObject search(Context ctx, String query, String kind, int limit) throws Exception {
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
        } catch (Throwable t) {
            Log.w(TAG, "NewPipe search failed, falling back to yt-dlp: " + t.getMessage());
        }

        // 2) Fallback: youtubedl-android (yt-dlp)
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
                JSObject row = new JSObject();
                row.put("id", id);
                row.put("url", url);
                row.put("title", title);
                row.put("channel", channel);
                row.put("durationSec", Math.max(0, j.optInt("duration", 0)));
                row.put("score", scoreTitle(title, channel, kind));
                row.put("kind", kind);
                list.add(row);
            } catch (Exception ignored) {}
        }
        list.sort(Comparator.comparingInt((JSObject o) -> o.optInt("score", 0)).reversed());
        for (int i = 0; i < Math.min(limit, list.size()); i++) arr.put(list.get(i));
        JSObject res = new JSObject();
        res.put("candidates", arr);
        res.put("engine", "yt-dlp");
        return res;
    }

    public static JSObject downloadAudio(Context ctx, String url, String songId, String role) throws Exception {
        File songDir = new File(ctx.getFilesDir(), "cadence-data/songs/" + safeName(songId));
        if (!songDir.exists()) songDir.mkdirs();

        // Remove stale files for this role
        File[] existing = songDir.listFiles();
        if (existing != null) {
            for (File f : existing) {
                if (f.getName().startsWith(role + ".")) f.delete();
            }
        }

        // 1) Primary: NewPipeExtractor direct stream download
        try {
            StreamExtractor extractor = ServiceList.YouTube.getStreamExtractor(url);
            extractor.fetchPage();
            List<AudioStream> streams = extractor.getAudioStreams();
            AudioStream best = null;
            int bestScore = -1;
            for (AudioStream s : streams) {
                String content = s.getContent();
                if (content == null || content.isEmpty()) continue;
                String suffix = s.getFormat() != null ? s.getFormat().getSuffix() : "";
                boolean isM4a = "m4a".equalsIgnoreCase(suffix);
                boolean isWebm = "webm".equalsIgnoreCase(suffix);
                if (!isM4a && !isWebm) continue;
                int sc = (isM4a ? 1000 : 500) + Math.max(0, s.getAverageBitrate());
                if (sc > bestScore) {
                    bestScore = sc;
                    best = s;
                }
            }
            if (best != null) {
                String ext = best.getFormat() != null ? best.getFormat().getSuffix() : "m4a";
                File dest = new File(songDir, role + "." + ext);
                OkHttpDownloader.getInstance().downloadToFile(best.getContent(), dest, null, false, null);
                if (dest.exists() && dest.length() > 10_000) {
                    JSObject res = new JSObject();
                    res.put("path", dest.getAbsolutePath());
                    res.put("engine", "newpipe");
                    return res;
                }
                if (dest.exists()) dest.delete();
            }
        } catch (Throwable t) {
            Log.w(TAG, "NewPipe download failed, falling back to yt-dlp: " + t.getMessage());
        }

        // 2) Fallback: youtubedl-android (yt-dlp)
        CadenceApp.ensureYoutubeDL(ctx);
        String template = new File(songDir, role + ".%(ext)s").getAbsolutePath();
        YoutubeDLRequest req = new YoutubeDLRequest(url);
        req.addOption("-f", "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio");
        req.addOption("--no-playlist");
        req.addOption("--no-warnings");
        req.addOption("-o", template);
        YoutubeDL.getInstance().execute(req);

        File[] files = songDir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.getName().startsWith(role + ".") && !f.getName().endsWith(".part") && f.length() > 10_000) {
                    JSObject res = new JSObject();
                    res.put("path", f.getAbsolutePath());
                    res.put("engine", "yt-dlp");
                    return res;
                }
            }
        }
        throw new Exception("Both NewPipeExtractor and yt-dlp fallback failed to download audio.");
    }

    public static String updateYtDlp(Context ctx) throws Exception {
        CadenceApp.ensureYoutubeDL(ctx);
        YoutubeDL.UpdateStatus status = YoutubeDL.getInstance().updateYoutubeDL(ctx, YoutubeDL.UpdateChannel._STABLE);
        return status != null ? status.name() : "DONE";
    }
}
