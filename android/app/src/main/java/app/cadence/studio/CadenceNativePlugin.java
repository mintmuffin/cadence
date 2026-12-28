package app.cadence.studio;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.atilika.kuromoji.ipadic.Token;
import com.atilika.kuromoji.ipadic.Tokenizer;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "CadenceNative")
public class CadenceNativePlugin extends Plugin {
    private static final String TAG = "CadenceNative";
    private static final long MAX_COOKIES_BYTES = 5L * 1024L * 1024L;
    private static final Object KUROMOJI_LOCK = new Object();
    private static volatile Tokenizer kuromojiTokenizer = null;
    private final ExecutorService executor = Executors.newFixedThreadPool(4);
    public static volatile File pendingInstallApk = null;

    private static Tokenizer getKuromojiTokenizer() {
        Tokenizer local = kuromojiTokenizer;
        if (local == null) {
            synchronized (KUROMOJI_LOCK) {
                local = kuromojiTokenizer;
                if (local == null) {
                    local = new Tokenizer();
                    kuromojiTokenizer = local;
                }
            }
        }
        return local;
    }

    private String queryDisplayName(Uri uri) {
        String name = "file";
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception ignored) {}
        return name != null ? name : "file";
    }

    private String safeName(String name) {
        return (name == null ? "file" : name).replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    private long dirSize(File dir) {
        if (dir == null || !dir.exists()) return 0;
        if (dir.isFile()) return dir.length();
        File[] children = dir.listFiles();
        if (children == null) return 0;
        long total = 0;
        for (File c : children) total += dirSize(c);
        return total;
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "0.1.2");
            ret.put("versionCode", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read app version: " + CadenceApp.describeThrowable(e));
        }
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject ret = new JSObject();
        if (MainActivity.pendingShareType != null && MainActivity.pendingShareValue != null) {
            ret.put("type", MainActivity.pendingShareType);
            ret.put("value", MainActivity.pendingShareValue);
            MainActivity.pendingShareType = null;
            MainActivity.pendingShareValue = null;
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void getStorageBytes(PluginCall call) {
        executor.execute(() -> {
            File root = new File(getContext().getFilesDir(), "cadence-data");
            File cache = getContext().getCacheDir();
            JSObject ret = new JSObject();
            ret.put("dataBytes", dirSize(root));
            ret.put("cacheBytes", dirSize(cache));
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void clearCache(PluginCall call) {
        executor.execute(() -> {
            File cache = getContext().getCacheDir();
            deleteChildren(cache);
            File imports = new File(getContext().getFilesDir(), "cadence-data/imports");
            deleteChildren(imports);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    private void deleteChildren(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (f.isDirectory()) deleteChildren(f);
            f.delete();
        }
    }

    @PluginMethod
    public void getMicPermissionStatus(PluginCall call) {
        int res = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO);
        JSObject ret = new JSObject();
        ret.put("granted", res == PackageManager.PERMISSION_GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open settings: " + CadenceApp.describeThrowable(e));
        }
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                if (enabled) act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void haptic(PluginCall call) {
        String style = call.getString("style", "light");
        Activity act = getActivity();
        if (act != null) {
            act.runOnUiThread(() -> {
                try {
                    if ("success".equals(style) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        Vibrator v = (Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
                        if (v != null && v.hasVibrator()) {
                            v.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK));
                            return;
                        }
                    }
                    int code = "medium".equals(style)
                            ? HapticFeedbackConstants.LONG_PRESS
                            : HapticFeedbackConstants.KEYBOARD_TAP;
                    act.getWindow().getDecorView().performHapticFeedback(code);
                } catch (Throwable ignored) {}
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void pickFile(PluginCall call) {
        String accept = call.getString("accept", "*/*");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (accept != null && accept.startsWith("audio/")) {
            intent.setType("audio/*");
        } else {
            intent.setType("*/*");
        }
        startActivityForResult(call, intent, "onFilePicked");
    }

    @ActivityCallback
    private void onFilePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("canceled", true);
            call.resolve(ret);
            return;
        }
        Uri uri = result.getData().getData();
        String kind = call.getString("kind", "audio");
        executor.execute(() -> {
            try {
                String name = queryDisplayName(uri);
                ContentResolver cr = getContext().getContentResolver();
                JSObject ret = new JSObject();
                ret.put("canceled", false);
                ret.put("name", name);

                if ("text".equals(kind)) {
                    try (InputStream is = cr.openInputStream(uri);
                         ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
                        ret.put("content", new String(bos.toByteArray(), StandardCharsets.UTF_8));
                    }
                    ret.put("path", name);
                    call.resolve(ret);
                    return;
                }

                if ("binary".equals(kind)) {
                    try (InputStream is = cr.openInputStream(uri);
                         ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[8192];
                        int n;
                        while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
                        ret.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                    }
                    ret.put("path", name);
                    call.resolve(ret);
                    return;
                }

                File importDir = new File(getContext().getFilesDir(), "cadence-data/imports");
                if (!importDir.exists()) importDir.mkdirs();
                File dest = new File(importDir, System.currentTimeMillis() + "_" + safeName(name));
                try (InputStream is = cr.openInputStream(uri); FileOutputStream os = new FileOutputStream(dest)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) os.write(buf, 0, n);
                }
                ret.put("path", dest.getAbsolutePath());
                call.resolve(ret);
            } catch (Throwable e) {
                Log.e(TAG, "File import failed", e);
                call.reject("File import failed: " + CadenceApp.describeThrowable(e));
            }
        });
    }

    @PluginMethod
    public void copyContentUriToImport(PluginCall call) {
        String uriStr = call.getString("uri", "");
        executor.execute(() -> {
            try {
                Uri uri = Uri.parse(uriStr);
                String name = queryDisplayName(uri);
                File importDir = new File(getContext().getFilesDir(), "cadence-data/imports");
                if (!importDir.exists()) importDir.mkdirs();
                File dest = new File(importDir, System.currentTimeMillis() + "_" + safeName(name));
                try (InputStream is = getContext().getContentResolver().openInputStream(uri);
                     FileOutputStream os = new FileOutputStream(dest)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) os.write(buf, 0, n);
                }
                JSObject ret = new JSObject();
                ret.put("path", dest.getAbsolutePath());
                ret.put("name", name);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("Import shared audio failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void moveImportedFile(PluginCall call) {
        String sourcePath = call.getString("sourcePath", "");
        String songId = safeName(call.getString("songId", "song"));
        String role = safeName(call.getString("role", "full"));
        executor.execute(() -> {
            try {
                File src = new File(sourcePath);
                if (!src.exists()) throw new Exception("Source file not found");
                String n = src.getName();
                int dot = n.lastIndexOf('.');
                String ext = dot >= 0 ? n.substring(dot) : ".mp3";
                File songDir = new File(getContext().getFilesDir(), "cadence-data/songs/" + songId);
                if (!songDir.exists()) songDir.mkdirs();
                File dest = new File(songDir, role + ext);
                if (src.getAbsolutePath().equals(dest.getAbsolutePath())) {
                    JSObject ret = new JSObject();
                    ret.put("path", dest.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }
                if (dest.exists()) dest.delete();
                if (!src.renameTo(dest)) {
                    try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dest)) {
                        byte[] buf = new byte[16384];
                        int r;
                        while ((r = in.read(buf)) != -1) out.write(buf, 0, r);
                    }
                    src.delete();
                }
                JSObject ret = new JSObject();
                ret.put("path", dest.getAbsolutePath());
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("Move file failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void extractMetadata(PluginCall call) {
        String path = call.getString("path", "");
        if (path == null || path.isEmpty()) {
            call.reject("Missing file path");
            return;
        }
        executor.execute(() -> {
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            try {
                mmr.setDataSource(path);
                String title = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                String artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                String album = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
                String durMsStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                int durSec = 0;
                if (durMsStr != null) {
                    try { durSec = Math.round(Long.parseLong(durMsStr) / 1000f); } catch (Exception ignored) {}
                }
                String baseName = new File(path).getName().replaceFirst("\\.[^.]+$", "");
                JSObject ret = new JSObject();
                ret.put("title", (title != null && !title.trim().isEmpty()) ? title.trim() : baseName);
                ret.put("artist", (artist != null && !artist.trim().isEmpty()) ? artist.trim() : "Unknown Artist");
                if (album != null && !album.trim().isEmpty()) ret.put("album", album.trim());
                ret.put("durationSec", durSec);

                // Downscale embedded artwork to max 400px JPEG so library.json stays super lean!
                byte[] pic = mmr.getEmbeddedPicture();
                if (pic != null && pic.length > 0) {
                    Bitmap bmp = BitmapFactory.decodeByteArray(pic, 0, pic.length);
                    if (bmp != null) {
                        int maxSide = 400;
                        int w = bmp.getWidth();
                        int h = bmp.getHeight();
                        if (w > maxSide || h > maxSide) {
                            float scale = maxSide / (float) Math.max(w, h);
                            bmp = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), true);
                        }
                        ByteArrayOutputStream bos = new ByteArrayOutputStream();
                        bmp.compress(Bitmap.CompressFormat.JPEG, 82, bos);
                        ret.put("coverDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                    }
                }
                call.resolve(ret);
            } catch (Throwable e) {
                Log.w(TAG, "Metadata extraction failed", e);
                call.reject("Metadata extraction failed: " + CadenceApp.describeThrowable(e));
            } finally {
                try { mmr.release(); } catch (Exception ignored) {}
            }
        });
    }

    @PluginMethod
    public void extractSwiftF0(PluginCall call) {
        String pcmB64 = call.getString("pcmBase64", "");
        String instB64 = call.getString("instBase64");
        float fmin = call.getFloat("fmin", 85f);
        float fmax = call.getFloat("fmax", 1100f);
        executor.execute(() -> {
            try {
                byte[] pcmBytes = Base64.decode(pcmB64, Base64.DEFAULT);
                byte[] instBytes = (instB64 != null && !instB64.isEmpty()) ? Base64.decode(instB64, Base64.DEFAULT) : null;
                JSObject out = SwiftF0Runner.extract(getContext(), pcmBytes, instBytes, fmin, fmax);
                call.resolve(out);
            } catch (Throwable t) {
                Log.e(TAG, "SwiftF0 failed", t);
                call.reject("SwiftF0 failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void searchYouTube(PluginCall call) {
        String query = call.getString("query", "");
        String kind = call.getString("kind", "full");
        int limit = call.getInt("limit", 6);
        if (query == null || query.trim().isEmpty()) {
            call.reject("Empty search query");
            return;
        }
        executor.execute(() -> {
            try {
                call.resolve(YouTubeService.search(getContext(), query.trim(), kind, limit));
            } catch (Throwable t) {
                Log.e(TAG, "YouTube search failed", t);
                call.reject("YouTube search failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void downloadYouTubeAudio(PluginCall call) {
        String url = call.getString("url", "");
        String songId = call.getString("songId", "song");
        String role = call.getString("role", "full");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Empty YouTube URL");
            return;
        }
        executor.execute(() -> {
            try {
                call.resolve(YouTubeService.downloadAudio(getContext(), url, songId, role, (pct, stage) -> {
                    JSObject ev = new JSObject();
                    ev.put("role", role);
                    ev.put("pct", pct);
                    ev.put("stage", stage);
                    notifyListeners("ytDownloadProgress", ev);
                }));
            } catch (Throwable t) {
                Log.e(TAG, "YouTube download failed", t);
                call.reject("YouTube download failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void tokenizeJapanese(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("tokens", new JSArray());
            call.resolve(ret);
            return;
        }
        executor.execute(() -> {
            try {
                Tokenizer tokenizer = getKuromojiTokenizer();
                List<Token> parsed = tokenizer.tokenize(text);
                JSArray arr = new JSArray();
                for (Token t : parsed) {
                    JSObject row = new JSObject();
                    row.put("surface", t.getSurface() != null ? t.getSurface() : "");
                    row.put("reading", t.getReading() != null ? t.getReading() : "");
                    row.put("pos", t.getPartOfSpeechLevel1() != null ? t.getPartOfSpeechLevel1() : "");
                    row.put("posDetail1", t.getPartOfSpeechLevel2() != null ? t.getPartOfSpeechLevel2() : "");
                    arr.put(row);
                }
                JSObject ret = new JSObject();
                ret.put("tokens", arr);
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "Japanese tokenization failed", t);
                call.reject("Tokenize failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void getYtDlpInfo(PluginCall call) {
        executor.execute(() -> {
            try {
                call.resolve(YouTubeService.getYtDlpInfo(getContext()));
            } catch (Throwable t) {
                Log.e(TAG, "getYtDlpInfo failed", t);
                call.reject("yt-dlp info failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void updateYtDlp(PluginCall call) {
        String channel = call.getString("channel", "stable");
        executor.execute(() -> {
            try {
                String st = YouTubeService.updateYtDlp(getContext(), channel);
                JSObject info = YouTubeService.getYtDlpInfo(getContext());
                JSObject ret = new JSObject();
                ret.put("status", st);
                ret.put("version", info.optString("version", ""));
                ret.put("sizeBytes", info.optLong("sizeBytes", 0L));
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "yt-dlp update failed", t);
                call.reject("yt-dlp update failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void importCookiesTxt(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.setType("text/plain");
        startActivityForResult(call, intent, "onCookiesPicked");
    }

    @ActivityCallback
    private void onCookiesPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("imported", false);
            ret.put("name", "");
            call.resolve(ret);
            return;
        }
        Uri uri = result.getData().getData();
        executor.execute(() -> {
            File dest = YouTubeService.getCookiesFile(getContext());
            File tmp = new File(dest.getAbsolutePath() + ".tmp");
            try {
                String name = queryDisplayName(uri);
                File parent = dest.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new Exception("Cannot create directory: " + parent.getAbsolutePath());
                }
                if (tmp.exists()) tmp.delete();
                long total = 0L;
                try (InputStream is = getContext().getContentResolver().openInputStream(uri);
                     FileOutputStream os = new FileOutputStream(tmp)) {
                    if (is == null) throw new Exception("Could not open selected file");
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_COOKIES_BYTES) {
                            throw new Exception("cookies.txt exceeds 5 MB limit");
                        }
                        os.write(buf, 0, n);
                    }
                }
                if (total == 0L) {
                    tmp.delete();
                    throw new Exception("Selected cookies file is empty");
                }
                if (dest.exists()) dest.delete();
                if (!tmp.renameTo(dest)) {
                    throw new Exception("Failed to save cookies.txt");
                }
                JSObject ret = new JSObject();
                ret.put("imported", true);
                ret.put("name", name);
                call.resolve(ret);
            } catch (Throwable t) {
                if (tmp.exists()) tmp.delete();
                Log.e(TAG, "cookies.txt import failed", t);
                call.reject("Cookies import failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void clearCookies(PluginCall call) {
        executor.execute(() -> {
            try {
                File cookies = YouTubeService.getCookiesFile(getContext());
                if (cookies.exists()) cookies.delete();
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "clearCookies failed", t);
                call.reject("Clear cookies failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void downloadAsset(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        String relPath = call.getString("relPath", "");
        String expectedSha = call.getString("sha256");
        executor.execute(() -> {
            try {
                File dest = new File(getContext().getFilesDir(), relPath);
                String shaHex = OkHttpDownloader.getInstance().downloadToFile(
                        url,
                        dest,
                        null,
                        expectedSha != null && !expectedSha.isEmpty(),
                        (received, total) -> {
                            JSObject p = new JSObject();
                            p.put("id", id);
                            p.put("state", "downloading");
                            p.put("receivedBytes", received);
                            p.put("totalBytes", total);
                            p.put("pct", total > 0 ? Math.min(99, Math.round((received * 100f) / total)) : 0);
                            notifyListeners("assetProgress", p);
                        }
                );
                if (expectedSha != null && !expectedSha.isEmpty() && !expectedSha.equalsIgnoreCase(shaHex)) {
                    dest.delete();
                    throw new Exception("SHA-256 checksum mismatch for " + id);
                }
                JSObject done = new JSObject();
                done.put("id", id);
                done.put("state", "done");
                done.put("receivedBytes", dest.length());
                done.put("totalBytes", dest.length());
                done.put("pct", 100);
                notifyListeners("assetProgress", done);

                JSObject ret = new JSObject();
                ret.put("path", dest.getAbsolutePath());
                ret.put("sizeBytes", dest.length());
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "Asset download failed", t);
                String msg = CadenceApp.describeThrowable(t);
                JSObject err = new JSObject();
                err.put("id", id);
                err.put("state", "error");
                err.put("receivedBytes", 0);
                err.put("totalBytes", 0);
                err.put("pct", 0);
                err.put("error", msg);
                notifyListeners("assetProgress", err);
                call.reject("Download failed: " + msg);
            }
        });
    }

    public static void launchPendingApkInstall(Context ctx) {
        File apk = pendingInstallApk;
        if (apk == null || !apk.exists()) return;
        pendingInstallApk = null;
        try {
            Uri apkUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(install);
        } catch (Throwable t) {
            Log.e(TAG, "launchPendingApkInstall failed", t);
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String url = call.getString("url", "");
        String fileName = safeName(call.getString("fileName", "cadence-update.apk"));
        executor.execute(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                File apkFile = new File(dir, fileName);

                // Reuse cached APK if already downloaded completely
                if (!apkFile.exists() || apkFile.length() < 5_000_000) {
                    OkHttpDownloader.getInstance().downloadToFile(
                            url,
                            apkFile,
                            null,
                            false,
                            (received, total) -> {
                                JSObject p = new JSObject();
                                p.put("state", "downloading");
                                p.put("pct", total > 0 ? Math.min(99, Math.round((received * 100f) / total)) : 0);
                                notifyListeners("updateProgress", p);
                            }
                    );
                }

                JSObject ready = new JSObject();
                ready.put("state", "ready");
                ready.put("pct", 100);
                notifyListeners("updateProgress", ready);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
                    pendingInstallApk = apkFile;
                    Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getContext().getPackageName()));
                    perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(perm);
                    call.resolve();
                    return;
                }

                pendingInstallApk = apkFile;
                launchPendingApkInstall(getContext());
                call.resolve();
            } catch (Throwable t) {
                Log.e(TAG, "APK update failed", t);
                String msg = CadenceApp.describeThrowable(t);
                JSObject err = new JSObject();
                err.put("state", "error");
                err.put("error", msg);
                notifyListeners("updateProgress", err);
                call.reject("APK update failed: " + msg);
            }
        });
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        String sourcePath = call.getString("path", "");
        String mime = call.getString("mime", "audio/*");
        String title = call.getString("title", "Share from Cadence");
        try {
            File src = new File(sourcePath);
            if (!src.exists()) {
                call.reject("File not found");
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", src);
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mime);
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Throwable t) {
            call.reject("Share failed: " + CadenceApp.describeThrowable(t));
        }
    }

    @PluginMethod
    public void saveTextExport(PluginCall call) {
        String text = call.getString("content", "");
        String defaultName = safeName(call.getString("defaultName", "lyrics.lrc"));
        executor.execute(() -> {
            try {
                byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, defaultName);
                    values.put(MediaStore.Downloads.MIME_TYPE, "text/plain");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Cadence");
                    Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new Exception("Could not create Downloads entry.");
                    try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                        out.write(bytes);
                    }
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Cadence");
                    if (!dir.exists()) dir.mkdirs();
                    try (FileOutputStream out = new FileOutputStream(new File(dir, defaultName))) {
                        out.write(bytes);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("name", "Downloads/Cadence/" + defaultName);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("Export failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            call.reject("Invalid URL");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open link: " + CadenceApp.describeThrowable(e));
        }
    }

    @PluginMethod
    public void saveExportFile(PluginCall call) {
        String sourcePath = call.getString("sourcePath", "");
        String defaultName = safeName(call.getString("defaultName", "cadence_export.wav"));
        executor.execute(() -> {
            try {
                File src = new File(sourcePath);
                if (!src.exists()) throw new Exception("Source file not found.");
                String mime = defaultName.endsWith(".m4a") ? "audio/mp4"
                        : defaultName.endsWith(".webm") ? "audio/webm" : "audio/wav";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, defaultName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Cadence");
                    Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new Exception("Could not create Downloads entry.");
                    try (InputStream in = new FileInputStream(src);
                         OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    }
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Cadence");
                    if (!dir.exists()) dir.mkdirs();
                    File dst = new File(dir, defaultName);
                    try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("name", "Downloads/Cadence/" + defaultName);
                call.resolve(ret);
            } catch (Throwable t) {
                Log.e(TAG, "Export failed", t);
                call.reject("Export failed: " + CadenceApp.describeThrowable(t));
            }
        });
    }
}
