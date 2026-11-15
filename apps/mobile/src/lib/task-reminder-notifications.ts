import { router } from "expo-router";
import type { SpaceSummary, SpacesResponse } from "@liaoran/shared";
import { personalApi } from "../api/client";
import { getSpaceSnapshot } from "../stores/space-store";
import { taskReminderNavigation } from "./task-reminder-navigation";
import { useEffect } from "react";
import { Platform } from "react-native";
import {
  TASK_REMINDER_CHANNEL_ID,
  TASK_REMINDER_KIND,
} from "@liaoran/shared/task-reminders";

type NotificationsModule = typeof import("expo-notifications");
type NotificationRequest = Awaited<
  ReturnType<NotificationsModule["getAllScheduledNotificationsAsync"]>
>[number];

let notificationModulePromise: Promise<NotificationsModule | null> | null =
  null;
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
      description: "Task due date reminders",
      importance: notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],

      sound: "default",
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

let lastHandledResponseId: string | null = null;
let redirectVersion = 0;

async function redirectTaskReminder(
  request: NotificationRequest,
): Promise<boolean> {
  const data = request.content.data;
  if (!data || data.type !== "task_reminder") return false;
  const { userId } = getSpaceSnapshot();
  if (!userId) return false;
  const version = ++redirectVersion;
  const stale = () =>
    version !== redirectVersion || getSpaceSnapshot().userId !== userId;
  const spaces: SpaceSummary[] =
    typeof data.spaceId === "string" && data.spaceId && data.spaceId !== userId
      ? (await personalApi.get<SpacesResponse>("/spaces")).spaces
      : [{ id: userId, kind: "personal", name: "", role: "owner" }];
  if (stale()) return false;
  const target = taskReminderNavigation(data, spaces, userId);
  if (!target) return false;
  const current = getSpaceSnapshot().space;
  const clearCurrent =
    (current?.id === data.spaceId && target.unavailable) ||
    (current?.id === target.space.id &&
      current.role !== "viewer" &&
      target.space.role === "viewer");
  const { switchMobileSpace } = await import("./spaces");
  await switchMobileSpace(target.space, { clearCurrent });
  if (stale() || getSpaceSnapshot().space?.id !== target.space.id) return false;
  router.push(target.url);
  return true;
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
  const localReminderIds = scheduledRequests.flatMap((request) =>
    isLocalTaskReminderRequest(request) ? [request.identifier] : [],
  );

  await Promise.all(
    localReminderIds.map((id) =>
      notifications.cancelScheduledNotificationAsync(id),
    ),
  );
}

export function useTaskReminderNotificationObserver(): void {
  useEffect(() => {
    let subscription: { remove: () => void } | undefined;
    let cancelled = false;

    function redirect(request: NotificationRequest) {
      void redirectTaskReminder(request)
        .then((navigated) => {
          if (navigated) lastHandledResponseId = request.identifier;
        })
        .catch(() => undefined);
    }

    void loadNotifications().then((notifications) => {
      if (!notifications || cancelled) return;

      const lastResponse = notifications.getLastNotificationResponse();
      const lastRequest = lastResponse?.notification?.request;
      if (lastRequest && lastRequest.identifier !== lastHandledResponseId)
        redirect(lastRequest);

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
