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
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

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
    private static final String MJPEG_BOUNDARY = "dissiewframe";

    public interface StatusListener {
        void onStarted(int streamPort, int width, int height);
        void onStopped();
    }

    private static volatile StatusListener statusListener;
    private static volatile int targetFps = 30;
    private static volatile int targetJpegQuality = 76;
    private static volatile int activeStreamPort = 0;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private AudioRecord audioRecord;
    private Thread audioThread;
    private volatile boolean capturingAudio = false;
    private long lastFrameTimeMs = 0L;
    private int captureWidth = 640;
    private int captureHeight = 1280;
    private int activeMaxHeight = 720;
    private int activeDensity = 320;
    private DisplayManager displayManager;
    private DisplayManager.DisplayListener displayListener;
    private boolean notifiedStop = false;

    // Reusable buffers to minimize GC pauses during high-FPS capture
    private Bitmap reusableRawBitmap;
    private int reusableRawWidth = 0;
    private int reusableRawHeight = 0;
    private final ByteArrayOutputStream jpegBaos = new ByteArrayOutputStream(131072);

    // Localhost-only binary HTTP streaming server (zero Base64 / zero evaluateJavascript overhead)
    private ServerSocket serverSocket;
    private Thread serverAcceptThread;
    private volatile boolean serverRunning = false;
    private final Object frameLock = new Object();
    private volatile byte[] latestJpeg = null;
    private volatile long frameSeq = 0L;
    private final CopyOnWriteArrayList<LinkedBlockingQueue<byte[]>> audioClientQueues =
            new CopyOnWriteArrayList<>();

    public static void setStatusListener(@Nullable StatusListener listener) {
        statusListener = listener;
    }

    public static int getActiveStreamPort() {
        return activeStreamPort;
    }

    public static void updateQuality(int fps, int jpegQuality) {
        targetFps = Math.max(5, Math.min(60, fps));
        targetJpegQuality = Math.max(40, Math.min(90, jpegQuality));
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
            int fps = intent.getIntExtra(EXTRA_FPS, 30);
            int jpegQuality = intent.getIntExtra(EXTRA_JPEG_QUALITY, 76);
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

            startLocalStreamServer();
            startProjection(resultCode, resultData, maxHeight);
        }

        return START_NOT_STICKY;
    }

    private void startLocalStreamServer() {
        stopLocalStreamServer();
        try {
            serverSocket = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
            activeStreamPort = serverSocket.getLocalPort();
            serverRunning = true;

            serverAcceptThread = new Thread(() -> {
                while (serverRunning && serverSocket != null && !serverSocket.isClosed()) {
                    try {
                        Socket client = serverSocket.accept();
                        client.setTcpNoDelay(true);
                        new Thread(() -> handleHttpClient(client), "DissiewHttpClient").start();
                    } catch (Throwable ignored) {
                        if (!serverRunning) break;
                    }
                }
            }, "DissiewLocalServer");
            serverAcceptThread.start();
        } catch (Throwable ignored) {
            activeStreamPort = 0;
        }
    }

    private void handleHttpClient(Socket socket) {
        try (Socket s = socket) {
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(s.getInputStream(), StandardCharsets.US_ASCII)
            );
            String requestLine = reader.readLine();
            if (requestLine == null) return;
            // Drain remaining request headers
            String headerLine;
            while ((headerLine = reader.readLine()) != null && !headerLine.isEmpty()) {
                // ignore
            }

            OutputStream out = s.getOutputStream();
            if (requestLine.startsWith("GET /video.mjpeg")) {
                streamMjpegToClient(out);
            } else if (requestLine.startsWith("GET /audio.pcm")) {
                streamPcmToClient(out);
            } else {
                byte[] resp = ("HTTP/1.1 200 OK\r\n"
                        + "Access-Control-Allow-Origin: *\r\n"
                        + "Content-Length: 2\r\n\r\nOK").getBytes(StandardCharsets.US_ASCII);
                out.write(resp);
                out.flush();
            }
        } catch (Throwable ignored) {
            // Client disconnected normally
        }
    }

    private void streamMjpegToClient(OutputStream out) throws Exception {
        String headers = "HTTP/1.1 200 OK\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Cross-Origin-Resource-Policy: cross-origin\r\n"
                + "Cache-Control: no-store, no-cache, must-revalidate\r\n"
                + "Pragma: no-cache\r\n"
                + "Connection: close\r\n"
                + "Content-Type: multipart/x-mixed-replace; boundary=" + MJPEG_BOUNDARY + "\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        out.flush();

        long lastSentSeq = -1L;
        while (serverRunning) {
            byte[] jpeg;
            synchronized (frameLock) {
                while (serverRunning && (latestJpeg == null || frameSeq == lastSentSeq)) {
                    frameLock.wait(250);
                }
                if (!serverRunning) break;
                jpeg = latestJpeg;
                lastSentSeq = frameSeq;
            }
            if (jpeg == null || jpeg.length == 0) continue;

            String partHeader = "--" + MJPEG_BOUNDARY + "\r\n"
                    + "Content-Type: image/jpeg\r\n"
                    + "Content-Length: " + jpeg.length + "\r\n\r\n";
            out.write(partHeader.getBytes(StandardCharsets.US_ASCII));
            out.write(jpeg);
            out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
            out.flush();
        }
    }

    private void streamPcmToClient(OutputStream out) throws Exception {
        String headers = "HTTP/1.1 200 OK\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Cross-Origin-Resource-Policy: cross-origin\r\n"
                + "Cache-Control: no-store, no-cache\r\n"
                + "Connection: close\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        out.flush();

        LinkedBlockingQueue<byte[]> queue = new LinkedBlockingQueue<>(32);
        audioClientQueues.add(queue);
        try {
            while (serverRunning) {
                byte[] chunk = queue.poll(300, TimeUnit.MILLISECONDS);
                if (chunk != null && chunk.length > 0) {
                    out.write(chunk);
                    out.flush();
                }
            }
        } finally {
            audioClientQueues.remove(queue);
        }
    }

    private void stopLocalStreamServer() {
        serverRunning = false;
        activeStreamPort = 0;
        synchronized (frameLock) {
            latestJpeg = null;
            frameLock.notifyAll();
        }
        audioClientQueues.clear();
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (Throwable ignored) {
                // ignore
            }
            serverSocket = null;
        }
        if (serverAcceptThread != null) {
            serverAcceptThread.interrupt();
            serverAcceptThread = null;
        }
    }

    private void startProjection(int resultCode, Intent resultData, int maxHeight) {
        cleanupProjectionOnly();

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

        captureThread = new HandlerThread(
                "DissiewScreenCapture",
                android.os.Process.THREAD_PRIORITY_DISPLAY
        );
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

        activeMaxHeight = maxHeight;
        int[] dims = computeCaptureDimensions(maxHeight);
        captureWidth = dims[0];
        captureHeight = dims[1];
        activeDensity = dims[2];

        imageReader = createConfiguredImageReader(captureWidth, captureHeight);

        virtualDisplay = mediaProjection.createVirtualDisplay(
                "DissiewScreen",
                captureWidth,
                captureHeight,
                activeDensity,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                captureHandler
        );

        registerRotationListener();
        startInternalAudioCapture();

        StatusListener listener = statusListener;
        if (listener != null) {
            listener.onStarted(activeStreamPort, captureWidth, captureHeight);
        }
    }

    private int[] computeCaptureDimensions(int maxHeight) {
        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm != null && wm.getDefaultDisplay() != null) {
            wm.getDefaultDisplay().getRealMetrics(metrics);
        } else {
            metrics = getResources().getDisplayMetrics();
        }

        int screenW = Math.max(360, metrics.widthPixels);
        int screenH = Math.max(360, metrics.heightPixels);
        int density = Math.max(160, metrics.densityDpi);

        // Crisp & fast short-side scaling:
        // 480p -> 480 short / 960 long; 720p -> 640 short / 1280 long; 1080p -> 720 short / 1600 long
        int targetShortSide = maxHeight <= 480 ? 480 : maxHeight <= 720 ? 640 : 720;
        int maxLongSide = maxHeight <= 480 ? 960 : maxHeight <= 720 ? 1280 : 1600;
        int shortSide = Math.min(screenW, screenH);
        int longSide = Math.max(screenW, screenH);
        float scale = 1.0f;
        if (shortSide > targetShortSide) {
            scale = (float) targetShortSide / (float) shortSide;
        }
        if (longSide * scale > (float) maxLongSide) {
            scale = (float) maxLongSide / (float) longSide;
        }

        int w = Math.max(320, ((int) (screenW * scale)) & ~1);
        int h = Math.max(320, ((int) (screenH * scale)) & ~1);
        return new int[] { w, h, density };
    }

    private ImageReader createConfiguredImageReader(int width, int height) {
        ImageReader reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3);
        reader.setOnImageAvailableListener(r -> {
            Image image = null;
            try {
                image = r.acquireLatestImage();
                if (image == null) return;

                long now = System.currentTimeMillis();
                long minInterval = 1000L / Math.max(5, targetFps);
                if (now - lastFrameTimeMs < minInterval) {
                    return;
                }
                lastFrameTimeMs = now;

                int imgW = image.getWidth();
                int imgH = image.getHeight();
                Image.Plane[] planes = image.getPlanes();
                if (planes == null || planes.length == 0) return;
                ByteBuffer buffer = planes[0].getBuffer();
                int pixelStride = planes[0].getPixelStride();
                int rowStride = planes[0].getRowStride();
                int rowPadding = rowStride - pixelStride * imgW;

                int bitmapWidth = imgW + rowPadding / pixelStride;
                if (reusableRawBitmap == null
                        || reusableRawWidth != bitmapWidth
                        || reusableRawHeight != imgH) {
                    if (reusableRawBitmap != null) {
                        reusableRawBitmap.recycle();
                    }
                    reusableRawBitmap = Bitmap.createBitmap(bitmapWidth, imgH, Bitmap.Config.ARGB_8888);
                    reusableRawWidth = bitmapWidth;
                    reusableRawHeight = imgH;
                }
                reusableRawBitmap.copyPixelsFromBuffer(buffer);

                Bitmap toCompress = reusableRawBitmap;
                boolean recycleCropped = false;
                if (bitmapWidth != imgW) {
                    toCompress = Bitmap.createBitmap(reusableRawBitmap, 0, 0, imgW, imgH);
                    recycleCropped = true;
                }

                jpegBaos.reset();
                toCompress.compress(Bitmap.CompressFormat.JPEG, targetJpegQuality, jpegBaos);
                if (recycleCropped) {
                    toCompress.recycle();
                }

                byte[] jpegBytes = jpegBaos.toByteArray();
                synchronized (frameLock) {
                    latestJpeg = jpegBytes;
                    frameSeq++;
                    frameLock.notifyAll();
                }
            } catch (Throwable ignored) {
                // Skip transient frame errors cleanly
            } finally {
                if (image != null) {
                    image.close();
                }
            }
        }, captureHandler);
        return reader;
    }

    private void registerRotationListener() {
        unregisterRotationListener();
        displayManager = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
        if (displayManager == null || captureHandler == null) return;

        displayListener = new DisplayManager.DisplayListener() {
            @Override
            public void onDisplayAdded(int displayId) {}

            @Override
            public void onDisplayRemoved(int displayId) {}

            @Override
            public void onDisplayChanged(int displayId) {
                if (virtualDisplay == null || captureHandler == null) return;
                try {
                    int[] dims = computeCaptureDimensions(activeMaxHeight);
                    int newW = dims[0];
                    int newH = dims[1];
                    int newDensity = dims[2];
                    if (newW == captureWidth && newH == captureHeight) return;

                    captureWidth = newW;
                    captureHeight = newH;
                    activeDensity = newDensity;

                    ImageReader oldReader = imageReader;
                    ImageReader nextReader = createConfiguredImageReader(captureWidth, captureHeight);
                    imageReader = nextReader;
                    virtualDisplay.resize(captureWidth, captureHeight, activeDensity);
                    virtualDisplay.setSurface(nextReader.getSurface());

                    if (oldReader != null) {
                        oldReader.setOnImageAvailableListener(null, null);
                        oldReader.close();
                    }
                } catch (Throwable ignored) {
                    // ignore transient rotation errors
                }
            }
        };
        displayManager.registerDisplayListener(displayListener, captureHandler);
    }

    private void unregisterRotationListener() {
        if (displayManager != null && displayListener != null) {
            try {
                displayManager.unregisterDisplayListener(displayListener);
            } catch (Throwable ignored) {
                // ignore
            }
        }
        displayListener = null;
        displayManager = null;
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
            // 20ms of 48kHz 16-bit stereo PCM = 3840 bytes (low latency, ultra smooth over TCP)
            int chunkBytes = 3840;
            int bufferSize = Math.max(minBuf * 3, chunkBytes * 8);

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
                        if (read > 0 && !audioClientQueues.isEmpty()) {
                            byte[] copy = new byte[read];
                            System.arraycopy(pcmBuf, 0, copy, 0, read);
                            for (LinkedBlockingQueue<byte[]> q : audioClientQueues) {
                                if (!q.offer(copy)) {
                                    q.poll();
                                    q.offer(copy);
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                        break;
                    }
                }
            }, "DissiewAudioCapture");
            audioThread.start();
        } catch (Throwable ignored) {
            // Keep video capture running cleanly if OS blocks internal audio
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

    private void cleanupProjectionOnly() {
        unregisterRotationListener();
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
        if (reusableRawBitmap != null) {
            reusableRawBitmap.recycle();
            reusableRawBitmap = null;
            reusableRawWidth = 0;
            reusableRawHeight = 0;
        }
    }

    private void stopCaptureAndNotify() {
        cleanupProjectionOnly();
        stopLocalStreamServer();
        if (!notifiedStop) {
            notifiedStop = true;
            StatusListener listener = statusListener;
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
