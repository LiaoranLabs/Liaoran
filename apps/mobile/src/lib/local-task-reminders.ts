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
import { clearTaskAlarmsForAccountChange } from "./task-alarms";
import {
  clearScheduledTaskReminders,
  configureNotificationRuntime,
  ensureNotificationPermission,
  isNativeNotificationsAvailable,
  loadNotifications,
} from "./task-reminder-notifications";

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

    if (task.recurrence != null && isAutomation) continue;
    for (const request of buildTaskReminderRequests({
      task,
      now,
      isAutomation,
    })) {
      if (request.dispatchOnly) continue;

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

  if (await hasActivePushRegistration()) {
    await clearScheduledTaskReminders();
    return;
  }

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
    if (key === null) continue;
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
          title: entry.title,
          body: dueBody,

          sound: "default",
          data: {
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

let syncQueue: Promise<void> = Promise.resolve();

let latestAgentDirectory: readonly LocalReminderAgent[] | undefined;
function enqueueReminderOperation(run: () => Promise<void>): Promise<void> {
  const next = syncQueue.then(run, run);
  syncQueue = next.catch(() => undefined);
  return next;
}

export function syncLocalTaskReminders(): Promise<void> {
  return enqueueReminderOperation(() => runSync(latestAgentDirectory));
}

export function clearLocalTaskRemindersForAccountChange(): Promise<void> {
  latestAgentDirectory = undefined;
  return enqueueReminderOperation(async () => {
    await clearTaskAlarmsForAccountChange();
    await clearScheduledTaskReminders();
  });
}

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
