import { DurableObject } from "cloudflare:workers";
import {
  buildTaskReminderRequests,
  type Task,
  type TaskReminderSource,
} from "@liaoran/shared";
import { getD1Manager } from "./lib/d1-manager";
import { log } from "./lib/log";
import { getUserDb } from "./lib/user-db";
import {
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
  type PendingTaskReminderPushReceipt,
} from "./services/mobile-push";
import { createTaskReminderNotification } from "./services/notification";
import * as taskService from "./services/task";

const REMINDER_USER_KEY = "reminders:userId";
const REMINDER_SOURCES = ["dueDate", "reviewAt"] as const;
const PUSH_RECEIPT_PREFIX = "pushReceipt:";
const PUSH_RECEIPT_RETRY_DELAY_MS = 5 * 60 * 1000;

type ReminderTask = Pick<
  Task,
  "id" | "title" | "status" | "dueDate" | "reviewAt"
>;

interface StoredReminder {
  taskId: string;
  triggerAt: string;
  title: string;
  source: TaskReminderSource;
}

interface StoredPushReceipt {
  receiptId: string;
  token: string;
  checkAfterAt: string;
}

interface ReconcileTaskBody {
  userId: string;
  task: ReminderTask;
  now?: string;
}

interface DeleteTaskBody {
  userId: string;
  taskId: string;
}

interface TestFireBody {
  now?: string;
}

interface FireResult {
  fired: number;
  skipped: number;
  alarm: string | null;
}

interface ReminderState {
  reminders: StoredReminder[];
  alarm: string | null;
}

function reminderKey(source: TaskReminderSource, taskId: string): string {
  return `reminder:${source}:${taskId}`;
}

function pushReceiptKey(receiptId: string): string {
  return `${PUSH_RECEIPT_PREFIX}${receiptId}`;
}

function parseNow(value: string | undefined): Date {
  return value ? new Date(value) : new Date();
}

// One DO per Liaoran user. Holds the WebSocket connections that
// apps/web opens for live updates (task changes, comments, agent
// stream). WebSocket Hibernation API keeps idle connections cheap —
// the DO sleeps between events and wakes on fetch / WS message.
//
// Worker forwards /ws requests here for the authenticated user.
// Server-side broadcast happens via stub.fetch(POST /broadcast); the
// DO fans the body out to every connected socket.
export class UserRoom extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/connect") {
      if (request.headers.get("upgrade") !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      // Hibernation: ctx.acceptWebSocket persists the socket across
      // DO sleep/wake cycles. webSocketMessage/Close fire on wakeup.
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/broadcast" && request.method === "POST") {
      const body = await request.text();
      const sockets = this.ctx.getWebSockets();
      let sent = 0;
      for (const ws of sockets) {
        try {
          ws.send(body);
          sent++;
        } catch {
          // dead socket; ignore
        }
      }
      return Response.json({ ok: true, sockets: sockets.length, sent });
    }

    if (
      url.pathname === "/reminders/reconcile-task" &&
      request.method === "POST"
    ) {
      const body = (await request.json()) as ReconcileTaskBody;
      await this.ctx.storage.put(REMINDER_USER_KEY, body.userId);
      const reminders = buildTaskReminderRequests({
        task: body.task,
        now: parseNow(body.now),
        sources: [...REMINDER_SOURCES],
      });
      const desired = new Map(
        reminders.map((reminder) => [reminder.source, reminder]),
      );

      for (const source of REMINDER_SOURCES) {
        const key = reminderKey(source, body.task.id);
        const reminder = desired.get(source);
        if (reminder) {
          await this.ctx.storage.put(key, {
            taskId: reminder.taskId,
            title: reminder.title,
            source: reminder.source,
            triggerAt: reminder.triggerAt.toISOString(),
          } satisfies StoredReminder);
        } else {
          await this.ctx.storage.delete(key);
        }
      }

      const state = await this.rearmAlarm();
      return Response.json({ ok: true, ...state });
    }

    if (url.pathname === "/reminders/delete-task" && request.method === "POST") {
      const body = (await request.json()) as DeleteTaskBody;
      await this.ctx.storage.put(REMINDER_USER_KEY, body.userId);
      await Promise.all(
        REMINDER_SOURCES.map((source) =>
          this.ctx.storage.delete(reminderKey(source, body.taskId)),
        ),
      );
      const state = await this.rearmAlarm();
      return Response.json({ ok: true, ...state });
    }

    if (url.pathname === "/reminders/_test-list" && request.method === "GET") {
      return Response.json(await this.getReminderState());
    }

    if (url.pathname === "/reminders/_test-fire" && request.method === "POST") {
      const body = (await request.json()) as TestFireBody;
      const result = await this.fireDueReminders(parseNow(body.now));
      return Response.json({ ok: true, ...result });
    }

    return new Response("not found", { status: 404 });
  }

  async alarm() {
    try {
      await this.fireDueReminders(new Date());
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + 60_000);
    }
  }

  // Apps/web doesn't currently send anything inbound; ignore.
  webSocketMessage(_ws: WebSocket, _message: ArrayBuffer | string) {
    /* no-op for spike */
  }

  webSocketClose(
    ws: WebSocket,
    code: number,
    _reason: string,
    _wasClean: boolean,
  ) {
    try {
      ws.close(code, "user-room close");
    } catch {
      // already closed
    }
  }

  private async listReminders(): Promise<StoredReminder[]> {
    const reminders = await this.ctx.storage.list<StoredReminder>({
      prefix: "reminder:",
    });
    return [...reminders.values()].sort((a, b) =>
      a.triggerAt.localeCompare(b.triggerAt),
    );
  }

  private async listPushReceipts(): Promise<StoredPushReceipt[]> {
    const receipts = await this.ctx.storage.list<StoredPushReceipt>({
      prefix: PUSH_RECEIPT_PREFIX,
    });
    return [...receipts.values()].sort((a, b) =>
      a.checkAfterAt.localeCompare(b.checkAfterAt),
    );
  }

  private async getAlarmIso(): Promise<string | null> {
    const alarm = await this.ctx.storage.getAlarm();
    return alarm == null ? null : new Date(alarm).toISOString();
  }

  private async getReminderState(): Promise<ReminderState> {
    return {
      reminders: await this.listReminders(),
      alarm: await this.getAlarmIso(),
    };
  }

  private async rearmAlarm(): Promise<ReminderState> {
    const reminders = await this.listReminders();
    const receipts = await this.listPushReceipts();
    const candidates = [
      reminders[0]?.triggerAt,
      receipts[0]?.checkAfterAt,
    ].filter((value): value is string => typeof value === "string");

    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return { reminders, alarm: null };
    }

    const nearest = candidates.sort()[0];
    await this.ctx.storage.setAlarm(new Date(nearest).getTime());
    return { reminders, alarm: nearest };
  }

  private async storePushReceiptChecks(
    receipts: PendingTaskReminderPushReceipt[],
  ): Promise<void> {
    await Promise.all(
      receipts.map((receipt) =>
        this.ctx.storage.put(pushReceiptKey(receipt.receiptId), receipt),
      ),
    );
  }

  private async takeDuePushReceipts(
    now: Date,
  ): Promise<StoredPushReceipt[]> {
    const due = (await this.listPushReceipts()).filter(
      (receipt) => new Date(receipt.checkAfterAt).getTime() <= now.getTime(),
    );
    await Promise.all(
      due.map((receipt) =>
        this.ctx.storage.delete(pushReceiptKey(receipt.receiptId)),
      ),
    );
    return due;
  }

  private async restorePushReceiptChecks(
    receipts: StoredPushReceipt[],
  ): Promise<void> {
    const checkAfterAt = new Date(
      Date.now() + PUSH_RECEIPT_RETRY_DELAY_MS,
    ).toISOString();
    await this.storePushReceiptChecks(
      receipts.map((receipt) => ({ ...receipt, checkAfterAt })),
    );
  }

  private schedulePushReceiptProcessing(
    db: Awaited<ReturnType<typeof getUserDb>>,
    receipts: StoredPushReceipt[],
  ): void {
    if (receipts.length === 0) return;

    this.ctx.waitUntil(
      checkTaskReminderPushReceipts(db, receipts)
        .then(async (checkedIds) => {
          const checked = new Set(checkedIds);
          const retry = receipts.filter(
            (receipt) => !checked.has(receipt.receiptId),
          );
          if (retry.length > 0) await this.restorePushReceiptChecks(retry);
          await this.rearmAlarm();
        })
        .catch(async (err) => {
          log.warn("user-room", "push receipt check failed", {
            error: err instanceof Error ? err.message : String(err),
          });
          await this.restorePushReceiptChecks(receipts);
          await this.rearmAlarm();
        }),
    );
  }

  private fanoutNotification(notification: unknown) {
    const body = JSON.stringify({ type: "notification.created", notification });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(body);
      } catch {
        // dead socket; ignore
      }
    }
  }

  private async fireDueReminders(now: Date): Promise<FireResult> {
    const userId = await this.ctx.storage.get<string>(REMINDER_USER_KEY);
    if (!userId) {
      await this.ctx.storage.deleteAlarm();
      return { fired: 0, skipped: 0, alarm: null };
    }

    const reminders = await this.listReminders();
    const due = reminders.filter(
      (reminder) => new Date(reminder.triggerAt).getTime() <= now.getTime(),
    );
    let fired = 0;
    let skipped = 0;

    const db = await getUserDb(
      userId,
      this.env.liaoran_control,
      getD1Manager(this.env),
    );
    if (due.length === 0) {
      const receipts = await this.takeDuePushReceipts(now);
      const state = await this.rearmAlarm();
      this.schedulePushReceiptProcessing(db, receipts);
      return { fired, skipped, alarm: state.alarm };
    }
    const pushFanouts: {
      notification: Awaited<ReturnType<typeof createTaskReminderNotification>>;
      taskId: string;
      source: TaskReminderSource;
    }[] = [];

    for (const reminder of due) {
      const task = (await taskService.getTask(
        db,
        reminder.taskId,
      )) as ReminderTask | null;
      if (!task) {
        await this.ctx.storage.delete(
          reminderKey(reminder.source, reminder.taskId),
        );
        skipped++;
        continue;
      }

      const [request] = buildTaskReminderRequests({
        task,
        now,
        sources: [reminder.source],
        futureOnly: false,
      });
      if (request?.triggerAt.toISOString() !== reminder.triggerAt) {
        await this.ctx.storage.delete(
          reminderKey(reminder.source, reminder.taskId),
        );
        skipped++;
        continue;
      }

      const notification = await createTaskReminderNotification(db, {
        taskId: request.taskId,
        title: request.title,
        source: request.source,
        triggerAt: reminder.triggerAt,
      });
      this.fanoutNotification(notification);
      await this.ctx.storage.delete(reminderKey(reminder.source, reminder.taskId));
      fired++;
      pushFanouts.push({
        notification,
        taskId: reminder.taskId,
        source: reminder.source,
      });
    }

    const receipts = await this.takeDuePushReceipts(now);
    const state = await this.rearmAlarm();
    this.schedulePushReceiptProcessing(db, receipts);
    if (pushFanouts.length > 0) {
      this.ctx.waitUntil(
        Promise.all(
          pushFanouts.map(({ notification, taskId, source }) =>
            sendTaskReminderPushNotifications(db, notification)
              .then(async (receipts) => {
                await this.storePushReceiptChecks(receipts);
                if (receipts.length > 0) await this.rearmAlarm();
              })
              .catch((err) => {
                log.warn("user-room", "task reminder push fanout failed", {
                  taskId,
                  source,
                  error: err instanceof Error ? err.message : String(err),
                });
              }),
          ),
        ).then(() => undefined),
      );
    }
    return { fired, skipped, alarm: state.alarm };
  }
}
