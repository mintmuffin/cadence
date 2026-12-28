package app.cadence.studio;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "CadenceNative")
public class CadenceNativePlugin extends Plugin {
    private final ExecutorService executor = Executors.newCachedThreadPool();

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
        return name.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "0.1.0");
            ret.put("versionCode", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read app version: " + e.getMessage());
        }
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

                // Copy audio file into persistent app storage so playback works after restart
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
            } catch (Exception e) {
                call.reject("File import failed: " + e.getMessage());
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
                byte[] pic = mmr.getEmbeddedPicture();
                if (pic != null && pic.length > 0) {
                    ret.put("coverDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(pic, Base64.NO_WRAP));
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Metadata extraction failed: " + e.getMessage());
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
                call.reject("SwiftF0 failed: " + t.getMessage());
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
                call.reject("YouTube search failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void downloadYouTubeAudio(PluginCall call) {
        String url = call.getString("url", "");
        String songId = call.getString("songId", "song");
        String role = call.getString("role", "full");
        executor.execute(() -> {
            try {
                call.resolve(YouTubeService.downloadAudio(getContext(), url, songId, role));
            } catch (Throwable t) {
                call.reject("YouTube download failed: " + t.getMessage());
            }
        });
    }

    @PluginMethod
    public void updateYtDlp(PluginCall call) {
        executor.execute(() -> {
            try {
                String st = YouTubeService.updateYtDlp(getContext());
                JSObject ret = new JSObject();
                ret.put("status", st);
                call.resolve(ret);
            } catch (Throwable t) {
                call.reject("yt-dlp update failed: " + t.getMessage());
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
                JSObject err = new JSObject();
                err.put("id", id);
                err.put("state", "error");
                err.put("receivedBytes", 0);
                err.put("totalBytes", 0);
                err.put("pct", 0);
                err.put("error", t.getMessage());
                notifyListeners("assetProgress", err);
                call.reject("Download failed: " + t.getMessage());
            }
        });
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
                JSObject ready = new JSObject();
                ready.put("state", "ready");
                ready.put("pct", 100);
                notifyListeners("updateProgress", ready);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
                    Intent perm = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getContext().getPackageName()));
                    perm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(perm);
                    call.resolve();
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        apkFile
                );
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(apkUri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(install);
                call.resolve();
            } catch (Throwable t) {
                JSObject err = new JSObject();
                err.put("state", "error");
                err.put("error", t.getMessage());
                notifyListeners("updateProgress", err);
                call.reject("APK update failed: " + t.getMessage());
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
            call.reject("Could not open link: " + e.getMessage());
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
                call.reject("Export failed: " + t.getMessage());
            }
        });
    }
}
