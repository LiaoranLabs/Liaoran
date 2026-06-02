import type { Task } from "@liaoran/shared";
import { router } from "expo-router";
import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import {
  buildTaskReminderPlan,
  TASK_REMINDER_CHANNEL_ID,
  TASK_REMINDER_KIND,
  type ScheduledTaskReminder,
} from "@liaoran/shared/task-reminders";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";

type NotificationsModule = typeof import("expo-notifications");
type NotificationRequest =
  Awaited<ReturnType<NotificationsModule["getAllScheduledNotificationsAsync"]>>[number];

let notificationModulePromise: Promise<NotificationsModule | null> | null = null;
let notificationHandlerConfigured = false;
let notificationChannelConfigured = false;

export function isNativeNotificationsAvailable(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

export function loadNotifications(): Promise<NotificationsModule | null> {
  if (!isNativeNotificationsAvailable()) return Promise.resolve(null);
  notificationModulePromise ??= import("expo-notifications").catch(() => null);
  return notificationModulePromise;
}

export async function configureNotificationRuntime(
  notifications: NotificationsModule,
): Promise<void> {
  if (!notificationHandlerConfigured) {
    notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldPlaySound: true,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
    notificationHandlerConfigured = true;
  }

  if (Platform.OS === "android" && !notificationChannelConfigured) {
    await notifications.setNotificationChannelAsync(TASK_REMINDER_CHANNEL_ID, {
      name: "Task reminders",
      description: "Due date reminders for Liaoran tasks",
      importance: notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
    });
    notificationChannelConfigured = true;
  }
}

export async function ensureNotificationPermission(
  notifications: NotificationsModule,
): Promise<boolean> {
  const existing = await notifications.getPermissionsAsync();
  if (existing.status === "granted") return true;

  const requested = await notifications.requestPermissionsAsync();
  return requested.status === "granted";
}

function getReminderData(
  request: NotificationRequest,
): {
  taskId: string;
  dueTime: string;
  url: string;
  source?: ScheduledTaskReminder["source"];
} | null {
  const data = request.content.data;
  if (!data || data.kind !== TASK_REMINDER_KIND) return null;
  if (typeof data.taskId !== "string") return null;
  if (typeof data.dueTime !== "string") return null;

  return {
    taskId: data.taskId,
    dueTime: data.dueTime,
    url: typeof data.url === "string" ? data.url : `/tasks/${data.taskId}`,
    source:
      data.source === "reviewAt" || data.source === "dueDate"
        ? data.source
        : undefined,
  };
}

function extractScheduledTaskReminders(
  requests: NotificationRequest[],
): ScheduledTaskReminder[] {
  return requests.flatMap((request) => {
    const data = getReminderData(request);
    if (!data) return [];
    return [
      {
        id: request.identifier,
        taskId: data.taskId,
        dueTime: data.dueTime,
        title: request.content.title ?? undefined,
        source: data.source,
      },
    ];
  });
}

export async function reconcileTaskReminders(tasks: Task[]): Promise<void> {
  const notifications = await loadNotifications();
  if (!notifications) return;

  await configureNotificationRuntime(notifications);

  const scheduledRequests =
    await notifications.getAllScheduledNotificationsAsync();
  const plan = buildTaskReminderPlan({
    tasks,
    scheduled: extractScheduledTaskReminders(scheduledRequests),
  });

  await Promise.all(
    plan.cancelIds.map((id) =>
      notifications.cancelScheduledNotificationAsync(id),
    ),
  );

  if (plan.schedule.length === 0) return;
  if (!(await ensureNotificationPermission(notifications))) return;

  await Promise.all(
    plan.schedule.map((request) =>
      notifications.scheduleNotificationAsync({
        content: {
          title: request.title,
          body: "This task is due now.",
          data: {
            kind: TASK_REMINDER_KIND,
            taskId: request.taskId,
            dueTime: request.triggerAt.toISOString(),
            url: `/tasks/${request.taskId}`,
            source: request.source,
          },
        },
        trigger: {
          type: notifications.SchedulableTriggerInputTypes.DATE,
          date: request.triggerAt,
          channelId: TASK_REMINDER_CHANNEL_ID,
        },
      }),
    ),
  );
}

function buildReminderSignature(tasks: Task[]): string {
  return tasks
    .map((task) => {
      const dueTime = task.dueDate ? new Date(task.dueDate).getTime() : "";
      return `${task.id}:${task.status}:${dueTime}:${task.title}`;
    })
    .join("|");
}

export function useTaskReminderReconciler(): void {
  const { data: tasks, isLoading } = useTasks({
    includeArchived: true,
    kind: "user",
  });
  const signature = useMemo(() => buildReminderSignature(tasks), [tasks]);

  useEffect(() => {
    if (isLoading) return;
    void reconcileTaskReminders(tasks).catch(() => undefined);
  }, [isLoading, signature, tasks]);
}

export function useTaskReminderNotificationObserver(): void {
  useEffect(() => {
    let subscription: { remove: () => void } | undefined;
    let cancelled = false;

    function redirect(request: NotificationRequest) {
      const data = getReminderData(request);
      if (data?.url) router.push(data.url);
    }

    void loadNotifications().then((notifications) => {
      if (!notifications || cancelled) return;

      const lastResponse = notifications.getLastNotificationResponse();
      if (lastResponse?.notification) {
        redirect(lastResponse.notification.request);
      }

      subscription = notifications.addNotificationResponseReceivedListener(
        (response) => redirect(response.notification.request),
      );
    });

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);
}
