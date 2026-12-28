package app.cadence.studio;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import okhttp3.Headers;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.ResponseBody;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;

public class OkHttpDownloader extends Downloader {
    public interface ProgressCallback {
        void onProgress(long received, long total);
    }

    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static volatile OkHttpDownloader instance;
    private final OkHttpClient client;

    private OkHttpDownloader() {
        this.client = new OkHttpClient.Builder()
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(35, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .build();
    }

    public static OkHttpDownloader getInstance() {
        if (instance == null) {
            synchronized (OkHttpDownloader.class) {
                if (instance == null) {
                    instance = new OkHttpDownloader();
                }
            }
        }
        return instance;
    }

    @Override
    public Response execute(@NonNull org.schabi.newpipe.extractor.downloader.Request req)
            throws IOException, ReCaptchaException {
        String method = req.httpMethod();
        String url = req.url();
        Map<String, List<String>> headers = req.headers();
        byte[] data = req.dataToSend();

        Headers.Builder hb = new Headers.Builder();
        boolean hasUa = false;
        if (headers != null) {
            for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
                if ("user-agent".equalsIgnoreCase(entry.getKey())) hasUa = true;
                for (String v : entry.getValue()) {
                    hb.add(entry.getKey(), v);
                }
            }
        }
        if (!hasUa) {
            hb.add("User-Agent", USER_AGENT);
        }

        RequestBody body = null;
        if (data != null && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
            body = RequestBody.create(data);
        } else if ("POST".equals(method)) {
            body = RequestBody.create(new byte[0]);
        }

        Request okReq = new Request.Builder()
                .url(url)
                .headers(hb.build())
                .method(method, body)
                .build();

        try (okhttp3.Response res = client.newCall(okReq).execute()) {
            if (res.code() == 429) {
                throw new ReCaptchaException("Rate limited (HTTP 429)", url);
            }
            String resBody = res.body() != null ? res.body().string() : "";
            Map<String, List<String>> resHeaders = new HashMap<>();
            for (String name : res.headers().names()) {
                resHeaders.put(name, new ArrayList<>(res.headers().values(name)));
            }
            return new Response(res.code(), res.message(), resHeaders, resBody, res.request().url().toString());
        }
    }

    public String downloadToFile(
            String url,
            File dest,
            @Nullable Map<String, String> extraHeaders,
            boolean computeSha256,
            @Nullable ProgressCallback progress
    ) throws Exception {
        File parent = dest.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();

        File part = new File(dest.getAbsolutePath() + ".part");
        if (part.exists()) part.delete();

        Request.Builder rb = new Request.Builder().url(url).header("User-Agent", USER_AGENT);
        if (extraHeaders != null) {
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                rb.header(e.getKey(), e.getValue());
            }
        }

        MessageDigest sha = computeSha256 ? MessageDigest.getInstance("SHA-256") : null;
        try (okhttp3.Response res = client.newCall(rb.build()).execute()) {
            if (!res.isSuccessful()) {
                throw new IOException("HTTP " + res.code() + " downloading " + url);
            }
            ResponseBody body = res.body();
            if (body == null) throw new IOException("Empty response body");
            long total = body.contentLength();
            long received = 0;
            long lastEmit = 0;

            try (InputStream in = body.byteStream(); FileOutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    if (sha != null) sha.update(buf, 0, n);
                    received += n;
                    if (progress != null) {
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 120 || (total > 0 && received >= total)) {
                            lastEmit = now;
                            progress.onProgress(received, total);
                        }
                    }
                }
            }
        } catch (Exception e) {
            if (part.exists()) part.delete();
            throw e;
        }

        if (dest.exists()) dest.delete();
        if (!part.renameTo(dest)) {
            throw new IOException("Failed to finalize downloaded file: " + dest.getAbsolutePath());
        }

        if (sha == null) return "";
        byte[] digest = sha.digest();
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}
