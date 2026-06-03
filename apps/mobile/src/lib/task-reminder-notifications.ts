import { router } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import {
  TASK_REMINDER_CHANNEL_ID,
  TASK_REMINDER_KIND,
  type ScheduledTaskReminder,
} from "@liaoran/shared/task-reminders";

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
  url: string;
  source?: ScheduledTaskReminder["source"];
} | null {
  const data = request.content.data;
  if (!data || typeof data.taskId !== "string") return null;
  const isServerTaskReminder = data.type === "task_reminder";
  const isLocalTaskReminder = data.kind === TASK_REMINDER_KIND;
  if (!isServerTaskReminder && !isLocalTaskReminder) {
    return null;
  }

  return {
    taskId: data.taskId,
    url: typeof data.url === "string" ? data.url : `/tasks/${data.taskId}`,
    source:
      data.source === "reviewAt" || data.source === "dueDate"
        ? data.source
        : undefined,
  };
}

function isLocalTaskReminderRequest(request: NotificationRequest): boolean {
  const data = request.content.data;
  if (!data || data.kind !== TASK_REMINDER_KIND) return false;
  if (typeof data.taskId !== "string") return false;
  return typeof data.dueTime === "string";
}

export async function clearScheduledTaskReminders(): Promise<void> {
  const notifications = await loadNotifications();
  if (!notifications) return;

  await configureNotificationRuntime(notifications);

  const scheduledRequests =
    await notifications.getAllScheduledNotificationsAsync();
  const localReminderIds = scheduledRequests
    .filter(isLocalTaskReminderRequest)
    .map((request) => request.identifier);

  await Promise.all(
    localReminderIds.map((id) =>
      notifications.cancelScheduledNotificationAsync(id),
    ),
  );
}

export function useTaskReminderCleanup(): void {
  useEffect(() => {
    void clearScheduledTaskReminders().catch(() => undefined);
  }, []);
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
