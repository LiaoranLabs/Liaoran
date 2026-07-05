import { DurableObject } from "cloudflare:workers";
import { drizzle as proxyDrizzle } from "drizzle-orm/sqlite-proxy";
import {
  buildTaskReminderRequests,
  LOCAL_DB_SCHEMA_VERSION,
  MIN_SUPPORTED_SCHEMA_VERSION,
  normalizeSyncPushRequest,
  schemaVersionNumber,
  SYNC_BOOTSTRAP_TABLES,
  SYNC_UPGRADE_REQUIRED_ERROR,
  SYNC_UPGRADE_REQUIRED_STATUS,
  SyncBootstrapResponseSchema,
  type SyncPushRequest,
  type SyncUpgradeRequiredResponse,
  type Task,
  type TaskReminderSource,
} from "@liaoran/shared";
import * as userSchema from "./db/user/schema";
import { errorMessage, log } from "./lib/log";
import { sqlLiteral } from "./lib/sql-log";
import {
  SyncSqlValidationError,
  toSyncParam,
} from "./lib/sync-sql";
import { ensureUserSqlCurrent } from "./lib/user-migrations";
import {
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
  type PendingTaskReminderPushReceipt,
} from "./services/mobile-push";
import { createTaskReminderNotification } from "./services/notification";
import * as taskService from "./services/task";
import {
  checkpointUserOps,
  countUserOpsSince,
  getUserOplogDeletedThrough,
  getUserOplogHead,
  getUserOplogHeadHash,
  ingestCloudSqlMutation,
  ingestUserOp,
  listUserOpsSince,
  prepareUserOplog,
  shouldServeSyncPullDump,
  syncPullMaxDiffOps,
  syncSqlStatementFailureOf,
} from "./sync/user-data";

const REMINDER_USER_KEY = "reminders:userId";
const REMINDER_SOURCES = ["dueDate"] as const;
const PUSH_RECEIPT_PREFIX = "pushReceipt:";
const PUSH_RECEIPT_RETRY_DELAY_MS = 5 * 60 * 1000;
const BOOTSTRAP_JOB_KEY = "sync:bootstrap:job";
const BOOTSTRAP_LOCAL_DUMP_PREFIX = "sync:bootstrap:dump:";

type ReminderTask = Pick<
  Task,
  "id" | "title" | "status" | "dueDate"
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
  schemaVersion: string;
  createdAt: string;
  localDumpKey?: string;
}

type UserDataRouteMethod = "GET" | "POST" | "*";

interface UserDataFetchRoute {
  method: UserDataRouteMethod;
  pathname: string;
  devOnly?: boolean;
  handler: (request: Request, url: URL) => Promise<Response>;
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

// How far behind this deploy's schema a sync client is. Missing version =
// legacy client from before version negotiation shipped — pass it through
// unchanged rather than bricking it. "upgrade": below the supported minimum,
// only an app update helps. "bootstrap": older but still supported — a fresh
// dump (which carries the current CREATE TABLE schema) brings its local
// tables up so newer-schema ops apply cleanly without an app update.
export function staleSyncSchema(
  version: string | null,
  minVersion: string = MIN_SUPPORTED_SCHEMA_VERSION,
  currentVersion: string = LOCAL_DB_SCHEMA_VERSION,
): "upgrade" | "bootstrap" | null {
  if (!version) return null;
  const num = schemaVersionNumber(version);
  if (num < schemaVersionNumber(minVersion)) return "upgrade";
  if (num < schemaVersionNumber(currentVersion)) return "bootstrap";
  return null;
}

function syncUpgradeRequiredResponse(): Response {
  return Response.json(
    {
      ok: false,
      error: SYNC_UPGRADE_REQUIRED_ERROR,
      minSchemaVersion: MIN_SUPPORTED_SCHEMA_VERSION,
      serverSchemaVersion: LOCAL_DB_SCHEMA_VERSION,
    } satisfies SyncUpgradeRequiredResponse,
    { status: SYNC_UPGRADE_REQUIRED_STATUS },
  );
}

// One DO per Liaoran user. Owns the user's ordered sync oplog and the
// transient websocket/reminder channels that still live with the same
// per-user coordinator during the local-db cutover.
export class UserData extends DurableObject<Env> {
  private dataSchemaReady = false;
  private readonly fetchRoutes: UserDataFetchRoute[] = [
    {
      method: "GET",
      pathname: "/connect",
      handler: (request) => this.handleConnect(request),
    },
    {
      method: "POST",
      pathname: "/broadcast",
      handler: (request) => this.handleBroadcast(request),
    },
    {
      method: "POST",
      pathname: "/sync/cloud-sql",
      handler: (request) => this.handleSyncCloudSql(request),
    },
    {
      method: "POST",
      pathname: "/sync/push",
      handler: (request) => this.handleSyncPush(request),
    },
    {
      method: "GET",
      pathname: "/sync/pull",
      handler: (request, url) => this.handleSyncPull(request, url),
    },
    {
      method: "GET",
      pathname: "/sync/bootstrap",
      handler: (request, url) => this.handleSyncBootstrapRequest(request, url),
    },
    {
      method: "GET",
      pathname: "/sync/bootstrap/dump",
      handler: (request, url) =>
        this.handleSyncBootstrapDumpRequest(request, url),
    },
    {
      method: "POST",
      pathname: "/sync/_test-flush",
      devOnly: true,
      handler: (request, url) => this.handleSyncTestFlush(request, url),
    },
    {
      method: "POST",
      pathname: "/reminders/reconcile-task",
      handler: (request) => this.handleReminderReconcileTask(request),
    },
    {
      method: "POST",
      pathname: "/reminders/delete-task",
      handler: (request) => this.handleReminderDeleteTask(request),
    },
    {
      method: "GET",
      pathname: "/reminders/_test-list",
      devOnly: true,
      handler: () => this.handleReminderTestList(),
    },
    {
      method: "POST",
      pathname: "/reminders/_test-fire",
      devOnly: true,
      handler: (request) => this.handleReminderTestFire(request),
    },
  ];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Schema is provisioned lazily on the first real operation (query /
    // dump / non-debug fetch all call ensureDataSql), not eagerly here.
    // Eager provisioning would resurrect a deleted orphan: deleteAll wipes
    // _migrations, and merely re-instantiating the DO (e.g. the Inspect
    // that confirms the delete) would recreate all tables from 0000_init.
    // ensureUserSqlCurrent is synchronous and DO events are serialized, so
    // the first request provisions before any interleaving.
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[][] }> {
    this.ensureDataSql();
    const cursor = this.ctx.storage.sql.exec(
      sql,
      ...(params as (string | number | boolean | null)[]),
    );
    const rows: unknown[][] = [];
    for (const row of cursor) {
      rows.push(Object.values(row as Record<string, unknown>));
    }
    return { rows };
  }

  async dump(tables: string[]): Promise<{ sql: string }> {
    this.ensureDataSql();
    return { sql: buildSqlDump(this.ctx.storage.sql, tables) };
  }

  private createInternalUserDb(userId: string): ReturnType<
    typeof proxyDrizzle<typeof userSchema>
  > {
    return proxyDrizzle(
      async (sql, params, method) => {
        const applied = await ingestCloudSqlMutation({
          storage: this.ctx.storage,
          sql: this.ctx.storage.sql,
          env: this.env,
          userId,
          statement: {
            sql,
            params: params.map(toSyncParam),
          },
        });
        const rows = applied.result.rows;
        if (applied.op) {
          this.fanoutSyncChanged(getUserOplogHead(this.ctx.storage.sql), 1);
        }
        if (method === "get") return { rows: rows[0] ?? [] };
        return { rows };
      },
      { schema: userSchema },
    );
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Debug introspection must work even when the schema or migrations are
    // broken, so it runs before ensureDataSql() and never mutates state.
    if (request.method === "GET" && url.pathname === "/debug/status") {
      return this.handleDebugStatus();
    }
    // Wipe this DO's storage (orphan cleanup). Runs before ensureDataSql()
    // so it doesn't recreate the schema just to delete it.
    if (request.method === "POST" && url.pathname === "/debug/delete") {
      return this.handleDebugDelete();
    }
    this.ensureDataSql();
    const route = this.matchFetchRoute(request.method, url.pathname);
    if (!route) return new Response("not found", { status: 404 });
    if (route.devOnly && !this.isDev()) {
      return new Response("not found", { status: 404 });
    }
    return route.handler(request, url);
  }

  private matchFetchRoute(
    method: string,
    pathname: string,
  ): UserDataFetchRoute | undefined {
    return this.fetchRoutes.find(
      (route) =>
        route.pathname === pathname &&
        (route.method === "*" || route.method === method),
    );
  }

  private async handleConnect(request: Request): Promise<Response> {
    if (request.method !== "GET") {
      return new Response("not found", { status: 404 });
    }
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

  private async handleBroadcast(request: Request): Promise<Response> {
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

  private async handleSyncCloudSql(request: Request): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();

    let body: { sql: string; params: unknown[] };
    try {
      const raw = (await request.json()) as {
        sql?: unknown;
        params?: unknown;
      };
      if (typeof raw.sql !== "string") throw new Error("invalid sql");
      body = {
        sql: raw.sql,
        params: Array.isArray(raw.params) ? raw.params : [],
      };
    } catch (err) {
      return Response.json(
        {
          error:
            err instanceof Error ? err.message : "invalid cloud sync sql",
        },
        { status: 400 },
      );
    }

    try {
      const applied = await ingestCloudSqlMutation({
        storage: this.ctx.storage,
        sql: this.ctx.storage.sql,
        env: this.env,
        userId,
        statement: {
          sql: body.sql,
          params: body.params.map(toSyncParam),
        },
      });
      const head = getUserOplogHead(this.ctx.storage.sql);
      if (applied.op) this.fanoutSyncChanged(head, 1);
      return Response.json({
        ok: true,
        head,
        op: applied.op,
        result: applied.result,
      });
    } catch (err) {
      const response = this.syncMutationErrorResponse(err);
      if (response) return response;
      throw err;
    }
  }

  private async handleSyncPush(request: Request): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();

    let body: SyncPushRequest;
    let rawBody: unknown;
    try {
      rawBody = await request.json();
      body = await normalizeSyncPushRequest(rawBody);
    } catch (err) {
      log.critical("sync-push", "request rejected", {
        userId,
        status: 400,
        phase: "parse",
        ...this.syncPushRequestLogFields(rawBody),
        error: errorMessage(err),
      });
      return Response.json(
        {
          error:
            err instanceof Error ? err.message : "invalid sync push",
        },
        { status: 400 },
      );
    }
    if (staleSyncSchema(body.schemaVersion ?? null) === "upgrade") {
      return syncUpgradeRequiredResponse();
    }

    const results = [];
    for (const [opIndex, op] of body.ops.entries()) {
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
          this.logSyncPushOpRejected({
            userId,
            op,
            opIndex,
            error: err,
            status: 400,
          });
        }
        const response = this.syncMutationErrorResponse(err);
        if (response) return response;
        throw err;
      }
    }
    const head = getUserOplogHead(this.ctx.storage.sql);
    if (results.length > 0) {
      this.fanoutSyncChanged(head, results.length);
    }
    this.ctx.waitUntil(
      checkpointUserOps({
        sql: this.ctx.storage.sql,
        env: this.env,
        userId,
      }).catch((err) => {
        log.warn("user-data", "oplog checkpoint failed", {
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

  private async handleSyncPull(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    const staleSchema = staleSyncSchema(url.searchParams.get("schemaVersion"));
    if (staleSchema === "upgrade") return syncUpgradeRequiredResponse();
    const sinceRaw = url.searchParams.get("since") ?? "0";
    const since = Number.parseInt(sinceRaw, 10);
    if (!Number.isFinite(since) || since < 0) {
      return Response.json({ error: "invalid since" }, { status: 400 });
    }
    if (staleSchema === "bootstrap") {
      return this.handleSyncBootstrap(userId);
    }
    const sql = this.ctx.storage.sql;
    await prepareUserOplog(sql);
    if (since < getUserOplogDeletedThrough(sql)) {
      return this.handleSyncBootstrap(userId);
    }
    const opCount = countUserOpsSince(sql, since);
    if (shouldServeSyncPullDump(opCount, syncPullMaxDiffOps(this.env))) {
      return this.handleSyncBootstrap(userId);
    }
    return Response.json({
      ok: true,
      ops: listUserOpsSince(sql, since),
      head: getUserOplogHead(sql),
      headHash: getUserOplogHeadHash(sql),
    });
  }

  private async handleSyncBootstrapRequest(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    const staleSchema = staleSyncSchema(url.searchParams.get("schemaVersion"));
    if (staleSchema === "upgrade") return syncUpgradeRequiredResponse();
    return this.handleSyncBootstrap(userId);
  }

  private async handleSyncBootstrapDumpRequest(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    return this.handleSyncBootstrapDump(url);
  }

  private async handleSyncTestFlush(
    request: Request,
    url: URL,
  ): Promise<Response> {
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
      ...(await checkpointUserOps({
        sql: this.ctx.storage.sql,
        env: this.env,
        userId,
        retentionTail,
      })),
    });
  }

  private async handleReminderReconcileTask(
    request: Request,
  ): Promise<Response> {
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

  private async handleReminderDeleteTask(request: Request): Promise<Response> {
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

  private async handleReminderTestList(): Promise<Response> {
    return Response.json(await this.getReminderState());
  }

  private async handleReminderTestFire(request: Request): Promise<Response> {
    const body = (await request.json()) as TestFireBody;
    const result = await this.fireDueReminders(parseNow(body.now));
    return Response.json({ ok: true, ...result });
  }

  private syncPushRequestLogFields(rawBody: unknown): Record<string, unknown> {
    if (!rawBody || typeof rawBody !== "object") {
      return { bodyShape: rawBody === null ? "null" : typeof rawBody };
    }
    const ops = (rawBody as { ops?: unknown }).ops;
    if (!Array.isArray(ops)) return { opCount: null };
    const summaries = ops
      .slice(0, 20)
      .map((op) => (op && typeof op === "object" ? op : null))
      .filter((op): op is Record<string, unknown> => op !== null);
    const opIds = summaries
      .map((op) => op.opId)
      .filter((value): value is string => typeof value === "string");
    const clientIds = [
      ...new Set(
        summaries
          .map((op) => op.clientId)
          .filter((value): value is string => typeof value === "string"),
      ),
    ];
    return {
      opCount: ops.length,
      opIds,
      clientIds,
      opIdsTruncated: ops.length > summaries.length,
    };
  }

  private logSyncPushOpRejected(params: {
    userId: string;
    op: SyncPushRequest["ops"][number];
    opIndex: number;
    error: unknown;
    status: number;
  }): void {
    const payload = params.op.payload as { statements?: unknown[] } | undefined;
    // applySqlOp stamps the failing statement (params interpolated into a
    // replayable statement) onto the error; surface it here so this line
    // alone answers which statement broke and how.
    const failure = syncSqlStatementFailureOf(params.error);
    log.critical("sync-push", "op rejected", {
      userId: params.userId,
      status: params.status,
      opIndex: params.opIndex,
      opId: params.op.opId,
      clientId: params.op.clientId,
      entity: params.op.entity,
      entityId: params.op.entityId,
      kind: params.op.kind,
      payloadHash: params.op.payloadHash,
      statementCount: Array.isArray(payload?.statements)
        ? payload.statements.length
        : undefined,
      failedStatementIndex: failure?.statementIndex,
      failedSql: failure?.sql,
      error: errorMessage(params.error),
    });
  }

  private syncMutationErrorResponse(err: unknown): Response | null {
    if (err instanceof SyncSqlValidationError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    if (taskService.isUniqueConstraintError(err)) {
      return Response.json(
        { error: err instanceof Error ? err.message : String(err) },
        { status: 409 },
      );
    }
    return null;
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
      ws.close(code, "user-data close");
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

  private isDev(): boolean {
    return this.env.IS_DEV === "1";
  }

  private ensureDataSql(): void {
    if (this.dataSchemaReady) return;
    ensureUserSqlCurrent(this.ctx.storage.sql);
    this.dataSchemaReady = true;
  }

  // Read-only snapshot of this user DO's storage for the backoffice
  // debug tool: which tables exist, applied migration tags, oplog head,
  // and per-table row counts. Every probe is guarded so a half-migrated
  // or empty DB reports what it can instead of throwing.
  private handleDebugStatus(): Response {
    const sql = this.ctx.storage.sql;
    const status: Record<string, unknown> = { ok: true };
    try {
      const tables = [
        ...sql.exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        ),
      ]
        .map((row) => row.name)
        // Skip Cloudflare's internal DO storage tables (_cf_KV etc.):
        // SQLite's authorizer forbids reading them (SQLITE_AUTH) and they
        // aren't user data.
        .filter((name) => !name.startsWith("_cf_"));
      status.tables = tables;
      const has = (table: string) => tables.includes(table);

      status.migrations = has("_migrations")
        ? [
            ...sql.exec<{ id: string }>(
              "SELECT id FROM _migrations ORDER BY id",
            ),
          ].map((row) => row.id)
        : null;

      status.oplogHeadSeq = has("user_oplog")
        ? ([
            ...sql.exec<{ seq: number | null }>(
              "SELECT MAX(seq) AS seq FROM user_oplog",
            ),
          ][0]?.seq ?? 0)
        : null;

      const rowCounts: Record<string, number | string> = {};
      for (const table of tables) {
        if (table === "_migrations") continue;
        try {
          const quoted = `"${table.replaceAll('"', '""')}"`;
          rowCounts[table] =
            [...sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${quoted}`)][0]
              ?.n ?? 0;
        } catch (error) {
          rowCounts[table] = `error: ${errorMessage(error)}`;
        }
      }
      status.rowCounts = rowCounts;
    } catch (error) {
      status.ok = false;
      status.error = errorMessage(error);
    }
    return Response.json(status);
  }

  // Wipe all stored data for this DO. Orphan cleanup only — the caller
  // (backoffice) refuses to invoke this for a DO owned by a live user.
  private async handleDebugDelete(): Promise<Response> {
    this.dataSchemaReady = false;
    await this.ctx.storage.deleteAll();
    return Response.json({ deleted: true });
  }

  private async handleSyncBootstrap(_userId: string): Promise<Response> {
    const job = await this.createBootstrapJob();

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
          schemaVersion: job.schemaVersion,
          createdAt: job.createdAt,
          dump: {
            format: "sqlite-sql",
            url: dumpUrl,
            tables: [...SYNC_BOOTSTRAP_TABLES],
          },
        },
        ops: [],
        head: job.seq,
        headHash: job.headHash,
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
    return new Response("Not found", { status: 404 });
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
    return job.localDumpKey ?? `${BOOTSTRAP_LOCAL_DUMP_PREFIX}${job.seq}:current`;
  }

  private async createBootstrapJob(): Promise<StoredBootstrapJob> {
    const stored =
      await this.ctx.storage.get<StoredBootstrapJob>(BOOTSTRAP_JOB_KEY);
    const head = getUserOplogHead(this.ctx.storage.sql);
    const headHash = getUserOplogHeadHash(this.ctx.storage.sql);

    if (
      stored?.localDumpKey &&
      stored.schemaVersion === LOCAL_DB_SCHEMA_VERSION &&
      stored.seq === head &&
      stored.headHash === headHash
    ) {
      return stored;
    }

    const job: StoredBootstrapJob = {
      seq: head,
      headHash,
      schemaVersion: LOCAL_DB_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      localDumpKey: stored?.localDumpKey,
    };
    const next = await this.completeBootstrapJob(job);
    await this.ctx.storage.put(BOOTSTRAP_JOB_KEY, next);
    return next;
  }

  private async completeBootstrapJob(
    job: StoredBootstrapJob,
  ): Promise<StoredBootstrapJob> {
    const localDumpKey = `${BOOTSTRAP_LOCAL_DUMP_PREFIX}${job.seq}:${crypto.randomUUID()}`;
    const { sql } = await this.dump([...SYNC_BOOTSTRAP_TABLES]);
    await this.ctx.storage.put(localDumpKey, sql);

    return {
      ...job,
      localDumpKey,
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
    db: ReturnType<typeof proxyDrizzle<typeof userSchema>>,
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
          log.warn("user-data", "push receipt check failed", {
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

    const db = this.createInternalUserDb(userId);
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
                log.warn("user-data", "task reminder push fanout failed", {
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

function buildSqlDump(sql: SqlStorage, tables: string[]): string {
  const statements = [
    "PRAGMA foreign_keys=OFF;",
    "BEGIN TRANSACTION;",
  ];

  for (const table of tables) {
    statements.push(...schemaStatements(sql, table));
    statements.push(...insertStatements(sql, table));
  }

  statements.push("COMMIT;", "PRAGMA foreign_keys=ON;");
  return `${statements.join("\n")}\n`;
}

function schemaStatements(sql: SqlStorage, table: string): string[] {
  const rows = [
    ...sql.exec<{ type: string; name: string; sql: string | null }>(
      `SELECT type, name, sql
       FROM sqlite_master
       WHERE tbl_name = ? AND sql IS NOT NULL
         AND type IN ('table', 'index', 'trigger')
       ORDER BY CASE type
         WHEN 'table' THEN 0
         WHEN 'index' THEN 1
         ELSE 2
       END, name`,
      table,
    ),
  ];
  return rows.flatMap((row) => (row.sql ? [`${row.sql};`] : []));
}

function insertStatements(sql: SqlStorage, table: string): string[] {
  const columns = [
    ...sql.exec<{ name: string }>(`PRAGMA table_info(${quoteIdentifier(table)})`),
  ].map((row) => row.name);
  if (columns.length === 0) return [];

  const selectList = columns.map(quoteIdentifier).join(", ");
  const rows = [
    ...sql.exec<Record<string, SqlStorageValue>>(
      `SELECT ${selectList} FROM ${quoteIdentifier(table)}`,
    ),
  ];
  if (rows.length === 0) return [];

  const columnList = columns.map(quoteIdentifier).join(", ");
  return rows.map((row) => {
    const values = columns.map((column) => sqlLiteral(row[column])).join(", ");
    return `INSERT INTO ${quoteIdentifier(table)} (${columnList}) VALUES (${values});`;
  });
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

