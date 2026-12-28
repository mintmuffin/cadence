package app.cadence.studio;

import android.app.Application;
import android.content.Context;
import android.util.Log;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLException;

public class CadenceApp extends Application {
    private static final String TAG = "CadenceApp";
    private static volatile boolean ytDlpInitialized = false;

    @Override
    public void onCreate() {
        super.onCreate();
        // Warm up youtubedl-android off the main thread to cut first-search cold-start latency.
        Thread warmup = new Thread(() -> {
            try {
                ensureYoutubeDL(CadenceApp.this);
            } catch (Throwable t) {
                Log.w(TAG, "Background yt-dlp warmup skipped: " + describeThrowable(t));
            }
        }, "cadence-ytdlp-warmup");
        warmup.setDaemon(true);
        warmup.start();
    }

    public static String describeThrowable(Throwable t) {
        if (t == null) return "Unknown error";
        StringBuilder sb = new StringBuilder();
        Throwable cur = t;
        int depth = 0;
        while (cur != null && depth < 4) {
            if (depth > 0) sb.append(" <- ");
            String name = cur.getClass().getSimpleName();
            String msg = cur.getMessage();
            sb.append(name);
            if (msg != null && !msg.trim().isEmpty()) {
                sb.append(": ").append(msg.trim());
            }
            cur = cur.getCause();
            depth++;
        }
        return sb.toString();
    }

    /**
     * Lazy-initializes youtubedl-android only when fallback is actually needed,
     * preserving detailed error diagnostics if initialization throws any Error/Exception.
     */
    public static synchronized void ensureYoutubeDL(Context ctx) throws Exception {
        if (ytDlpInitialized) return;
        try {
            YoutubeDL.getInstance().init(ctx.getApplicationContext());
            ytDlpInitialized = true;
        } catch (YoutubeDLException e) {
            Log.e(TAG, "Failed to initialize youtubedl-android", e);
            throw new Exception("yt-dlp init error: " + describeThrowable(e), e);
        } catch (Throwable t) {
            Log.e(TAG, "Fatal error initializing youtubedl-android", t);
            throw new Exception("yt-dlp init fatal: " + describeThrowable(t), t);
        }
    }
}
