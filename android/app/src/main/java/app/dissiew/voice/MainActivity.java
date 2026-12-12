package app.dissiew.voice;

import android.Manifest;
import android.app.PictureInPictureParams;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.View;
import android.webkit.WebSettings;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSION_REQ_CODE = 1001;
    private static volatile boolean pipEligible = false;

    public static void setPipEligible(boolean eligible) {
        pipEligible = eligible;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeScreenSharePlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings()
                    .setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        applySafeSystemBarInsets();
        requestMediaPermissionsIfNeeded();
    }

    public boolean enterLivePipMode() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return false;
        }
        try {
            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9));
            return enterPictureInPictureMode(builder.build());
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (pipEligible && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            enterLivePipMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        View content = findViewById(android.R.id.content);
        if (content != null) {
            if (isInPictureInPictureMode) {
                content.setPadding(0, 0, 0, 0);
            } else {
                ViewCompat.requestApplyInsets(content);
            }
        }
        if (getBridge() != null && getBridge().getWebView() != null) {
            final String js = "window.dispatchEvent(new CustomEvent('dissiew-pip',{detail:{active:"
                    + isInPictureInPictureMode + "}}));";
            getBridge().getWebView().post(() ->
                    getBridge().getWebView().evaluateJavascript(js, null)
            );
        }
    }

    private void applySafeSystemBarInsets() {
        getWindow().setStatusBarColor(Color.parseColor("#090A0D"));
        getWindow().setNavigationBarColor(Color.parseColor("#090A0D"));

        WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);

        View content = findViewById(android.R.id.content);
        if (content != null) {
            content.setBackgroundColor(Color.parseColor("#090A0D"));
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode()) {
                    v.setPadding(0, 0, 0, 0);
                    return windowInsets;
                }
                Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
                boolean imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, imeVisible ? 0 : bars.bottom);
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(content);
        }
    }

    private void requestMediaPermissionsIfNeeded() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                    this,
                    needed.toArray(new String[0]),
                    PERMISSION_REQ_CODE
            );
        }
    }
}
