package app.cadence.studio;

import android.content.Context;
import android.content.SharedPreferences;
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

/**
 * Android YouTube search & audio downloader powered solely by youtubedl-android (yt-dlp):
 *   - Search via `--flat-playlist --dump-json` (passes cookies.txt if imported).
 *   - Audio download via a 3-step client fallback ladder (default, tv/mweb/web_embedded,
 *     android_vr/ios/mweb) with HTTP-progressive preference, IPv4 retry, and optional cookies.txt.
 */
public class YouTubeService {
    private static final String TAG = "YouTubeService";
    private static final String PREFS_NAME = "cadence_ytdlp";
    private static final String PREF_CHANNEL = "channel";
    private static final String COOKIES_REL_PATH = "cadence-data/yt-cookies.txt";
    private static final String FORMAT_SPEC =
            "bestaudio[ext=m4a][protocol^=http]/bestaudio[ext=webm][protocol^=http]/bestaudio[protocol^=http]/bestaudio";

    public interface DownloadProgressListener {
        void onProgress(int pct, String stage);
    }

    public static File getCookiesFile(Context ctx) {
        return new File(ctx.getFilesDir(), COOKIES_REL_PATH);
    }

    public static String getSavedChannel(Context ctx) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String ch = prefs.getString(PREF_CHANNEL, "stable");
        return "nightly".equalsIgnoreCase(ch) ? "nightly" : "stable";
    }

    private static void saveChannel(Context ctx, String channel) {
        SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(PREF_CHANNEL, channel).apply();
    }

    private static long dirSize(File dir) {
        if (dir == null || !dir.exists()) return 0L;
        if (dir.isFile()) return dir.length();
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        long total = 0L;
        for (File c : children) total += dirSize(c);
        return total;
    }

    private static void cleanupPartialRoleFiles(File dir, String safeRole) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            String n = f.getName();
            if (n.startsWith(safeRole + ".")
                    && (n.endsWith(".part") || n.endsWith(".ytdl") || n.endsWith(".temp"))) {
                f.delete();
            }
        }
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

    public static JSObject search(Context ctx, String query, String kind, int limit) throws Exception {
        String ytDlpErr;
        try {
            CadenceApp.ensureYoutubeDL(ctx);
            YoutubeDLRequest req = new YoutubeDLRequest("ytsearch" + Math.max(limit, 6) + ":" + query);
            req.addOption("--flat-playlist");
            req.addOption("--dump-json");
            req.addOption("--no-warnings");
            File cookies = getCookiesFile(ctx);
            if (cookies.exists() && cookies.length() > 0) {
                req.addOption("--cookies", cookies.getAbsolutePath());
            }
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
            Log.e(TAG, "yt-dlp search failed: " + ytDlpErr, t);
        }

        throw new Exception("yt-dlp: " + truncate(ytDlpErr, 360));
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

        // youtubedl-android (yt-dlp) multi-step client ladder
        // NOTE: youtubedl-android 0.18.1 automatically injects `--js-runtimes quickjs:<path>`,
        // so we intentionally do not pass a bare `--js-runtimes quickjs` override here.
        String ytDlpErr = "Unknown error";
        try {
            if (progress != null) progress.onProgress(5, "Starting yt-dlp download…");
            CadenceApp.ensureYoutubeDL(ctx);
            String template = new File(songDir, safeRole + ".%(ext)s").getAbsolutePath();
            File cookies = getCookiesFile(ctx);
            boolean hasCookies = cookies.exists() && cookies.length() > 0;

            String[] labels = { "default", "tv/mweb/web_embedded", "android_vr/ios/mweb" };
            String[] clientArgs = {
                null,
                "youtube:player_client=tv,mweb,web_embedded",
                "youtube:player_client=android_vr,ios,mweb"
            };
            boolean[] forceIpv4 = { false, true, true };
            List<String> attemptErrors = new ArrayList<>();

            for (int attempt = 0; attempt < clientArgs.length; attempt++) {
                cleanupPartialRoleFiles(songDir, safeRole);
                YoutubeDLRequest req = new YoutubeDLRequest(url.trim());
                req.addOption("-f", FORMAT_SPEC);
                req.addOption("--no-playlist");
                req.addOption("--no-warnings");
                req.addOption("--retries", "3");
                req.addOption("--fragment-retries", "3");
                if (clientArgs[attempt] != null) {
                    req.addOption("--extractor-args", clientArgs[attempt]);
                }
                if (forceIpv4[attempt]) {
                    req.addOption("--force-ipv4");
                }
                if (hasCookies) {
                    req.addOption("--cookies", cookies.getAbsolutePath());
                }
                req.addOption("-o", template);

                final String label = labels[attempt];
                try {
                    YoutubeDLResponse ytRes = YoutubeDL.getInstance().execute(
                            req,
                            "cadence_" + safeName(songId) + "_" + safeRole + "_" + attempt,
                            (pct, eta, line) -> {
                                if (progress != null && pct >= 0) {
                                    progress.onProgress(
                                            Math.min(99, Math.round(pct)),
                                            "Downloading (yt-dlp " + label + ")… " + Math.round(pct) + "%"
                                    );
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
                    String msg = errOut.isEmpty() ? "No audio file produced" : truncate(errOut, 180);
                    attemptErrors.add(label + ": " + msg);
                } catch (Throwable at) {
                    String msg = truncate(CadenceApp.describeThrowable(at), 180);
                    attemptErrors.add(label + ": " + msg);
                    Log.w(TAG, "yt-dlp attempt " + attempt + " (" + label + ") failed: " + msg, at);
                }
            }
            if (!attemptErrors.isEmpty()) {
                ytDlpErr = String.join(" ; ", attemptErrors);
            }
        } catch (Throwable t) {
            ytDlpErr = truncate(CadenceApp.describeThrowable(t), 260);
            Log.e(TAG, "yt-dlp init/exec failed: " + ytDlpErr, t);
        }

        throw new Exception("yt-dlp: " + truncate(ytDlpErr, 480));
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

    public static String updateYtDlp(Context ctx, String channel) throws Exception {
        String norm = "nightly".equalsIgnoreCase(channel) ? "nightly" : "stable";
        saveChannel(ctx, norm);
        CadenceApp.ensureYoutubeDL(ctx);
        YoutubeDL.UpdateChannel target = "nightly".equals(norm)
                ? YoutubeDL.UpdateChannel._NIGHTLY
                : YoutubeDL.UpdateChannel._STABLE;
        YoutubeDL.UpdateStatus status = YoutubeDL.getInstance().updateYoutubeDL(ctx.getApplicationContext(), target);
        return status != null ? status.name() : "DONE";
    }

    public static JSObject getYtDlpInfo(Context ctx) {
        Context appCtx = ctx.getApplicationContext();
        String version = "";
        try {
            String v = YoutubeDL.getInstance().version(appCtx);
            if (v != null) version = v.trim();
        } catch (Throwable ignored) {}

        long sizeBytes = dirSize(new File(appCtx.getNoBackupFilesDir(), "youtubedl-android"));
        File filesYtdlp = new File(appCtx.getFilesDir(), "youtubedl-android");
        if (filesYtdlp.exists()) {
            sizeBytes += dirSize(filesYtdlp);
        }
        if (sizeBytes <= 0L) {
            String nativeDir = appCtx.getApplicationInfo().nativeLibraryDir;
            if (nativeDir != null) {
                File[] libs = new File(nativeDir).listFiles();
                if (libs != null) {
                    for (File lib : libs) {
                        String n = lib.getName().toLowerCase(Locale.ROOT);
                        if (n.contains("python") || n.contains("qjs") || n.contains("ytdlp")) {
                            sizeBytes += lib.length();
                        }
                    }
                }
            }
        }

        File cookies = getCookiesFile(appCtx);
        boolean hasCookies = cookies.exists() && cookies.length() > 0L;

        JSObject ret = new JSObject();
        ret.put("version", version);
        ret.put("sizeBytes", sizeBytes);
        ret.put("hasCookies", hasCookies);
        ret.put("channel", getSavedChannel(appCtx));
        return ret;
    }
}
