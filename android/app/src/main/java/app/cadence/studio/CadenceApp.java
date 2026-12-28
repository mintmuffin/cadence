package app.cadence.studio;

import android.app.Application;
import android.content.Context;
import android.util.Log;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLException;
import org.schabi.newpipe.extractor.NewPipe;

public class CadenceApp extends Application {
    private static final String TAG = "CadenceApp";
    private static volatile boolean ytDlpInitialized = false;

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            NewPipe.init(OkHttpDownloader.getInstance());
        } catch (Throwable t) {
            Log.e(TAG, "Failed to initialize NewPipeExtractor", t);
        }
    }

    /**
     * Lazy-initializes youtubedl-android only when fallback is actually needed,
     * keeping cold app startup instant.
     */
    public static synchronized void ensureYoutubeDL(Context ctx) throws YoutubeDLException {
        if (ytDlpInitialized) return;
        YoutubeDL.getInstance().init(ctx.getApplicationContext());
        ytDlpInitialized = true;
    }
}
