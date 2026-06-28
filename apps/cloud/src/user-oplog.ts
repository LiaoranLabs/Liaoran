import { DurableObject } from "cloudflare:workers";
import {
  buildTaskReminderRequests,
  normalizeSyncPushRequest,
  SYNC_BOOTSTRAP_TABLES,
  SyncBootstrapResponseSchema,
  type SyncPushRequest,
  type Task,
  type TaskReminderSource,
} from "@liaoran/shared";
import { getD1Manager, type D1SqlDumpExportResult } from "./lib/d1-manager";
import { log } from "./lib/log";
import { SyncSqlValidationError } from "./lib/sync-sql";
import { getUserDb, getUserDbBinding } from "./lib/user-db";
import {
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
  type PendingTaskReminderPushReceipt,
} from "./services/mobile-push";
import { createTaskReminderNotification } from "./services/notification";
import * as taskService from "./services/task";
import {
  flushUserOpsToArchive,
  getUserOplogHead,
  getUserOplogHeadHash,
  ingestUserOp,
  listUserOpsSinceWithArchive,
} from "./sync/user-oplog";

const REMINDER_USER_KEY = "reminders:userId";
const REMINDER_SOURCES = ["dueDate", "reviewAt"] as const;
const PUSH_RECEIPT_PREFIX = "pushReceipt:";
const PUSH_RECEIPT_RETRY_DELAY_MS = 5 * 60 * 1000;
const BOOTSTRAP_JOB_KEY = "sync:bootstrap:job";
const BOOTSTRAP_LOCAL_DUMP_PREFIX = "sync:bootstrap:dump:";
const BOOTSTRAP_REMOTE_DUMP_PREFIX = "sync:bootstrap:remote:";
const BOOTSTRAP_RETRY_AFTER_MS = 1000;
const BOOTSTRAP_URL_REFRESH_SKEW_MS = 5 * 60 * 1000;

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

interface StoredBootstrapJob {
  seq: number;
  headHash: string;
  createdAt: string;
  status: "pending" | "ready";
  atBookmark?: string;
  downloadUrl?: string;
  expiresAt?: string;
  filename?: string;
  localDumpKey?: string;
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

// One DO per Liaoran user. Owns the user's ordered sync oplog and the
// transient websocket/reminder channels that still live with the same
// per-user coordinator during the local-db cutover.
export class UserOpLog extends DurableObject<Env> {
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

    if (url.pathname === "/sync/push" && request.method === "POST") {
      const userId = this.getSyncUserId(request);
      if (!userId) return this.syncUnauthorized();

      let body: SyncPushRequest;
      try {
        body = await normalizeSyncPushRequest(await request.json());
      } catch (err) {
        return Response.json(
          {
            error:
              err instanceof Error ? err.message : "invalid sync push",
          },
          { status: 400 },
        );
      }

      const results = [];
      for (const op of body.ops) {
        try {
          results.push(
            await ingestUserOp({
              sql: this.ctx.storage.sql,
              env: this.env,
              userId,
              op,
            }),
          );
        } catch (err) {
          if (err instanceof SyncSqlValidationError) {
            return Response.json({ error: err.message }, { status: 400 });
          }
          throw err;
        }
      }
      const head = getUserOplogHead(this.ctx.storage.sql);
      if (results.length > 0) {
        this.fanoutSyncChanged(head, results.length);
      }
      this.ctx.waitUntil(
        flushUserOpsToArchive({
          sql: this.ctx.storage.sql,
          env: this.env,
          userId,
        }).catch((err) => {
          log.warn("user-oplog", "oplog archive flush failed", {
            userId,
            error: err instanceof Error ? err.message : String(err),
          });
        }),
      );
      return Response.json({
        ok: true,
        head,
        results,
      });
    }

    if (url.pathname === "/sync/pull" && request.method === "GET") {
      const userId = this.getSyncUserId(request);
      if (!userId) return this.syncUnauthorized();
      const sinceRaw = url.searchParams.get("since") ?? "0";
      const since = Number.parseInt(sinceRaw, 10);
      if (!Number.isFinite(since) || since < 0) {
        return Response.json({ error: "invalid since" }, { status: 400 });
      }
      return Response.json({
        ok: true,
        ops: await listUserOpsSinceWithArchive({
          sql: this.ctx.storage.sql,
          env: this.env,
          userId,
          since,
        }),
        head: getUserOplogHead(this.ctx.storage.sql),
      });
    }

    if (url.pathname === "/sync/bootstrap" && request.method === "GET") {
      const userId = this.getSyncUserId(request);
      if (!userId) return this.syncUnauthorized();
      return this.handleSyncBootstrap(userId);
    }

    if (url.pathname === "/sync/bootstrap/dump" && request.method === "GET") {
      const userId = this.getSyncUserId(request);
      if (!userId) return this.syncUnauthorized();
      return this.handleSyncBootstrapDump(url);
    }

    if (url.pathname === "/sync/_test-flush" && request.method === "POST") {
      const userId = this.getSyncUserId(request);
      if (!userId) return this.syncUnauthorized();
      const retentionTailRaw = url.searchParams.get("retentionTail") ?? "0";
      const retentionTail = Number.parseInt(retentionTailRaw, 10);
      if (!Number.isFinite(retentionTail) || retentionTail < 0) {
        return Response.json(
          { error: "invalid retentionTail" },
          { status: 400 },
        );
      }
      return Response.json({
        ok: true,
        ...(await flushUserOpsToArchive({
          sql: this.ctx.storage.sql,
          env: this.env,
          userId,
          retentionTail,
        })),
      });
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
      ws.close(code, "user-oplog close");
    } catch {
      // already closed
    }
  }

  private getSyncUserId(request: Request): string | null {
    return request.headers.get("x-liaoran-user-id");
  }

  private syncUnauthorized(): Response {
    return Response.json({ error: "auth required" }, { status: 401 });
  }

  private async handleSyncBootstrap(userId: string): Promise<Response> {
    const job = await this.getOrCreateBootstrapJob(userId);
    const head = getUserOplogHead(this.ctx.storage.sql);
    const headHash = getUserOplogHeadHash(this.ctx.storage.sql);

    if (job.status === "pending") {
      return Response.json(
        SyncBootstrapResponseSchema.parse({
          ok: true,
          status: "pending",
          retryAfterMs: BOOTSTRAP_RETRY_AFTER_MS,
          head,
          headHash,
        }),
      );
    }

    const dumpUrl = `/api/sync/bootstrap/dump?key=${encodeURIComponent(
      this.bootstrapDumpKey(job),
    )}`;

    return Response.json(
      SyncBootstrapResponseSchema.parse({
        ok: true,
        status: "ready",
        baseline: {
          seq: job.seq,
          headHash: job.headHash,
          createdAt: job.createdAt,
          dump: {
            format: "d1-sql",
            url: dumpUrl,
            ...(job.expiresAt ? { expiresAt: job.expiresAt } : {}),
            tables: [...SYNC_BOOTSTRAP_TABLES],
          },
        },
        ops: await listUserOpsSinceWithArchive({
          sql: this.ctx.storage.sql,
          env: this.env,
          userId,
          since: job.seq,
        }),
        head,
        headHash,
      }),
    );
  }

  private async handleSyncBootstrapDump(url: URL): Promise<Response> {
    const key = url.searchParams.get("key");
    if (!key) {
      return new Response("Not found", { status: 404 });
    }

    if (key.startsWith(BOOTSTRAP_LOCAL_DUMP_PREFIX)) {
      const sql = await this.ctx.storage.get<string>(key);
      if (!sql) return new Response("Not found", { status: 404 });
      return this.sqlDumpResponse(sql);
    }

    const job = await this.ctx.storage.get<StoredBootstrapJob>(
      BOOTSTRAP_JOB_KEY,
    );
    if (
      !job ||
      job.status !== "ready" ||
      key !== this.bootstrapDumpKey(job) ||
      !job.downloadUrl
    ) {
      return new Response("Not found", { status: 404 });
    }
    if (!this.isBootstrapJobFresh(job)) {
      return new Response("Bootstrap dump expired", { status: 410 });
    }

    const response = await fetch(job.downloadUrl);
    if (!response.ok) {
      return new Response("Bootstrap dump unavailable", { status: 502 });
    }
    return this.sqlDumpResponse(await response.text());
  }

  private sqlDumpResponse(sql: string): Response {
    return new Response(sql, {
      headers: {
        "cache-control": "private, max-age=300",
        "content-type": "text/plain; charset=utf-8",
      },
    });
  }

  private bootstrapDumpKey(job: StoredBootstrapJob): string {
    return (
      job.localDumpKey ??
      `${BOOTSTRAP_REMOTE_DUMP_PREFIX}${job.seq}:${job.atBookmark ?? "current"}`
    );
  }

  private async getOrCreateBootstrapJob(
    userId: string,
  ): Promise<StoredBootstrapJob> {
    const stored =
      await this.ctx.storage.get<StoredBootstrapJob>(BOOTSTRAP_JOB_KEY);

    if (stored?.status === "ready" && this.isBootstrapJobFresh(stored)) {
      return stored;
    }
    // Resume an in-flight export, or (when missing or stale-ready) start
    // a fresh one pinned at the current oplog head. Both run the same
    // export step.
    const job: StoredBootstrapJob =
      stored?.status === "pending"
        ? stored
        : {
            seq: getUserOplogHead(this.ctx.storage.sql),
            headHash: getUserOplogHeadHash(this.ctx.storage.sql),
            createdAt: new Date().toISOString(),
            status: "pending",
          };
    return this.runBootstrapExport(userId, job);
  }

  private isBootstrapJobFresh(job: StoredBootstrapJob): boolean {
    if (job.localDumpKey) return true;
    if (!job.expiresAt) return false;
    return Date.parse(job.expiresAt) - Date.now() > BOOTSTRAP_URL_REFRESH_SKEW_MS;
  }

  private async runBootstrapExport(
    userId: string,
    job: StoredBootstrapJob,
  ): Promise<StoredBootstrapJob> {
    const d1 = getD1Manager(this.env);
    const { databaseId } = await getUserDbBinding(
      userId,
      this.env.liaoran_control,
      d1,
    );
    const result = await d1.exportSqlDump({
      databaseId,
      tables: SYNC_BOOTSTRAP_TABLES,
      ...(job.atBookmark ? { currentBookmark: job.atBookmark } : {}),
    });

    const next =
      result.status === "complete"
        ? await this.completeBootstrapJob(job, result)
        : {
            ...job,
            status: "pending" as const,
            atBookmark: result.atBookmark ?? job.atBookmark,
          };
    await this.ctx.storage.put(BOOTSTRAP_JOB_KEY, next);
    return next;
  }

  private async completeBootstrapJob(
    job: StoredBootstrapJob,
    result: Extract<D1SqlDumpExportResult, { status: "complete" }>,
  ): Promise<StoredBootstrapJob> {
    let localDumpKey: string | undefined;
    if (result.sql) {
      localDumpKey = `${BOOTSTRAP_LOCAL_DUMP_PREFIX}${job.seq}:${crypto.randomUUID()}`;
      await this.ctx.storage.put(localDumpKey, result.sql);
      if (job.localDumpKey && job.localDumpKey !== localDumpKey) {
        await this.ctx.storage.delete(job.localDumpKey);
      }
    }

    return {
      ...job,
      status: "ready",
      atBookmark: result.atBookmark ?? job.atBookmark,
      downloadUrl: result.downloadUrl,
      expiresAt: result.expiresAt,
      filename: result.filename,
      localDumpKey: localDumpKey ?? job.localDumpKey,
    };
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
          log.warn("user-oplog", "push receipt check failed", {
            error: err instanceof Error ? err.message : String(err),
          });
          await this.restorePushReceiptChecks(receipts);
          await this.rearmAlarm();
        }),
    );
  }

  private fanoutSyncChanged(head: number, opCount: number) {
    const body = JSON.stringify({ type: "sync.changed", head, opCount });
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
                log.warn("user-oplog", "task reminder push fanout failed", {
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
