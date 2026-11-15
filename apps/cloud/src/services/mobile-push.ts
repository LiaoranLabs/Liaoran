import type { TenantDb as Db, PostgresBinding } from "../db";
import { log } from "../lib/log";
import type { NotificationRow } from "./notification";
import {
  listActiveDevicePushTokens,
  revokeDevicePushToken,
} from "./push-token";
import { getTask } from "./task";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const RECEIPT_CHECK_DELAY_MS = 15 * 60 * 1000;

const PUSH_TITLE_MAX_CODE_POINTS = 80;
const PUSH_BODY_MAX_CODE_POINTS = 160;

type ReminderSource = "dueDate";

export interface TaskReminderPushMessage {
  to: string;

  title: string;

  body?: string;
  sound: "default";
  data: {
    type: "task_reminder";
    spaceId?: string;

    taskId: string;
    url: string;
  };
}

function truncateCodePoints(value: string, max: number): string {
  const codePoints = Array.from(value);
  if (codePoints.length <= max) return codePoints.join("");
  return `${codePoints.slice(0, max).join("")}…`;
}

function pushBody(description: string | null | undefined): string | null {
  if (!description) return null;
  const flattened = description.replace(/\s+/g, " ").trim();
  if (!flattened) return null;
  return truncateCodePoints(flattened, PUSH_BODY_MAX_CODE_POINTS);
}

export interface SendTaskReminderPushOptions {
  postgres: PostgresBinding;
  userId: string;
  fetch?: typeof fetch;
  logger?: StructuredLogger;
  receiptCheckAfter?: Date;
}

export interface PendingTaskReminderPushReceipt {
  ownerUserId?: string;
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
  description: string | null | undefined = null,
): TaskReminderPushMessage | null {
  if (!isDeliverableTaskReminder(notification)) return null;

  const body = pushBody(description);
  return {
    to: token,
    title: truncateCodePoints(
      (notification.payload?.title as string).trim(),
      PUSH_TITLE_MAX_CODE_POINTS,
    ),
    ...(body ? { body } : {}),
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
    options.postgres,
    options.userId,
  );

  const task = notification.taskId
    ? await getTask(db, notification.taskId).catch(() => null)
    : null;
  const deliveries = tokens.flatMap((row) => {
    const message = buildTaskReminderPushMessage(
      row.token,
      notification,
      task?.description,
    );
    if (message && row.ownerUserId && row.ownerUserId !== options.userId)
      message.data.spaceId = options.userId;
    return message
      ? [{ message, deviceId: row.deviceId, claimId: row.claimId, ownerUserId: row.ownerUserId ?? options.userId }]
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
      logger.warn(
        "mobile-push",
        "Expo push provider returned an error response",
        {
          status: response.status,
        },
      );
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
      options.receiptCheckAfter ??
      new Date(Date.now() + RECEIPT_CHECK_DELAY_MS);
    const receipts: PendingTaskReminderPushReceipt[] = [];
    await Promise.all(
      tickets.map(async (ticket, index) => {
        const delivery = deliveries[index];
        if (!delivery) return;
        const token = delivery.message.to;
        if (ticket.details?.error === "DeviceNotRegistered") {
          await revokeDevicePushToken(options.postgres, delivery.ownerUserId, {
            token,
            deviceId: delivery.deviceId,
            claimId: delivery.claimId,
          });
          return;
        }
        if (ticket.status === "ok" && typeof ticket.id === "string") {
          receipts.push({
            ...(delivery.ownerUserId !== options.userId ? { ownerUserId: delivery.ownerUserId } : {}),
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
  postgres: PostgresBinding;
  userId: string;
  fetch?: typeof fetch;
  logger?: StructuredLogger;
}

export async function checkTaskReminderPushReceipts(
  receipts: PendingTaskReminderPushReceipt[],
  options: CheckTaskReminderPushReceiptsOptions,
): Promise<string[]> {
  if (receipts.length === 0) return [];

  const logger = options.logger ?? log;
  const fetchImpl = options.fetch ?? fetch;
  try {
    const response = await fetchImpl(EXPO_PUSH_RECEIPTS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        ids: receipts.map((receipt) => receipt.receiptId),
      }),
    });
    if (!response.ok) {
      logger.warn(
        "mobile-push",
        "Expo push receipts returned an error response",
        {
          status: response.status,
        },
      );
      return [];
    }

    const payload = (await response.json()) as {
      data?: Record<string, ExpoPushReceipt>;
    };
    const data = payload.data ?? {};
    const checked = receipts.filter(({ receiptId }) => {
      const status = data[receiptId]?.status;
      return status === "ok" || status === "error";
    });
    await Promise.all(
      checked.map(async (pending) => {
        const receipt = data[pending.receiptId];
        if (receipt.details?.error === "DeviceNotRegistered") {
          await revokeDevicePushToken(
            options.postgres,
            pending.ownerUserId ?? options.userId,
            pending,
          );
          return;
        }
        if (receipt.status === "error") {
          logger.warn("mobile-push", "Expo push receipt reported an error", {
            receiptId: pending.receiptId,
            error: receipt.details?.error ?? "unknown",
          });
        }
      }),
    );
    return checked.map((receipt) => receipt.receiptId);
  } catch (error) {
    logger.error("mobile-push", "Expo push receipts failed", error);
    return [];
  }
}
