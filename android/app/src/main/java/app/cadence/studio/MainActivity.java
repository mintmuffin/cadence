package app.cadence.studio;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    public static volatile String pendingShareType = null;
    public static volatile String pendingShareValue = null;

    private BroadcastReceiver noisyReceiver;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Install SplashScreen properly BEFORE super.onCreate so postSplashScreenTheme (NoActionBar) applies!
        SplashScreen.installSplashScreen(this);
        setTheme(R.style.AppTheme_NoActionBar);
        registerPlugin(CadenceNativePlugin.class);
        super.onCreate(savedInstanceState);

        EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(Color.TRANSPARENT),
            SystemBarStyle.dark(Color.TRANSPARENT)
        );

        configureWebView();
        handleIncomingIntent(getIntent());
        registerHeadsetUnplugReceiver();
        registerAudioFocusListener();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void configureWebView() {
        try {
            if (this.bridge == null || this.bridge.getWebView() == null) return;
            WebView wv = this.bridge.getWebView();
            wv.setBackgroundColor(Color.parseColor("#0f0d13"));
            wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
            wv.setVerticalScrollBarEnabled(false);
            wv.setHorizontalScrollBarEnabled(false);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                wv.setDefaultFocusHighlightEnabled(false);
            }
            WebSettings ws = wv.getSettings();
            ws.setTextZoom(100);
            ws.setMediaPlaybackRequiresUserGesture(false);
            ws.setDomStorageEnabled(true);

            // Inject real native system bar & IME keyboard insets into CSS variables
            ViewCompat.setOnApplyWindowInsetsListener(wv, (v, insets) -> {
                Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
                float density = getResources().getDisplayMetrics().density;
                if (density <= 0) density = 1f;
                int topPx = Math.round(bars.top / density);
                int botPx = Math.round(bars.bottom / density);
                int leftPx = Math.round(bars.left / density);
                int rightPx = Math.round(bars.right / density);
                int imePx = Math.round(Math.max(0, ime.bottom - bars.bottom) / density);
                boolean kbOpen = ime.bottom > bars.bottom + 80;
                String js = String.format(
                    java.util.Locale.US,
                    "(function(){var r=document.documentElement.style;"
                    + "r.setProperty('--safe-top','%dpx');"
                    + "r.setProperty('--safe-bottom','%dpx');"
                    + "r.setProperty('--safe-left','%dpx');"
                    + "r.setProperty('--safe-right','%dpx');"
                    + "r.setProperty('--ime-bottom','%dpx');"
                    + "document.documentElement.classList.toggle('kb-open',%s);})();",
                    topPx, botPx, leftPx, rightPx, imePx, kbOpen ? "true" : "false"
                );
                v.post(() -> {
                    try { wv.evaluateJavascript(js, null); } catch (Throwable ignored) {}
                });
                return insets;
            });
            ViewCompat.requestApplyInsets(wv);
        } catch (Throwable ignored) {}
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (Intent.ACTION_SEND.equals(action) && type != null) {
            if ("text/plain".equals(type)) {
                String text = intent.getStringExtra(Intent.EXTRA_TEXT);
                if (text != null && !text.trim().isEmpty()) {
                    emitOrQueueShare("url", text.trim());
                }
            } else if (type.startsWith("audio/")) {
                Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (uri != null) emitOrQueueShare("audio", uri.toString());
            }
        } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null && type != null && type.startsWith("audio/")) {
            emitOrQueueShare("audio", intent.getData().toString());
        }
    }

    private void emitOrQueueShare(String shareType, String value) {
        pendingShareType = shareType;
        pendingShareValue = value;
        if (this.bridge != null && this.bridge.getWebView() != null) {
            String escapedVal = value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ");
            String js = "window.dispatchEvent(new CustomEvent('cadence:share-intent',{detail:{type:'"
                    + shareType + "',value:\"" + escapedVal + "\"}}));";
            this.bridge.getWebView().post(() -> {
                try { this.bridge.getWebView().evaluateJavascript(js, null); } catch (Throwable ignored) {}
            });
        }
    }

    private void registerHeadsetUnplugReceiver() {
        noisyReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                    if (bridge != null && bridge.getWebView() != null) {
                        bridge.getWebView().post(() -> {
                            try {
                                bridge.getWebView().evaluateJavascript(
                                    "window.dispatchEvent(new CustomEvent('cadence:audio-noisy'));",
                                    null
                                );
                            } catch (Throwable ignored) {}
                        });
                    }
                }
            }
        };
        registerReceiver(noisyReceiver, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
    }

    private void registerAudioFocusListener() {
        try {
            audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return;
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            AudioManager.OnAudioFocusChangeListener listener = focusChange -> {
                if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                        || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                    String reason = focusChange == AudioManager.AUDIOFOCUS_LOSS ? "permanent" : "transient";
                    if (bridge != null && bridge.getWebView() != null) {
                        String js = "window.dispatchEvent(new CustomEvent('cadence:audio-focus-lost',{detail:{reason:'"
                                + reason + "'}}));";
                        bridge.getWebView().post(() -> {
                            try {
                                bridge.getWebView().evaluateJavascript(js, null);
                            } catch (Throwable ignored) {}
                        });
                    }
                }
            };
            audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(listener, new Handler(Looper.getMainLooper()))
                    .build();
            audioManager.requestAudioFocus(audioFocusRequest);
        } catch (Throwable ignored) {}
    }

    @Override
    public void onResume() {
        super.onResume();
        if (audioManager != null && audioFocusRequest != null) {
            try { audioManager.requestAudioFocus(audioFocusRequest); } catch (Throwable ignored) {}
        }
        // Notify JS if returning from "Install unknown apps" permission screen
        if (CadenceNativePlugin.pendingInstallApk != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && getPackageManager().canRequestPackageInstalls()) {
            CadenceNativePlugin.launchPendingApkInstall(this);
        }
    }

    @Override
    public void onDestroy() {
        if (noisyReceiver != null) {
            try { unregisterReceiver(noisyReceiver); } catch (Throwable ignored) {}
            noisyReceiver = null;
        }
        if (audioManager != null && audioFocusRequest != null) {
            try { audioManager.abandonAudioFocusRequest(audioFocusRequest); } catch (Throwable ignored) {}
            audioFocusRequest = null;
        }
        super.onDestroy();
    }
}
