package app.dissiew.voice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps the Android WebView voice call (mic + speaker) alive when the user minimizes the app
 * or watches a live stream in floating Picture-in-Picture mode.
 */
public class VoiceCallService extends Service {
    public static final String ACTION_START = "app.dissiew.voice.ACTION_START_VOICE_CALL";
    public static final String ACTION_STOP = "app.dissiew.voice.ACTION_STOP_VOICE_CALL";
    public static final String EXTRA_ROOM_CODE = "roomCode";

    private static final String CHANNEL_ID = "dissiew_voice_call";
    private static final int NOTIFICATION_ID = 4202;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }

        String roomCode = intent.getStringExtra(EXTRA_ROOM_CODE);
        if (roomCode == null || roomCode.isEmpty()) {
            roomCode = "Dissiew";
        }

        createNotificationChannel();
        Notification notification = buildNotification(roomCode);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                boolean hasMicPerm = ContextCompat.checkSelfPermission(
                        this,
                        android.Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED;
                if (hasMicPerm) {
                    startForeground(
                            NOTIFICATION_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    );
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable ignored) {
            try {
                startForeground(NOTIFICATION_ID, notification);
            } catch (Throwable ignoredAgain) {
                stopSelf();
            }
        }

        return START_NOT_STICKY;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "สายเสียง Dissiew",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("รักษาการเชื่อมต่อสายเสียงเมื่อพับแอปหรือใช้หน้าต่างลอย");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String roomCode) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentPending = PendingIntent.getActivity(
                this,
                10,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("Dissiew กำลังอยู่ในห้อง " + roomCode)
                .setContentText("คุยเสียงได้ตามปกติขณะพับแอป · แตะเพื่อกลับเข้าห้อง")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .setContentIntent(contentPending)
                .build();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
