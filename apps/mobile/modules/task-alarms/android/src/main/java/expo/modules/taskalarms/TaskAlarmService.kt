package expo.modules.taskalarms

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject

class TaskAlarmService : Service() {
  private val active = linkedMapOf<String, JSONObject>()
  private var player: MediaPlayer? = null
  private val vibrator by lazy { getSystemService(Vibrator::class.java) }

  companion object {
    private const val CHANNEL = "task-alarms"
    private const val NOTIFICATION_ID = 7391
    @Volatile private var running: TaskAlarmService? = null

    fun dismiss(context: Context, id: String) {
      if (running == null) return
      context.startService(Intent(context, TaskAlarmService::class.java)
        .setAction(TaskAlarmStore.STOP).putExtra("id", id).putExtra("cancelled", true))
    }
  }

  override fun onCreate() {
    super.onCreate()
    running = this
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Task alarms", NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        enableVibration(false)
      })
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val id = intent?.getStringExtra("id") ?: return stopEmpty()
    if (intent.action == TaskAlarmStore.FIRE) {
      val alarm = TaskAlarmStore.read(this, id) ?: return stopEmpty()
      active[id] = alarm
    } else {
      active.remove(id)
      if (!intent.getBooleanExtra("cancelled", false)) {
        TaskAlarmStore.acknowledge(this, id, intent.action == TaskAlarmStore.SNOOZE)
      }
    }
    if (active.isEmpty()) return stopEmpty()
    val (currentId, alarm) = active.entries.first()
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle(alarm.getString("title"))
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true).setOnlyAlertOnce(true)
      .setContentIntent(TaskAlarmStore.activity(this, currentId))
      .addAction(0, alarm.getString("stopLabel"), action(currentId, TaskAlarmStore.STOP))
      .addAction(0, alarm.getString("snoozeLabel"), action(currentId, TaskAlarmStore.SNOOZE))
      .build()
    val serviceType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED
    } else {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_NONE
    }
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, serviceType)
    if (player == null) {
      player = MediaPlayer().apply {
        setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        setDataSource(this@TaskAlarmService, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
          ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
        isLooping = true
        setWakeMode(this@TaskAlarmService, PowerManager.PARTIAL_WAKE_LOCK)
        prepare()
        start()
      }
      vibrator.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 500, 500), 0))
    }
    return START_NOT_STICKY
  }

  private fun action(id: String, action: String) = PendingIntent.getService(this, 0,
    Intent(this, TaskAlarmService::class.java).setAction(action)
      .setData(Uri.parse("liaoran-alarm://task/$id")).putExtra("id", id),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  private fun stopEmpty(): Int {
    if (active.isEmpty()) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = null
    player?.release()
    player = null
    vibrator.cancel()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}
