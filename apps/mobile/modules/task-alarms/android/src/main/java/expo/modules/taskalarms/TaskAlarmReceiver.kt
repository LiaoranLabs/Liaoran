package expo.modules.taskalarms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

class TaskAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != TaskAlarmStore.FIRE) {
      // Re-register future alarms after reboot, upgrade, or permission grant.
      TaskAlarmStore.restore(context)
      return
    }
    val id = intent.getStringExtra("id") ?: return
    val alarm = TaskAlarmStore.read(context, id) ?: return
    if (alarm.getLong("fireAt") != intent.getLongExtra("fireAt", -1)) return
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    ContextCompat.startForegroundService(context,
      Intent(context, TaskAlarmService::class.java).setAction(TaskAlarmStore.FIRE).putExtra("id", id))
  }
}
