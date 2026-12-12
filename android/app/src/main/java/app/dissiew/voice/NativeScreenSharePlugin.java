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
    private int pendingFps = 30;
    private int pendingJpegQuality = 76;

    @PluginMethod
    public void start(PluginCall call) {
        pendingMaxHeight = call.getInt("maxHeight", 720);
        pendingFps = call.getInt("fps", 30);
        pendingJpegQuality = call.getInt("jpegQuality", 76);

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

        final boolean[] resolved = { false };

        ScreenCaptureService.setStatusListener(new ScreenCaptureService.StatusListener() {
            @Override
            public void onStarted(int streamPort, int width, int height) {
                if (!resolved[0]) {
                    resolved[0] = true;
                    JSObject ret = new JSObject();
                    ret.put("started", true);
                    ret.put("port", streamPort);
                    ret.put("width", width);
                    ret.put("height", height);
                    call.resolve(ret);
                }
            }

            @Override
            public void onStopped() {
                if (!resolved[0]) {
                    resolved[0] = true;
                    JSObject ret = new JSObject();
                    ret.put("started", false);
                    call.resolve(ret);
                }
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
    }

    @PluginMethod
    public void setQuality(PluginCall call) {
        int fps = call.getInt("fps", 30);
        int jpegQuality = call.getInt("jpegQuality", 76);
        ScreenCaptureService.updateQuality(fps, jpegQuality);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        ScreenCaptureService.setStatusListener(null);
        Intent stopIntent = new Intent(getContext(), ScreenCaptureService.class);
        stopIntent.setAction(ScreenCaptureService.ACTION_STOP);
        getContext().stopService(stopIntent);
        call.resolve();
    }

    @PluginMethod
    public void setPipEligible(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        MainActivity.setPipEligible(enabled);
        call.resolve();
    }

    @PluginMethod
    public void enterPip(PluginCall call) {
        Activity activity = getActivity();
        if (activity instanceof MainActivity) {
            activity.runOnUiThread(() -> {
                boolean entered = ((MainActivity) activity).enterLivePipMode();
                JSObject ret = new JSObject();
                ret.put("entered", entered);
                call.resolve(ret);
            });
            return;
        }
        JSObject ret = new JSObject();
        ret.put("entered", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void startVoiceCallService(PluginCall call) {
        String roomCode = call.getString("roomCode", "Dissiew");
        Intent intent = new Intent(getContext(), VoiceCallService.class);
        intent.setAction(VoiceCallService.ACTION_START);
        intent.putExtra(VoiceCallService.EXTRA_ROOM_CODE, roomCode);
        try {
            ContextCompat.startForegroundService(getContext(), intent);
        } catch (Throwable ignored) {
            // ignore if OS blocks foreground service start
        }
        call.resolve();
    }

    @PluginMethod
    public void stopVoiceCallService(PluginCall call) {
        Intent intent = new Intent(getContext(), VoiceCallService.class);
        intent.setAction(VoiceCallService.ACTION_STOP);
        getContext().stopService(intent);
        call.resolve();
    }
}
