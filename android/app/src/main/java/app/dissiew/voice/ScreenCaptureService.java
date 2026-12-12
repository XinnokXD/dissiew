package app.dissiew.voice;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

public class ScreenCaptureService extends Service {
    public static final String ACTION_START = "app.dissiew.voice.ACTION_START_CAPTURE";
    public static final String ACTION_STOP = "app.dissiew.voice.ACTION_STOP_CAPTURE";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_MAX_HEIGHT = "maxHeight";
    public static final String EXTRA_FPS = "fps";
    public static final String EXTRA_JPEG_QUALITY = "jpegQuality";

    private static final String CHANNEL_ID = "dissiew_screen_capture";
    private static final int NOTIFICATION_ID = 4201;
    private static final int AUDIO_SAMPLE_RATE = 48000;
    private static final int AUDIO_CHANNELS = 2;

    public interface FrameListener {
        void onFrame(String base64Jpeg, int width, int height);
        void onAudio(String base64Pcm16, int sampleRate, int channels);
        void onStopped();
    }

    private static volatile FrameListener frameListener;
    private static volatile int targetFps = 30;
    private static volatile int targetJpegQuality = 82;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private AudioRecord audioRecord;
    private Thread audioThread;
    private volatile boolean capturingAudio = false;
    private long lastFrameTimeMs = 0L;
    private int captureWidth = 720;
    private int captureHeight = 1280;
    private boolean notifiedStop = false;

    public static void setFrameListener(@Nullable FrameListener listener) {
        frameListener = listener;
    }

    public static void updateQuality(int fps, int jpegQuality) {
        targetFps = Math.max(5, Math.min(60, fps));
        targetJpegQuality = Math.max(35, Math.min(90, jpegQuality));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopCaptureAndNotify();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            notifiedStop = false;
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            int maxHeight = intent.getIntExtra(EXTRA_MAX_HEIGHT, 720);
            int fps = intent.getIntExtra(EXTRA_FPS, 20);
            int jpegQuality = intent.getIntExtra(EXTRA_JPEG_QUALITY, 68);
            updateQuality(fps, jpegQuality);

            if (resultCode != Activity.RESULT_OK || resultData == null) {
                stopCaptureAndNotify();
                stopSelf();
                return START_NOT_STICKY;
            }

            createNotificationChannel();
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }

            startProjection(resultCode, resultData, maxHeight);
        }

        return START_NOT_STICKY;
    }

    private void startProjection(int resultCode, Intent resultData, int maxHeight) {
        cleanupProjection();

        MediaProjectionManager pm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (pm == null) {
            stopCaptureAndNotify();
            stopSelf();
            return;
        }

        mediaProjection = pm.getMediaProjection(resultCode, resultData);
        if (mediaProjection == null) {
            stopCaptureAndNotify();
            stopSelf();
            return;
        }

        captureThread = new HandlerThread("DissiewScreenCapture");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());

        // Mandatory on Android 14+ before createVirtualDisplay
        mediaProjection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                stopCaptureAndNotify();
                stopSelf();
            }
        }, captureHandler);

        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm != null && wm.getDefaultDisplay() != null) {
            wm.getDefaultDisplay().getRealMetrics(metrics);
        } else {
            metrics = getResources().getDisplayMetrics();
        }

        int screenW = Math.max(360, metrics.widthPixels);
        int screenH = Math.max(640, metrics.heightPixels);
        int density = Math.max(160, metrics.densityDpi);

        // Scale by SHORT side so 720p on a 1080x2400 phone is crisp 720x1600 (not blurry 324x720)
        int targetShortSide = Math.max(480, Math.min(1080, maxHeight));
        int shortSide = Math.min(screenW, screenH);
        int longSide = Math.max(screenW, screenH);
        float scale = 1.0f;
        if (shortSide > targetShortSide) {
            scale = (float) targetShortSide / (float) shortSide;
        }
        // Cap long side at 1920px so JPEG encoding stays fast and smooth
        if (longSide * scale > 1920f) {
            scale = 1920f / (float) longSide;
        }

        captureWidth = Math.max(320, ((int) (screenW * scale)) & ~1);
        captureHeight = Math.max(320, ((int) (screenH * scale)) & ~1);

        imageReader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 3);
        imageReader.setOnImageAvailableListener(reader -> {
            Image image = null;
            try {
                image = reader.acquireLatestImage();
                if (image == null) return;

                long now = System.currentTimeMillis();
                long minInterval = 1000L / Math.max(5, targetFps);
                if (now - lastFrameTimeMs < minInterval) {
                    return;
                }
                lastFrameTimeMs = now;

                Image.Plane[] planes = image.getPlanes();
                if (planes == null || planes.length == 0) return;
                ByteBuffer buffer = planes[0].getBuffer();
                int pixelStride = planes[0].getPixelStride();
                int rowStride = planes[0].getRowStride();
                int rowPadding = rowStride - pixelStride * captureWidth;

                int bitmapWidth = captureWidth + rowPadding / pixelStride;
                Bitmap rawBitmap = Bitmap.createBitmap(bitmapWidth, captureHeight, Bitmap.Config.ARGB_8888);
                rawBitmap.copyPixelsFromBuffer(buffer);

                Bitmap cropped = rawBitmap;
                if (bitmapWidth != captureWidth) {
                    cropped = Bitmap.createBitmap(rawBitmap, 0, 0, captureWidth, captureHeight);
                    rawBitmap.recycle();
                }

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                cropped.compress(Bitmap.CompressFormat.JPEG, targetJpegQuality, baos);
                cropped.recycle();

                String base64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                FrameListener listener = frameListener;
                if (listener != null) {
                    listener.onFrame(base64, captureWidth, captureHeight);
                }
            } catch (Throwable ignored) {
                // Skip transient frame errors cleanly
            } finally {
                if (image != null) {
                    image.close();
                }
            }
        }, captureHandler);

        virtualDisplay = mediaProjection.createVirtualDisplay(
                "DissiewScreen",
                captureWidth,
                captureHeight,
                density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                captureHandler
        );

        startInternalAudioCapture();
    }

    private void startInternalAudioCapture() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || mediaProjection == null) {
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        try {
            AudioPlaybackCaptureConfiguration config = new AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                    .build();

            AudioFormat format = new AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(AUDIO_SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                    .build();

            int minBuf = AudioRecord.getMinBufferSize(
                    AUDIO_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_STEREO,
                    AudioFormat.ENCODING_PCM_16BIT
            );
            // 40ms of 48kHz 16-bit stereo PCM = 48000 * 2ch * 2bytes * 0.04 = 7680 bytes
            int chunkBytes = 7680;
            int bufferSize = Math.max(minBuf * 3, chunkBytes * 6);

            AudioRecord record = new AudioRecord.Builder()
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(bufferSize)
                    .setAudioPlaybackCaptureConfig(config)
                    .build();

            if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                record.release();
                return;
            }

            audioRecord = record;
            capturingAudio = true;
            record.startRecording();

            audioThread = new Thread(() -> {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_URGENT_AUDIO);
                byte[] pcmBuf = new byte[chunkBytes];
                while (capturingAudio) {
                    try {
                        int read = record.read(pcmBuf, 0, pcmBuf.length);
                        if (read > 0) {
                            String b64 = Base64.encodeToString(pcmBuf, 0, read, Base64.NO_WRAP);
                            FrameListener listener = frameListener;
                            if (listener != null) {
                                listener.onAudio(b64, AUDIO_SAMPLE_RATE, AUDIO_CHANNELS);
                            }
                        }
                    } catch (Throwable ignored) {
                        break;
                    }
                }
            }, "DissiewAudioCapture");
            audioThread.start();
        } catch (Throwable ignored) {
            // If OS blocks internal audio capture, keep video sharing running cleanly
        }
    }

    private void stopInternalAudioCapture() {
        capturingAudio = false;
        if (audioRecord != null) {
            try {
                audioRecord.stop();
            } catch (Throwable ignored) {
                // ignore
            }
            try {
                audioRecord.release();
            } catch (Throwable ignored) {
                // ignore
            }
            audioRecord = null;
        }
        if (audioThread != null) {
            audioThread.interrupt();
            audioThread = null;
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "การแชร์หน้าจอ Dissiew",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("แสดงสถานะเมื่อกำลังแชร์หน้าจอมือถือในห้อง Dissiew");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPending = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, ScreenCaptureService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
                this,
                1,
                stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Dissiew กำลังแชร์หน้าจอและเสียง")
                .setContentText("แตะเพื่อกลับไปที่ห้อง หรือกดหยุดแชร์")
                .setSmallIcon(android.R.drawable.ic_menu_share)
                .setOngoing(true)
                .setContentIntent(contentPending)
                .addAction(android.R.drawable.ic_media_pause, "หยุดแชร์", stopPending)
                .build();
    }

    private void cleanupProjection() {
        stopInternalAudioCapture();
        if (virtualDisplay != null) {
            virtualDisplay.release();
            virtualDisplay = null;
        }
        if (imageReader != null) {
            imageReader.setOnImageAvailableListener(null, null);
            imageReader.close();
            imageReader = null;
        }
        if (mediaProjection != null) {
            mediaProjection.stop();
            mediaProjection = null;
        }
        if (captureThread != null) {
            captureThread.quitSafely();
            captureThread = null;
            captureHandler = null;
        }
    }

    private void stopCaptureAndNotify() {
        cleanupProjection();
        if (!notifiedStop) {
            notifiedStop = true;
            FrameListener listener = frameListener;
            if (listener != null) {
                listener.onStopped();
            }
        }
    }

    @Override
    public void onDestroy() {
        stopCaptureAndNotify();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
