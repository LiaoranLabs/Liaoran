import type { NotificationRow } from "./notification";
import {
  listActiveDevicePushTokens,
  revokeDevicePushToken,
} from "./push-token";
import { log } from "../lib/log";
import type { UserDb as Db } from "../lib/user-db";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const RECEIPT_CHECK_DELAY_MS = 15 * 60 * 1000;
// Push title budget in code points (surrogate-safe: an emoji must
// never be cut in half). Platforms truncate around this anyway.
const PUSH_TITLE_MAX_CODE_POINTS = 80;

type ReminderSource = "dueDate";

export interface TaskReminderPushMessage {
  to: string;
  /** The task's own title, and NOTHING else: user content is
   * automatically in the user's language (no boilerplate copy → no
   * localization problem) and says exactly WHICH task fired. Including
   * task content in the push (it transits Expo and shows on the lock
   * screen) is a deliberate product decision (2026-08-08). */
  title: string;
  sound: "default";
  data: {
    type: "task_reminder";
    /** Tap deep-links straight to the task (the app's handler prefers
     * taskId; url is the fallback route for older clients). */
    taskId: string;
    url: string;
  };
}

function truncateTitle(title: string): string {
  const codePoints = Array.from(title.trim());
  if (codePoints.length <= PUSH_TITLE_MAX_CODE_POINTS) {
    return codePoints.join("");
  }
  return `${codePoints.slice(0, PUSH_TITLE_MAX_CODE_POINTS).join("")}…`;
}

export interface SendTaskReminderPushOptions {
  controlDb: D1Database;
  userId: string;
  fetch?: typeof fetch;
  logger?: StructuredLogger;
  receiptCheckAfter?: Date;
}

export interface PendingTaskReminderPushReceipt {
  receiptId: string;
  token: string;
  deviceId: string;
  claimId: string;
  checkAfterAt: string;
}

interface ExpoPushTicket {
  status?: string;
  id?: string;
  details?: {
    error?: string;
  };
}

interface ExpoPushReceipt {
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
  return value === "dueDate";
}

function isDeliverableTaskReminder(notification: NotificationRow): boolean {
  if (notification.kind !== "task_reminder" || !notification.taskId) {
    return false;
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
    return false;
  }
  return true;
}

export function buildTaskReminderPushMessage(
  token: string,
  notification: NotificationRow,
): TaskReminderPushMessage | null {
  if (!isDeliverableTaskReminder(notification)) return null;

  return {
    to: token,
    title: truncateTitle(notification.payload?.title as string),
    sound: "default",
    data: {
      type: "task_reminder",
      taskId: notification.taskId as string,
      url: "/(tabs)/inbox",
    },
  };
}

export async function sendTaskReminderPushNotifications(
  db: Db,
  notification: NotificationRow,
  options: SendTaskReminderPushOptions,
): Promise<PendingTaskReminderPushReceipt[]> {
  if (!isDeliverableTaskReminder(notification)) return [];

  const logger = options.logger ?? log;
  const fetchImpl = options.fetch ?? fetch;
  const tokens = await listActiveDevicePushTokens(
    options.controlDb,
    options.userId,
    db,
  );
  const deliveries = tokens.flatMap((row) => {
    if (row.deviceId === null || row.claimId === null) return [];
    const message = buildTaskReminderPushMessage(row.token, notification);
    return message
      ? [{ message, deviceId: row.deviceId, claimId: row.claimId }]
      : [];
  });
  const messages = deliveries.map((delivery) => delivery.message);

  if (messages.length === 0) return [];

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
      return [];
    }

    const payload = (await response.json()) as {
      data?: ExpoPushTicket | ExpoPushTicket[];
    };
    const tickets = Array.isArray(payload.data)
      ? payload.data
      : payload.data
        ? [payload.data]
        : [];
    const receiptCheckAfter =
      options.receiptCheckAfter ?? new Date(Date.now() + RECEIPT_CHECK_DELAY_MS);
    const receipts: PendingTaskReminderPushReceipt[] = [];
    await Promise.all(
      tickets.map(async (ticket, index) => {
        const delivery = deliveries[index];
        if (!delivery) return;
        const token = delivery.message.to;
        if (ticket.details?.error === "DeviceNotRegistered") {
          await revokeDevicePushToken(
            options.controlDb,
            options.userId,
            db,
            {
              token,
              deviceId: delivery.deviceId,
              claimId: delivery.claimId,
            },
          );
          return;
        }
        if (ticket.status === "ok" && typeof ticket.id === "string") {
          receipts.push({
            receiptId: ticket.id,
            token,
            deviceId: delivery.deviceId,
            claimId: delivery.claimId,
            checkAfterAt: receiptCheckAfter.toISOString(),
          });
        }
      }),
    );
    return receipts;
  } catch (error) {
    logger.error("mobile-push", "Expo push provider failed", error);
    return [];
  }
}

export interface CheckTaskReminderPushReceiptsOptions {
  controlDb: D1Database;
  userId: string;
  fetch?: typeof fetch;
  logger?: StructuredLogger;
}

export async function checkTaskReminderPushReceipts(
  db: Db,
  receipts: PendingTaskReminderPushReceipt[],
  options: CheckTaskReminderPushReceiptsOptions,
): Promise<string[]> {
  if (receipts.length === 0) return [];

  const logger = options.logger ?? log;
  const fetchImpl = options.fetch ?? fetch;
  const receiptById = new Map(receipts.map((receipt) => [receipt.receiptId, receipt]));

  try {
    const response = await fetchImpl(EXPO_PUSH_RECEIPTS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ ids: receipts.map((receipt) => receipt.receiptId) }),
    });
    if (!response.ok) {
      logger.warn("mobile-push", "Expo push receipts returned an error response", {
        status: response.status,
      });
      return [];
    }

    const payload = (await response.json()) as {
      data?: Record<string, ExpoPushReceipt>;
    };
    const data = payload.data ?? {};
    await Promise.all(
      Object.entries(data).map(async ([receiptId, receipt]) => {
        const pending = receiptById.get(receiptId);
        if (!pending) return;
        if (receipt.details?.error === "DeviceNotRegistered") {
          await revokeDevicePushToken(
            options.controlDb,
            options.userId,
            db,
            pending,
          );
          return;
        }
        if (receipt.status === "error") {
          logger.warn("mobile-push", "Expo push receipt reported an error", {
            receiptId,
            error: receipt.details?.error ?? "unknown",
          });
        }
      }),
    );
    return receipts.map((receipt) => receipt.receiptId);
  } catch (error) {
    logger.error("mobile-push", "Expo push receipts failed", error);
    return [];
  }
}
