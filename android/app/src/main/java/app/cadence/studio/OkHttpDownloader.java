package app.cadence.studio;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.ProtocolException;
import java.net.UnknownHostException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import okhttp3.ConnectionPool;
import okhttp3.Cookie;
import okhttp3.CookieJar;
import okhttp3.Dns;
import okhttp3.Headers;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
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

    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
    private static final int MAX_RETRIES = 2;
    private static final long[] RETRY_BACKOFF_MS = { 450L, 1000L };

    private static volatile OkHttpDownloader instance;
    private final OkHttpClient client;
    private final OkHttpClient mediaClient;

    private static boolean isRetryableIo(IOException e) {
        if (Thread.currentThread().isInterrupted()) return false;
        return !(e instanceof FileNotFoundException) && !(e instanceof ProtocolException);
    }

    private static boolean sleepBackoff(int attempt) {
        if (attempt >= RETRY_BACKOFF_MS.length) return false;
        try {
            Thread.sleep(RETRY_BACKOFF_MS[attempt]);
            return true;
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private OkHttpDownloader() {
        Map<String, List<Cookie>> cookieStore = new ConcurrentHashMap<>();
        CookieJar jar = new CookieJar() {
            @Override
            public void saveFromResponse(@NonNull HttpUrl url, @NonNull List<Cookie> cookies) {
                cookieStore.compute(url.host(), (h, existing) -> {
                    List<Cookie> next = existing == null ? new ArrayList<>() : new ArrayList<>(existing);
                    for (Cookie c : cookies) {
                        next.removeIf(old -> old.name().equals(c.name()));
                        next.add(c);
                    }
                    return next;
                });
            }

            @NonNull
            @Override
            public List<Cookie> loadForRequest(@NonNull HttpUrl url) {
                List<Cookie> saved = cookieStore.get(url.host());
                return saved != null ? saved : Collections.emptyList();
            }
        };

        Dns ipv4FirstDns = hostname -> {
            List<InetAddress> all = Dns.SYSTEM.lookup(hostname);
            if (all.isEmpty()) throw new UnknownHostException("No addresses for " + hostname);
            List<InetAddress> ipv4 = new ArrayList<>();
            List<InetAddress> other = new ArrayList<>();
            for (InetAddress addr : all) {
                if (addr instanceof Inet4Address) ipv4.add(addr);
                else other.add(addr);
            }
            if (ipv4.isEmpty()) return all;
            ipv4.addAll(other);
            return ipv4;
        };

        ConnectionPool pool = new ConnectionPool(8, 5, TimeUnit.MINUTES);

        this.client = new OkHttpClient.Builder()
                .cookieJar(jar)
                .dns(ipv4FirstDns)
                .connectionPool(pool)
                .retryOnConnectionFailure(true)
                .connectTimeout(25, TimeUnit.SECONDS)
                .readTimeout(60, TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .followRedirects(true)
                .followSslRedirects(true)
                .build();

        this.mediaClient = this.client.newBuilder()
                .readTimeout(90, TimeUnit.SECONDS)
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
        String method = req.httpMethod() != null ? req.httpMethod().toUpperCase(Locale.ROOT) : "GET";
        String url = req.url();
        Map<String, List<String>> headers = req.headers();
        byte[] data = req.dataToSend();

        Headers.Builder hb = new Headers.Builder();
        boolean hasUa = false;
        String contentType = null;
        if (headers != null) {
            for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
                String k = entry.getKey();
                if ("user-agent".equalsIgnoreCase(k)) hasUa = true;
                for (String v : entry.getValue()) {
                    if ("content-type".equalsIgnoreCase(k) && contentType == null) {
                        contentType = v;
                    }
                    hb.add(k, v);
                }
            }
        }
        if (!hasUa) {
            hb.add("User-Agent", DEFAULT_UA);
        }

        RequestBody body = null;
        if (data != null && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
            MediaType mt = contentType != null ? MediaType.parse(contentType) : null;
            body = RequestBody.create(data, mt);
        } else if ("POST".equals(method)) {
            body = RequestBody.create(new byte[0], null);
        }

        Request okReq = new Request.Builder()
                .url(url)
                .headers(hb.build())
                .method(method, body)
                .build();

        IOException lastIo = null;
        for (int attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            try (okhttp3.Response res = client.newCall(okReq).execute()) {
                if (res.code() == 429) {
                    throw new ReCaptchaException("Rate limited (HTTP 429)", url);
                }
                String resBody = res.body() != null ? res.body().string() : "";
                return new Response(
                        res.code(),
                        res.message(),
                        res.headers().toMultimap(),
                        resBody,
                        res.request().url().toString()
                );
            } catch (IOException e) {
                lastIo = e;
                if (attempt >= MAX_RETRIES || !isRetryableIo(e) || !sleepBackoff(attempt)) {
                    throw e;
                }
            }
        }
        throw lastIo != null ? lastIo : new IOException("Request failed after retries");
    }

    private Request.Builder buildDownloadRequest(String url, @Nullable Map<String, String> extraHeaders) {
        Request.Builder rb = new Request.Builder().url(url);
        boolean hasUa = false;
        if (extraHeaders != null) {
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                if ("user-agent".equalsIgnoreCase(e.getKey())) hasUa = true;
                rb.header(e.getKey(), e.getValue());
            }
        }
        if (!hasUa) rb.header("User-Agent", DEFAULT_UA);
        return rb;
    }

    public String downloadToFile(
            String url,
            File dest,
            @Nullable Map<String, String> extraHeaders,
            boolean computeSha256,
            @Nullable ProgressCallback progress
    ) throws Exception {
        File parent = dest.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Cannot create directory: " + parent.getAbsolutePath());
        }

        File part = new File(dest.getAbsolutePath() + ".part");
        if (part.exists()) part.delete();

        MessageDigest sha = computeSha256 ? MessageDigest.getInstance("SHA-256") : null;
        try {
            // Attempt direct progressive GET first; fall back to chunked Range GET on HTTP 403
            boolean done = tryDirectGet(url, part, extraHeaders, sha, progress);
            if (!done) {
                if (sha != null) sha.reset();
                if (part.exists()) part.delete();
                downloadChunkedRange(url, part, extraHeaders, sha, progress);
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

    private boolean tryDirectGet(
            String url,
            File part,
            @Nullable Map<String, String> extraHeaders,
            @Nullable MessageDigest sha,
            @Nullable ProgressCallback progress
    ) throws Exception {
        Request req = buildDownloadRequest(url, extraHeaders).build();
        IOException lastIo = null;
        for (int attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            if (sha != null) sha.reset();
            if (part.exists()) part.delete();
            try (okhttp3.Response res = mediaClient.newCall(req).execute()) {
                if (res.code() == 403) {
                    return false; // trigger chunked Range retry
                }
                if (!res.isSuccessful()) {
                    throw new IOException("HTTP " + res.code() + " " + res.message());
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
                return true;
            } catch (IOException e) {
                lastIo = e;
                if (attempt >= MAX_RETRIES || !isRetryableIo(e) || !sleepBackoff(attempt)) {
                    throw e;
                }
            }
        }
        throw lastIo != null ? lastIo : new IOException("Direct download failed after retries");
    }

    private void downloadChunkedRange(
            String url,
            File part,
            @Nullable Map<String, String> extraHeaders,
            @Nullable MessageDigest sha,
            @Nullable ProgressCallback progress
    ) throws Exception {
        long chunkSize = 4L * 1024L * 1024L; // 4 MB chunks bypass YouTube CDN unbounded-GET throttling/403
        long pos = 0;
        long total = -1;
        long lastEmit = 0;
        int chunkRetries = 0;
        int totalRetries = 0;
        try (FileOutputStream out = new FileOutputStream(part)) {
            while (total < 0 || pos < total) {
                long end = total > 0 ? Math.min(total - 1, pos + chunkSize - 1) : pos + chunkSize - 1;
                Request req = buildDownloadRequest(url, extraHeaders)
                        .header("Range", "bytes=" + pos + "-" + end)
                        .build();
                long got = 0;
                try (okhttp3.Response res = mediaClient.newCall(req).execute()) {
                    if (!res.isSuccessful()) {
                        throw new IOException("Chunked HTTP " + res.code() + " " + res.message());
                    }
                    String cr = res.header("Content-Range");
                    if (cr != null) {
                        int slash = cr.lastIndexOf('/');
                        if (slash >= 0) {
                            try {
                                long parsed = Long.parseLong(cr.substring(slash + 1).trim());
                                if (parsed > 0) total = parsed;
                            } catch (NumberFormatException ignored) {}
                        }
                    }
                    ResponseBody body = res.body();
                    if (body == null) break;
                    try (InputStream in = body.byteStream()) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                            if (sha != null) sha.update(buf, 0, n);
                            got += n;
                            pos += n;
                            if (progress != null) {
                                long now = System.currentTimeMillis();
                                if (now - lastEmit >= 120 || (total > 0 && pos >= total)) {
                                    lastEmit = now;
                                    progress.onProgress(pos, total > 0 ? total : pos);
                                }
                            }
                        }
                    }
                    chunkRetries = 0;
                    if (res.code() == 200 || got == 0) break;
                } catch (IOException e) {
                    boolean canResume = (got == 0) || (sha == null);
                    if (!canResume || chunkRetries >= MAX_RETRIES || totalRetries >= MAX_RETRIES * 3
                            || !isRetryableIo(e) || !sleepBackoff(chunkRetries)) {
                        throw e;
                    }
                    chunkRetries++;
                    totalRetries++;
                }
            }
        }
    }
}
