package app.dissiew.voice;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativeScreenShare")
public class NativeScreenSharePlugin extends Plugin {
    private int pendingMaxHeight = 720;
    private int pendingFps = 20;
    private int pendingJpegQuality = 68;

    @PluginMethod
    public void start(PluginCall call) {
        pendingMaxHeight = call.getInt("maxHeight", 720);
        pendingFps = call.getInt("fps", 20);
        pendingJpegQuality = call.getInt("jpegQuality", 68);

        MediaProjectionManager pm = (MediaProjectionManager)
                getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (pm == null) {
            call.reject("ไม่พบบริการจับภาพหน้าจอบนอุปกรณ์นี้");
            return;
        }

        Intent captureIntent = pm.createScreenCaptureIntent();
        startActivityForResult(call, captureIntent, "handleProjectionResult");
    }

    @ActivityCallback
    private void handleProjectionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            call.resolve(ret);
            return;
        }

        ScreenCaptureService.setFrameListener(new ScreenCaptureService.FrameListener() {
            @Override
            public void onFrame(String base64Jpeg, int width, int height) {
                JSObject payload = new JSObject();
                payload.put("data", base64Jpeg);
                payload.put("width", width);
                payload.put("height", height);
                notifyListeners("frame", payload);
            }

            @Override
            public void onAudio(String base64Pcm16, int sampleRate, int channels) {
                JSObject payload = new JSObject();
                payload.put("data", base64Pcm16);
                payload.put("sampleRate", sampleRate);
                payload.put("channels", channels);
                notifyListeners("audio", payload);
            }

            @Override
            public void onStopped() {
                notifyListeners("stopped", new JSObject());
            }
        });

        Intent serviceIntent = new Intent(getContext(), ScreenCaptureService.class);
        serviceIntent.setAction(ScreenCaptureService.ACTION_START);
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, result.getResultCode());
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, result.getData());
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_MAX_HEIGHT, pendingMaxHeight);
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_FPS, pendingFps);
        serviceIntent.putExtra(ScreenCaptureService.EXTRA_JPEG_QUALITY, pendingJpegQuality);

        ContextCompat.startForegroundService(getContext(), serviceIntent);

        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setQuality(PluginCall call) {
        int fps = call.getInt("fps", 20);
        int jpegQuality = call.getInt("jpegQuality", 68);
        ScreenCaptureService.updateQuality(fps, jpegQuality);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        ScreenCaptureService.setFrameListener(null);
        Intent stopIntent = new Intent(getContext(), ScreenCaptureService.class);
        stopIntent.setAction(ScreenCaptureService.ACTION_STOP);
        getContext().stopService(stopIntent);
        call.resolve();
    }
}
