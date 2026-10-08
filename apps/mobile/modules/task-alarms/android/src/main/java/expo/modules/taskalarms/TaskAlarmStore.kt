package expo.modules.taskalarms

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

internal object TaskAlarmStore {
  const val FIRE = "liaoran.task-alarm.FIRE"
  const val STOP = "liaoran.task-alarm.STOP"
  const val SNOOZE = "liaoran.task-alarm.SNOOZE"
  private const val PREFS = "liaoran.task-alarms"

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  private fun manager(context: Context) = context.getSystemService(AlarmManager::class.java)

  fun canSchedule(context: Context) = Build.VERSION.SDK_INT < 31 || manager(context).canScheduleExactAlarms()

  fun read(context: Context, id: String): JSONObject? =
    prefs(context).getString(id, null)?.let { JSONObject(it) }

  private fun save(context: Context, id: String, alarm: JSONObject) {
    prefs(context).edit().putString(id, alarm.toString()).commit()
  }

  fun activity(context: Context, id: String): PendingIntent = PendingIntent.getActivity(context, 0,
    Intent(Intent.ACTION_VIEW, Uri.parse("liaoran://tasks/$id")).setPackage(context.packageName),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  private fun trigger(context: Context, id: String, fireAt: Long) = PendingIntent.getBroadcast(context, 0,
    Intent(context, TaskAlarmReceiver::class.java).setAction(FIRE)
      .setData(Uri.parse("liaoran-alarm://task/$id")).putExtra("id", id).putExtra("fireAt", fireAt),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  private fun schedule(context: Context, id: String, alarm: JSONObject) {
    val fireAt = alarm.getLong("fireAt")
    if (fireAt <= System.currentTimeMillis()) return
    check(canSchedule(context) && NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      "Alarm and notification permissions are required"
    }
    manager(context).setAlarmClock(AlarmManager.AlarmClockInfo(fireAt, activity(context, id)),
      trigger(context, id, fireAt))
  }

  fun sync(context: Context, alarms: List<TaskAlarmRecord>) {
    val desired = alarms.associateBy { it.id }
    for (id in prefs(context).all.keys) {
      if (id in desired) continue
      cancel(context, id)
      prefs(context).edit().remove(id).commit()
    }
    for (alarm in alarms) {
      val previous = read(context, alarm.id)
      val time = alarm.triggerAt.toLong()
      // An unchanged occurrence remains acknowledged after Stop or Snooze.
      if (previous?.getLong("triggerAt") == time &&
        (time <= System.currentTimeMillis() || previous.optString("title") == alarm.title)) continue
      if (previous != null) cancel(context, alarm.id)
      val data = JSONObject().put("title", alarm.title).put("triggerAt", time)
        .put("fireAt", time).put("stopLabel", alarm.stopLabel).put("snoozeLabel", alarm.snoozeLabel)
      schedule(context, alarm.id, data)
      save(context, alarm.id, data)
    }
  }

  private fun cancel(context: Context, id: String) {
    manager(context).cancel(trigger(context, id, 0))
    TaskAlarmService.dismiss(context, id)
  }

  fun acknowledge(context: Context, id: String, snooze: Boolean) {
    val data = read(context, id) ?: return
    data.put("fireAt", if (snooze) System.currentTimeMillis() + 5 * 60_000 else 0L)
    if (snooze) schedule(context, id, data)
    save(context, id, data)
  }

  fun restore(context: Context) {
    if (!canSchedule(context) || !NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    for (id in prefs(context).all.keys) read(context, id)?.let { schedule(context, id, it) }
  }
}
