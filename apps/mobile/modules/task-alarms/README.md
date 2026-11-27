# Task alarms

This local Expo module is autolinked by development and release builds. An OTA
update or Expo Go cannot add it. Build iOS with Xcode 26 or later; AlarmKit is
available on iOS 26 and later. Older systems keep ordinary task notifications.
Android uses `SCHEDULE_EXACT_ALARM`, a native receiver, and a foreground service
with Stop and Snooze actions. On Android 14 and later, the service uses the
`systemExempted` type. It does not require full-screen intent permission. Future
Android alarms are restored after reboot and upgrade.

Alarms are reconciled independently of push registration. Native stores retain
acknowledged occurrences, so task syncs do not replay dismissed alarms. Changing
the task time replaces the occurrence. Removing a task from the plan cancels its
pending alarm and stops any current sound. Account changes clear the whole plan.

Deploy PostgreSQL migration `0005_task_alarms` and protocol 12 together with the
updated clients. The nullable flag defaults to disabled for existing tasks.

Before release, verify on physical iOS and Android devices:

- Set a future task time and enable Ring alarm; lock the phone and close the app.
- Stop the alarm, reopen the app, and confirm it does not ring again.
- On Android, snooze it and confirm it rings again after five minutes.
- Change time, clear time, disable ringing, complete/delete the task, and sign out;
  confirm obsolete alarms are cancelled, including ones currently ringing.
- Deny/revoke permissions and verify the picker explains the missing permission.
- On Android, reboot before an alarm and check that its future schedule survives.
