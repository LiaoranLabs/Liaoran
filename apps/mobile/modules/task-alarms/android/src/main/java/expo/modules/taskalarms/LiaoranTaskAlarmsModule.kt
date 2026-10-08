package expo.modules.taskalarms

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class TaskAlarmRecord : Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var triggerAt: Double = 0.0
  @Field var stopLabel: String = "Stop"
  @Field var snoozeLabel: String = "Snooze 5 minutes"
}

class LiaoranTaskAlarmsModule : Module() {
  private fun context() = appContext.reactContext ?: error("App context is unavailable")

  override fun definition() = ModuleDefinition {
    Name("LiaoranTaskAlarms")
    AsyncFunction("getStatus") {
      val context = context()
      if (TaskAlarmStore.canSchedule(context) && NotificationManagerCompat.from(context).areNotificationsEnabled())
        "granted" else "denied"
    }
    AsyncFunction("requestAuthorization") {
      val context = context()
      if (!TaskAlarmStore.canSchedule(context) && Build.VERSION.SDK_INT >= 31) {
        context.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
          Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        false
      } else NotificationManagerCompat.from(context).areNotificationsEnabled()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("syncAlarms") { alarms: List<TaskAlarmRecord> ->
      TaskAlarmStore.sync(context(), alarms)
    }.runOnQueue(Queues.MAIN)
  }
}
