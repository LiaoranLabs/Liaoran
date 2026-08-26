/**
 * Local-scheduled task reminders — the no-push fallback channel.
 *
 * Chinese-market Android ROMs (Huawei post-GMS, domestic Xiaomi/vivo/
 * OPPO builds) cannot receive FCM, so the server's remote push never
 * arrives. Due times are known CLIENT-side though: tasks sync into the
 * local db, so the device can pre-schedule OS-level notifications
 * (AlarmManager / UNUserNotificationCenter) that need no push service
 * at all. Remote push stays the primary channel — whenever this
 * install holds a live push registration, local scheduling stands down
 * and clears itself so the user is never notified twice.
 *
 * Reminder derivation reuses the same shared rules the server DO runs
 * (buildTaskReminderRequests): terminal statuses skip, date-only dues
 * never alert humans (dispatchOnly), grace semantics match.
 */
import { useEffect } from "react";
import { isLiaoranOwned } from "@liaoran/shared/agent/display-name";
import type { Task } from "@liaoran/shared";
import {
  buildTaskReminderRequests,
  TASK_REMINDER_CHANNEL_ID,
  TASK_REMINDER_KIND,
} from "@liaoran/shared/task-reminders";
import { translate } from "../locales";
import { getStoredLocalePreference } from "./locale-preference";
import { localDb } from "../offline/runtime";
import { hasActivePushRegistration } from "./push-token-registration";
import {
  clearScheduledTaskReminders,
  configureNotificationRuntime,
  ensureNotificationPermission,
  isNativeNotificationsAvailable,
  loadNotifications,
} from "./task-reminder-notifications";

// iOS caps pending local notifications at 64 per app; keep the nearest
// slice — the set re-reconciles on every sync, so the window slides.
const MAX_SCHEDULED = 32;
const RESYNC_DEBOUNCE_MS = 2_000;

interface DesiredReminder {
  taskId: string;
  title: string;
  dueTime: string;
}

export interface LocalReminderAgent {
  id: string;
  botConfig?: object | null;
}

type LocalReminderTask = Pick<
  Task,
  "id" | "title" | "status" | "dueDate" | "assigneeId" | "recurrence"
>;

export function desiredLocalReminders(
  tasks: readonly LocalReminderTask[],
  agents: readonly LocalReminderAgent[],
  now: Date,
): DesiredReminder[] {
  const out: DesiredReminder[] = [];
  for (const task of tasks) {
    const isAutomation = isLiaoranOwned(task.assigneeId, agents);
    // An agent runs its own recurring tasks server-side on schedule, so a
    // local due reminder would just nag the human about work they aren't
    // doing. Skip recurring, agent-assigned tasks (a personal recurring
    // task — no assignee — still reminds).
    if (task.recurrence != null && isAutomation) continue;
    for (const request of buildTaskReminderRequests({
      task,
      now,
      isAutomation,
    })) {
      // dispatchOnly = date-only due on an assigned task; it exists to
      // start the agent's run server-side and must never alert a human.
      if (request.dispatchOnly) continue;
      // Grace-window (recently past) triggers would fire instantly on
      // schedule — the remote path may deliver late, local skips.
      if (request.triggerAt.getTime() <= now.getTime()) continue;
      out.push({
        taskId: request.taskId,
        title: request.title,
        dueTime: request.triggerAt.toISOString(),
      });
    }
  }
  out.sort((a, b) => a.dueTime.localeCompare(b.dueTime));
  return out.slice(0, MAX_SCHEDULED);
}

function reminderDataKey(data: Record<string, unknown>): string | null {
  if (data.kind !== TASK_REMINDER_KIND) return null;
  if (typeof data.taskId !== "string" || typeof data.dueTime !== "string") {
    return null;
  }
  return `${data.taskId}|${data.dueTime}`;
}

async function runSync(
  agents: readonly LocalReminderAgent[] | undefined,
): Promise<void> {
  if (!isNativeNotificationsAvailable()) return;
  const notifications = await loadNotifications();
  if (!notifications) return;

  // Remote push owns reminders while a registration is live; clear any
  // fallback schedule left from before the registration succeeded.
  if (await hasActivePushRegistration()) {
    await clearScheduledTaskReminders();
    return;
  }

  // assigneeId is shared by humans and agents. Until the bot-only agent
  // directory is available, do not reconcile: guessing would either notify
  // the human about automation work or suppress a human assignee's reminder.
  if (agents === undefined) return;

  await configureNotificationRuntime(notifications);
  if (!(await ensureNotificationPermission(notifications))) return;

  const locale = await getStoredLocalePreference();
  const dueBody = translate(locale, "liaoran.reminder.due");

  const tasks = localDb.listTasks();
  const desired = new Map(
    desiredLocalReminders(tasks, agents, new Date()).map((entry) => [
      `${entry.taskId}|${entry.dueTime}`,
      entry,
    ]),
  );

  const scheduled = await notifications.getAllScheduledNotificationsAsync();
  const kept = new Set<string>();
  const cancellations: Promise<void>[] = [];
  for (const request of scheduled) {
    const data = request.content.data;
    const key = data ? reminderDataKey(data) : null;
    if (key === null) continue; // not a task reminder — leave alone
    if (desired.has(key)) {
      kept.add(key);
      continue;
    }
    cancellations.push(
      notifications.cancelScheduledNotificationAsync(request.identifier),
    );
  }
  await Promise.all(cancellations);

  const schedules: Promise<string>[] = [];
  for (const [key, entry] of desired) {
    if (kept.has(key)) continue;
    schedules.push(
      notifications.scheduleNotificationAsync({
        content: {
          // A local notification never leaves the device, so — unlike the
          // deliberately generic remote push — it can name the task
          // directly: the task title leads, the localized due line is the
          // body.
          title: entry.title,
          body: dueBody,
          // iOS plays a sound only when the content asks for one (the
          // foreground handler doesn't apply to a background-delivered
          // scheduled reminder); Android takes its sound from the channel.
          sound: "default",
          data: {
            // `type` drives tap-routing (getReminderUrl); `kind` +
            // taskId + dueTime make the entry reconcilable/clearable.
            type: "task_reminder",
            kind: TASK_REMINDER_KIND,
            taskId: entry.taskId,
            dueTime: entry.dueTime,
          },
        },
        trigger: {
          type: notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(entry.dueTime),
          channelId: TASK_REMINDER_CHANNEL_ID,
        },
      }),
    );
  }
  await Promise.all(schedules);
}

// Serialize syncs — localDb changes can burst (bootstrap, pull pages)
// and two concurrent reconciles would double-schedule.
let syncQueue: Promise<void> = Promise.resolve();
// Owned by the scheduling hook; a sync reads whatever is current when
// its turn in the queue comes up (undefined → runSync skips reconcile).
let latestAgentDirectory: readonly LocalReminderAgent[] | undefined;
function enqueueReminderOperation(run: () => Promise<void>): Promise<void> {
  const next = syncQueue.then(run, run);
  syncQueue = next.catch(() => undefined);
  return next;
}

export function syncLocalTaskReminders(): Promise<void> {
  return enqueueReminderOperation(() => runSync(latestAgentDirectory));
}

/**
 * Clears account-scoped task reminders after every earlier reconcile has
 * settled. Resetting the directory first also makes already-queued syncs
 * harmless, so an old account cannot schedule a titled notification after
 * the handoff clear completes.
 */
export function clearLocalTaskRemindersForAccountChange(): Promise<void> {
  latestAgentDirectory = undefined;
  return enqueueReminderOperation(clearScheduledTaskReminders);
}

/** Mount once inside the offline shell: reconciles the local reminder
 * schedule on hydration and after every local-db change (debounced). */
export function useLocalTaskReminderScheduling(
  agents: readonly LocalReminderAgent[] | undefined,
): void {
  useEffect(() => {
    latestAgentDirectory = agents;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const queue = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void syncLocalTaskReminders().catch(() => undefined);
      }, RESYNC_DEBOUNCE_MS);
    };
    queue();
    const unsubscribe = localDb.subscribe(queue);
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
      if (latestAgentDirectory === agents) latestAgentDirectory = undefined;
    };
  }, [agents]);
}
