import type { NotificationRow } from "./notification";
import {
  listActiveDevicePushTokens,
  revokeDevicePushToken,
} from "./push-token";
import { log } from "../lib/log";
import type { UserDb as Db } from "../lib/user-db";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const MAX_TASK_TITLE_LENGTH = 80;

type ReminderSource = "dueDate" | "reviewAt";

export interface TaskReminderPushMessage {
  to: string;
  title: "任务提醒";
  body: string;
  sound: "default";
  data: {
    type: "task_reminder";
    taskId: string;
    notificationId: string;
    url: string;
    source: ReminderSource;
    triggerAt: string;
  };
}

export interface SendTaskReminderPushOptions {
  fetch?: typeof fetch;
  logger?: StructuredLogger;
}

interface ExpoPushTicket {
  status?: string;
  details?: {
    error?: string;
  };
}

interface StructuredLogger {
  warn(tag: string, msg: string, fields?: Record<string, unknown>): void;
  error(
    tag: string,
    msg: string,
    err: unknown,
    fields?: Record<string, unknown>,
  ): void;
}

function isReminderSource(value: unknown): value is ReminderSource {
  return value === "dueDate" || value === "reviewAt";
}

function truncateTitle(title: string): string {
  const trimmed = title.trim();
  const codePoints = Array.from(trimmed);
  if (codePoints.length <= MAX_TASK_TITLE_LENGTH) return trimmed;
  return `${codePoints.slice(0, MAX_TASK_TITLE_LENGTH).join("")}...`;
}

function getReminderPayload(notification: NotificationRow): {
  taskId: string;
  title: string;
  source: ReminderSource;
  triggerAt: string;
} | null {
  if (notification.kind !== "task_reminder" || !notification.taskId) {
    return null;
  }
  const payload = notification.payload;
  const title = payload?.title;
  const source = payload?.source;
  const triggerAt = payload?.triggerAt;
  if (
    typeof title !== "string" ||
    title.trim().length === 0 ||
    !isReminderSource(source) ||
    typeof triggerAt !== "string" ||
    triggerAt.length === 0
  ) {
    return null;
  }
  return {
    taskId: notification.taskId,
    title: truncateTitle(title),
    source,
    triggerAt,
  };
}

export function buildTaskReminderPushMessage(
  token: string,
  notification: NotificationRow,
): TaskReminderPushMessage | null {
  const payload = getReminderPayload(notification);
  if (!payload) return null;

  return {
    to: token,
    title: "任务提醒",
    body: `${payload.title} · ${
      payload.source === "dueDate" ? "到时间了" : "可以复盘了"
    }`,
    sound: "default",
    data: {
      type: "task_reminder",
      taskId: payload.taskId,
      notificationId: notification.id,
      url: `/tasks/${payload.taskId}`,
      source: payload.source,
      triggerAt: payload.triggerAt,
    },
  };
}

export async function sendTaskReminderPushNotifications(
  db: Db,
  notification: NotificationRow,
  options: SendTaskReminderPushOptions = {},
): Promise<void> {
  if (!getReminderPayload(notification)) return;

  const logger = options.logger ?? log;
  const fetchImpl = options.fetch ?? fetch;
  const tokens = await listActiveDevicePushTokens(db);
  const messages = tokens
    .map((row) => buildTaskReminderPushMessage(row.token, notification))
    .filter((message): message is TaskReminderPushMessage => message !== null);

  if (messages.length === 0) return;

  try {
    const response = await fetchImpl(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(messages),
    });
    if (!response.ok) {
      logger.warn("mobile-push", "Expo push provider returned an error response", {
        status: response.status,
      });
      return;
    }

    const payload = (await response.json()) as {
      data?: ExpoPushTicket | ExpoPushTicket[];
    };
    const tickets = Array.isArray(payload.data)
      ? payload.data
      : payload.data
        ? [payload.data]
        : [];
    await Promise.all(
      tickets.map(async (ticket, index) => {
        if (ticket.details?.error !== "DeviceNotRegistered") return;
        const token = messages[index]?.to;
        if (token) await revokeDevicePushToken(db, token);
      }),
    );
  } catch (error) {
    logger.error("mobile-push", "Expo push provider failed", error);
  }
}
