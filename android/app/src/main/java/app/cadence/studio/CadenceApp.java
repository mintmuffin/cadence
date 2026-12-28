package app.cadence.studio;

import android.app.Application;
import android.content.Context;
import android.util.Log;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLException;
import java.util.Locale;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.localization.ContentCountry;
import org.schabi.newpipe.extractor.localization.Localization;

public class CadenceApp extends Application {
    private static final String TAG = "CadenceApp";
    private static volatile boolean ytDlpInitialized = false;
    private static volatile Throwable newPipeInitError = null;

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            Locale locale = Locale.getDefault();
            Localization loc = Localization.fromLocale(locale != null ? locale : Locale.US);
            String country = (locale != null && locale.getCountry() != null && locale.getCountry().length() == 2)
                    ? locale.getCountry() : "US";
            NewPipe.init(OkHttpDownloader.getInstance(), loc, new ContentCountry(country));
            newPipeInitError = null;
        } catch (Throwable t) {
            newPipeInitError = t;
            Log.e(TAG, "Failed to initialize NewPipeExtractor", t);
        }
    }

    public static Throwable getNewPipeInitError() {
        return newPipeInitError;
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
