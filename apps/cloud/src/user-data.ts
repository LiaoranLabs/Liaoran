import {
  AUTOMATION_PAUSED_STATUSES,
  buildTaskReminderRequests,
  DAY_MS,
  SYNC_PROTOCOL_VERSION,
  nextRecurrenceOccurrenceAfter,
  PENDING_COMMENT_AUTHOR_ID,
  REMINDER_DELIVERY_GRACE_MS,
  SYNC_UPGRADE_REQUIRED_STATUS,
  SyncGenerationSchema,
  TaskRecurrenceSchema,
  type SyncEntityRef,
  type Task,
  type TaskReminderSource,
} from "@liaoran/shared";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import { getAgentByName } from "agents";
import { DurableObject } from "cloudflare:workers";
import { createTenantDb, type TenantDb } from "./db";
import { PostgresStore } from "./db/postgres";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "./lib/billing/entitlements";
import { asBillingLimitError } from "./lib/billing/errors";
import { errorMessage, log } from "./lib/log";
import { isQuietTaskAssistant } from "./lib/task-automation-mode";
import {
  isUserActivityRecent,
  USER_ACTIVITY_PREFERENCE_KEY,
} from "./lib/user-activity";
import { getAgentUser, listAgents } from "./services/agent";
import {
  commentTriggeredBrief,
  scheduledTriggeredBrief,
  startAgentExecutionRun,
} from "./services/agent-dispatch";
import { createComment, getComment } from "./services/comment";
import {
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
  type PendingTaskReminderPushReceipt,
} from "./services/mobile-push";
import { createTaskReminderNotification } from "./services/notification";
import {
  listActiveDevicePushTokens,
  redactPushToken,
} from "./services/push-token";
import * as taskService from "./services/task";
import { listActiveTasksForTask } from "./services/task-workflow";
import {
  createWorkspaceFileShare,
  getWorkspaceFileShare,
  listWorkspaceFileShares,
  requireWorkspaceFileShareSigningKey,
  resolveWorkspaceFileShare,
  revokeWorkspaceFileShare,
  revokeWorkspaceFileShares,
  revokeWorkspaceFileSharesById,
  type CreatedWorkspaceFileShare,
  type CreateWorkspaceFileShareInput,
  type ListWorkspaceFileSharesInput,
  type ListWorkspaceFileSharesResult,
  type ResolvedWorkspaceFileShare,
  type ResolveWorkspaceFileShareInput,
  type RevokeWorkspaceFileShareInput,
  type RevokeWorkspaceFileSharesByIdInput,
  type RevokeWorkspaceFileSharesByIdResult,
  type RevokeWorkspaceFileSharesInput,
} from "./services/workspace-file-share";
import { ensureSyncMetadata } from "./sync/metadata";
import {
  executeEntityMutation,
  SyncMutationRequestSchema,
  EntityMutationRejectedError,
  executeEntitySqlBatch,
  executeTenantSql,
  getEntitySyncHead,
  pullEntityChanges,
  readOrCreateSyncGeneration,
  syncBootstrap,
  type EntitySqlOperation,
} from "./sync/user-data";
export const SYNC_USER_ID_HEADER = "x-liaoran-user-id";
const OWNER_USER_KEY = "identity:userId";
const REMINDER_USER_KEY = "reminders:userId";
const REMINDER_INTEGRITY_REPAIR_AT_KEY = "reminders:integrityRepairAt:v2";
const REMINDER_SOURCES = ["dueDate"] as const;
const AGENT_AUTO_RUN_COUNT_PREFIX = "agentAutoRun:";
const CAPPED_DISPATCH_PREFIX = "cappedDispatch:";
const MENTION_DISPATCHED_PREFIX = "mentionDispatched:";
const PAUSED_TASK_STATUSES = new Set([
  "done",
  "archived",
  "blocked",
  "someday",
]);
const NON_STALL_DECLINE_REASONS = new Set([
  "agent_not_found",
  "task_has_active_task",
]);
const PUSH_RECEIPT_PREFIX = "pushReceipt:";
const PUSH_RECEIPT_RETRY_DELAY_MS = 5 * 60 * 1000;
const ACTIVITY_TOUCH_THROTTLE_MS = 5 * 60 * 1000;
const REMINDER_INTEGRITY_THROTTLE_MS = 60 * 60 * 1000;
const SYNC_MUTATION_BODY_BYTES = 1000000;
const ALARM_TIME_BUDGET_MS = 20000;
const AUTO_DISPATCH_TIMEOUT_MS = 10000;
const ALARM_WATCHDOG_MS = 2 * 60000;
const ALARM_RETRY_FLOOR_MS = 60000;
const SLOW_ALARM_WARN_MS = 5000;
const SLOW_LIST_WARN_MS = 2000;
type ReminderTask = Pick<Task, "id" | "title" | "status" | "dueDate"> & {
  description?: string | null;
  recurrence?: unknown;
  assigneeId?: string | null;
};
interface StoredReminder {
  taskId: string;
  triggerAt: string;
  title: string;
  source: TaskReminderSource;
  dispatchOnly?: boolean;
}
interface StoredPushReceipt {
  receiptId: string;
  token: string;
  deviceId: string;
  claimId: string;
  checkAfterAt: string;
}
interface StoredCappedDispatch {
  taskId: string;
  agentId: string;
  triggerAt: string;
  retryAt: string;
}
interface ReconcileTaskBody {
  userId: string;
  task: ReminderTask;
  now?: string;
}
interface TestFireBody {
  now?: string;
}
type AutoDispatchResult =
  | {
      ok: true;
    }
  | {
      ok: false;
      reason: string;
      message: string;
      retryAt?: Date;
    };
interface FireResult {
  fired: number;
  skipped: number;
  alarm: string | null;
}
interface ReminderPushFanout {
  notification: Awaited<ReturnType<typeof createTaskReminderNotification>>;
  taskId: string;
  source: TaskReminderSource;
}
type ResolveRunnableAgent = (
  assigneeId: string,
) => Promise<Awaited<ReturnType<typeof getAgentUser>> | null>;
const REMINDER_TASK_COLUMNS =
  "id, title, status, description, due_date, assignee_id, recurrence";
function rowToReminderTask(raw: unknown[]): ReminderTask {
  const [id, title, status, description, dueDate, assigneeId, recurrence] =
    raw as [
      string,
      string,
      ReminderTask["status"],
      string | null,
      string | null,
      string | null,
      string | null,
    ];
  return {
    id,
    title,
    status,
    description,
    dueDate: dueDate == null ? null : new Date(dueDate),
    assigneeId,
    recurrence,
  };
}
function nextStoredRecurrenceDue(
  recurrence: unknown,
  dueDate: Date,
  now: Date,
): Date | null {
  const rule = TaskRecurrenceSchema.parse(
    typeof recurrence === "string" ? JSON.parse(recurrence) : recurrence,
  );
  return nextRecurrenceOccurrenceAfter(rule, dueDate, now);
}
interface ReminderState {
  reminders: StoredReminder[];
  cappedDispatches: StoredCappedDispatch[];
  alarm: string | null;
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
function reminderFiredKey(source: TaskReminderSource, taskId: string): string {
  return `reminderFired:${source}:${taskId}`;
}
function pushReceiptKey(receiptId: string): string {
  return `${PUSH_RECEIPT_PREFIX}${receiptId}`;
}
function cappedDispatchKey(taskId: string): string {
  return `${CAPPED_DISPATCH_PREFIX}${taskId}`;
}
function autoRunCapWindow(now: Date): {
  countKey: string;
  resetAt: Date;
} {
  const dayStartMs = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  return {
    countKey: `${AGENT_AUTO_RUN_COUNT_PREFIX}${new Date(dayStartMs)
      .toISOString()
      .slice(0, 10)}`,
    resetAt: new Date(dayStartMs + DAY_MS),
  };
}
function parseNow(value: string | undefined): Date {
  return value ? new Date(value) : new Date();
}
async function readJsonWithByteLimit(
  request: Request,
  limit: number,
): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > limit) {
    throw new Error("sync mutation body exceeds the encoded size limit");
  }
  if (!request.body) throw new Error("sync mutation body is required");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("sync mutation body exceeds the encoded size limit");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
function hasMismatchedSyncSchema(version: string | null): boolean {
  return version !== SYNC_PROTOCOL_VERSION;
}
function syncUpgradeRequiredResponse(): Response {
  return Response.json(
    {
      mode: "upgrade_required",
      requiredSchemaVersion: SYNC_PROTOCOL_VERSION,
    },
    { status: SYNC_UPGRADE_REQUIRED_STATUS },
  );
}
export class UserData extends DurableObject<Env> {
  private syncMetadataReady = false;
  private databaseStore: PostgresStore | null = null;
  private get database(): PostgresStore {
    if (!this.databaseStore)
      throw new Error("UserData owner is not initialized");
    return this.databaseStore;
  }
  private lastActivityTouchMs = 0;
  private reminderIntegrityRepairRunning = false;
  private knownReminderUserId: string | null = null;
  private knownIntegrityRepairedAt: number | null | undefined = undefined;
  private readonly fetchRoutes: UserDataFetchRoute[] = [
    {
      method: "GET",
      pathname: "/connect",
      handler: async (request) => await this.handleConnect(request),
    },
    {
      method: "POST",
      pathname: "/broadcast",
      handler: (request) => this.handleBroadcast(request),
    },
    {
      method: "POST",
      pathname: "/sync/mutate",
      handler: async (request) => await this.handleSyncMutate(request),
    },
    {
      method: "GET",
      pathname: "/sync/deltas",
      handler: async (request, url) =>
        await this.handleSyncDeltas(request, url),
    },
    {
      method: "GET",
      pathname: "/sync/bootstrap",
      handler: async (request, url) =>
        await this.handleSyncBootstrap(request, url),
    },
    {
      method: "POST",
      pathname: "/reminders/reconcile-task",
      devOnly: true,
      handler: (request) => this.handleReminderReconcileTask(request),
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
    ctx.blockConcurrencyWhile(async () => {
      const [alarm, userId] = await Promise.all([
        this.ctx.storage.getAlarm(),
        this.ctx.storage.get<string>(REMINDER_USER_KEY),
      ]);
      // Keep constructor input-gating limited to DO storage. PostgreSQL
      // activity checks happen in the alarm, outside blockConcurrencyWhile.
      if (alarm == null && userId) {
        await this.ctx.storage.setAlarm(Date.now() + ALARM_RETRY_FLOOR_MS);
      }
    });
  }
  async touchUserActivity(userId: string, at?: string): Promise<void> {
    await this.ensureSyncMetadataReady(userId);
    const activityAt = at == null ? new Date() : new Date(at);
    if (!Number.isFinite(activityAt.getTime())) {
      throw new Error("invalid user activity timestamp");
    }
    const iso = activityAt.toISOString();
    await executeTenantSql({
      storage: this.database,
      statement: `INSERT INTO user_preferences (key, value, updated_at)
        VALUES ($1, $2, $3)
        ON CONFLICT(tenant_key, key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
        WHERE user_preferences.value IS NULL
          OR user_preferences.value < excluded.value`,
      values: [USER_ACTIVITY_PREFERENCE_KEY, iso, iso],
    });
  }
  private assertOwnerUserId(ownerUserId: string): void {
    if (
      typeof ownerUserId !== "string" ||
      ownerUserId.length === 0 ||
      !this.ctx.id.equals(this.env.UserData.idFromName(ownerUserId))
    ) {
      throw new Error("Invalid UserData owner");
    }
  }
  async createWorkspaceFileShare(
    input: CreateWorkspaceFileShareInput,
  ): Promise<CreatedWorkspaceFileShare> {
    await this.requireDatabase(input.ownerUserId);
    return this.database.transaction(
      async () =>
        await createWorkspaceFileShare(
          this.database.sql,
          requireWorkspaceFileShareSigningKey(this.env),
          this.ctx.id.toString(),
          input,
        ),
    );
  }
  async getWorkspaceFileShare(
    input: CreateWorkspaceFileShareInput,
  ): Promise<CreatedWorkspaceFileShare | null> {
    await this.requireDatabase(input.ownerUserId);
    return this.database.transaction(
      async () =>
        await getWorkspaceFileShare(
          this.database.sql,
          requireWorkspaceFileShareSigningKey(this.env),
          this.ctx.id.toString(),
          input,
        ),
    );
  }
  async listWorkspaceFileShares(
    input: ListWorkspaceFileSharesInput,
  ): Promise<ListWorkspaceFileSharesResult> {
    await this.requireDatabase(input.ownerUserId);
    return this.database.transaction(
      async () =>
        await listWorkspaceFileShares(
          this.database.sql,
          requireWorkspaceFileShareSigningKey(this.env),
          this.ctx.id.toString(),
          input,
        ),
    );
  }
  async resolveWorkspaceFileShare(
    input: ResolveWorkspaceFileShareInput,
  ): Promise<ResolvedWorkspaceFileShare | null> {
    if (!(await this.ensureDatabase())) return null;
    const share = await this.database.transaction(
      async () =>
        await resolveWorkspaceFileShare(
          this.database.sql,
          requireWorkspaceFileShareSigningKey(this.env),
          this.ctx.id.toString(),
          input,
        ),
    );
    if (
      !share ||
      !this.ctx.id.equals(this.env.UserData.idFromName(share.ownerUserId))
    ) {
      return null;
    }
    return share;
  }
  async revokeWorkspaceFileShare(
    input: RevokeWorkspaceFileShareInput,
  ): Promise<boolean> {
    await this.requireDatabase(input.ownerUserId);
    return this.database.transaction(
      async () =>
        await revokeWorkspaceFileShare(
          this.database.sql,
          input.ownerUserId,
          input.id,
        ),
    );
  }
  async revokeWorkspaceFileShares(
    input: RevokeWorkspaceFileSharesInput,
  ): Promise<boolean> {
    await this.requireDatabase(input.ownerUserId);
    return this.database.transaction(
      async () =>
        await revokeWorkspaceFileShares(
          this.database.sql,
          input.ownerUserId,
          input.path,
        ),
    );
  }
  async revokeWorkspaceFileSharesById(
    input: RevokeWorkspaceFileSharesByIdInput,
  ): Promise<RevokeWorkspaceFileSharesByIdResult> {
    await this.requireDatabase(input.ownerUserId);
    return this.database.transaction(
      async () =>
        await revokeWorkspaceFileSharesById(
          this.database.sql,
          input.ownerUserId,
          input.ids,
        ),
    );
  }
  private async touchUserActivityThrottled(): Promise<void> {
    if (Date.now() - this.lastActivityTouchMs < ACTIVITY_TOUCH_THROTTLE_MS) {
      return;
    }
    await this.touchUserActivity(this.database.tenantKey!);
    this.lastActivityTouchMs = Date.now();
  }
  async entityBatch(
    operations: readonly EntitySqlOperation[],
    userId: string,
  ): Promise<{
    results: Array<{
      rows: unknown[][];
    }>;
  }> {
    await this.ensureSyncMetadataReady(userId);
    const execution = await executeEntitySqlBatch({
      storage: this.database,
      operations,
    });
    await this.afterEntityWrite(userId, execution);
    return { results: execution.results };
  }
  private async afterEntityWrite(
    userId: string,
    execution: {
      head: number;
      published: number;
      changed: SyncEntityRef[];
    },
  ): Promise<void> {
    if (execution.published > 0) {
      await this.fanoutSyncChanged(execution.head, execution.published);
    }
    await this.reconcileChangedTaskReminders(userId, execution.changed);
    const commentIds = [
      ...new Set(
        execution.changed
          .filter((ref) => ref.entity === "comments")
          .map((ref) => ref.key[0]),
      ),
    ];
    if (commentIds.length > 0) {
      this.ctx.waitUntil(
        this.dispatchMentionedAgents(userId, commentIds).catch((err) => {
          log.warn("user-data", "mention dispatch failed", {
            error: errorMessage(err),
          });
        }),
      );
    }
  }
  private async dispatchMentionedAgents(
    userId: string,
    commentIds: readonly string[],
  ): Promise<void> {
    const db = this.createInternalTenantDb(userId);
    let agents:
      | {
          id: string;
          name: string;
        }[]
      | null = null;
    for (const commentId of commentIds) {
      const comment = (await getComment(db, commentId)) as {
        id: string;
        taskId: string;
        userId: string;
        text: string;
      } | null;
      if (
        !comment ||
        (comment.userId !== userId &&
          comment.userId !== PENDING_COMMENT_AUTHOR_ID)
      ) {
        continue;
      }
      agents ??= (await listAgents(db)).map((agent) => ({
        id: agent.id,
        name: agent.name,
      }));
      const mentioned = findMentionedAgent(comment.text, agents);
      const liveRuns = await listActiveTasksForTask(db, comment.taskId);
      const liveRun = liveRuns.length === 1 ? liveRuns[0] : null;
      if (liveRun && (!mentioned || mentioned.id === liveRun.agentId)) {
        if (liveRun.triggerCommentId === comment.id) continue;
        const stub = await getAgentByName(
          this.env.LiaoranTaskAgent,
          liveRun.id,
        );
        await stub.steerUserComment({
          commentId: comment.id,
          text: comment.text,
        });
        continue;
      }
      if (!mentioned) continue;
      const markerKey = `${MENTION_DISPATCHED_PREFIX}${comment.id}`;
      if (await this.ctx.storage.get(markerKey)) continue;
      const existing = await executeTenantSql({
        storage: this.database,
        statement: "SELECT id FROM agent_tasks WHERE trigger_comment_id = $1",
        values: [comment.id],
      });
      if (existing.rows.length > 0) continue;
      const dispatch = await startAgentExecutionRun(this.env, db, {
        userId,
        agentId: mentioned.id,
        taskId: comment.taskId,
        triggerCommentId: comment.id,
        brief: commentTriggeredBrief({
          taskId: comment.taskId,
          trigger: "mention",
          text: comment.text,
        }),
      });
      if (dispatch.ok) {
        await this.ctx.storage.put(markerKey, true);
      } else {
        log.info("user-data", "mention dispatch declined", {
          taskId: comment.taskId,
          agentId: mentioned.id,
          reason: dispatch.reason,
        });
      }
    }
  }
  private createInternalTenantDb(userId: string): TenantDb {
    this.assertOwnerUserId(userId);
    return createTenantDb(this.database, (operations) =>
      this.entityBatch(operations, userId),
    );
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/debug/status") {
      return await this.handleDebugStatus();
    }
    const route = this.matchFetchRoute(request.method, url.pathname);
    if (!route) return new Response("not found", { status: 404 });
    if (route.devOnly && !this.isDev()) {
      return new Response("not found", { status: 404 });
    }
    try {
      return await route.handler(request, url);
    } catch (error) {
      if (error instanceof EntityMutationRejectedError) {
        return Response.json(
          { error: error.message, code: error.code },
          { status: error.status },
        );
      }
      throw error;
    }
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
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    await this.ensureSyncMetadataReady(userId);
    this.ctx.waitUntil(this.repairActiveUserReminders(userId));
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    server.send(
      JSON.stringify({
        type: "sync.changed",
        head: await getEntitySyncHead(this.database.sql),
        opCount: 0,
        generation: await readOrCreateSyncGeneration(this.database.sql),
      }),
    );
    return new Response(null, { status: 101, webSocket: client });
  }
  private sendToSockets(body: string): number {
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(body);
        sent++;
      } catch {}
    }
    return sent;
  }
  private async handleBroadcast(request: Request): Promise<Response> {
    const body = await request.text();
    const sockets = this.ctx.getWebSockets().length;
    const sent = this.sendToSockets(body);
    return Response.json({ ok: true, sockets, sent });
  }
  private async handleSyncMutate(request: Request): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    if (
      hasMismatchedSyncSchema(
        new URL(request.url).searchParams.get("schemaHash"),
      )
    ) {
      return syncUpgradeRequiredResponse();
    }
    await this.ensureSyncMetadataReady(userId);
    let body: ReturnType<typeof SyncMutationRequestSchema.parse>;
    try {
      body = SyncMutationRequestSchema.parse(
        await readJsonWithByteLimit(request, SYNC_MUTATION_BODY_BYTES),
      );
    } catch (err) {
      log.warn("sync-mutate", "request rejected", {
        userId,
        status: 400,
        phase: "parse",
        error: errorMessage(err),
      });
      return Response.json(
        { error: err instanceof Error ? err.message : "invalid sync mutation" },
        { status: 400 },
      );
    }
    const execution = await executeEntityMutation({
      storage: this.database,
      request: body,
    });
    await this.afterEntityWrite(userId, execution);
    await this.touchUserActivityThrottled();
    return Response.json(execution.result);
  }
  private async handleSyncDeltas(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    if (hasMismatchedSyncSchema(url.searchParams.get("schemaHash"))) {
      return syncUpgradeRequiredResponse();
    }
    await this.ensureSyncMetadataReady(userId);
    const sinceRaw = url.searchParams.get("after") ?? "0";
    const since = Number(sinceRaw);
    if (!/^\d+$/.test(sinceRaw) || !Number.isSafeInteger(since) || since < 0) {
      return Response.json({ error: "invalid since" }, { status: 400 });
    }
    const generation = SyncGenerationSchema.safeParse(
      url.searchParams.get("generation"),
    );
    if (!generation.success)
      return Response.json({ error: "invalid generation" }, { status: 400 });
    const response = await pullEntityChanges({
      storage: this.database,
      since,
      generation: generation.data,
    });
    this.ctx.waitUntil(this.repairActiveUserReminders(userId));
    return Response.json(response);
  }
  private async handleSyncBootstrap(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    if (hasMismatchedSyncSchema(url.searchParams.get("schemaHash"))) {
      return syncUpgradeRequiredResponse();
    }
    await this.ensureSyncMetadataReady(userId);
    const iterator = syncBootstrap(this.database);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await iterator.next();
          if (next.done) controller.close();
          else controller.enqueue(encoder.encode(next.value));
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel() {
        await iterator.return(undefined);
      },
    });
    this.ctx.waitUntil(this.repairActiveUserReminders(userId));
    return new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }
  private async handleReminderReconcileTask(
    request: Request,
  ): Promise<Response> {
    const body = (await request.json()) as ReconcileTaskBody;
    await this.ensureSyncMetadataReady(body.userId);
    await this.ctx.storage.put(REMINDER_USER_KEY, body.userId);
    await this.writeTaskReminderState(
      body.task.id,
      body.task,
      parseNow(body.now),
      this.createRunnableAgentResolver(
        this.createInternalTenantDb(body.userId),
      ),
    );
    const state = await this.rearmAlarm();
    return Response.json({ ok: true, ...state });
  }
  private createRunnableAgentResolver(db: TenantDb): ResolveRunnableAgent {
    const cache = new Map<string, Awaited<ReturnType<typeof getAgentUser>>>();
    return async (assigneeId) => {
      if (!cache.has(assigneeId)) {
        cache.set(assigneeId, await getAgentUser(db, assigneeId));
      }
      return cache.get(assigneeId) ?? null;
    };
  }
  private async writeTaskReminderState(
    taskId: string,
    task: ReminderTask | null,
    now: Date,
    resolveAgent: ResolveRunnableAgent,
  ): Promise<StoredReminder[]> {
    const isAutomation = Boolean(
      task?.assigneeId &&
      AUTOMATION_PAUSED_STATUSES.has(task.status) &&
      (await resolveAgent(task.assigneeId)),
    );
    const desired = new Map(
      (task
        ? buildTaskReminderRequests({
            task,
            now,
            sources: [...REMINDER_SOURCES],
            isAutomation,
          })
        : []
      ).map((reminder) => [reminder.source, reminder]),
    );
    const stored: StoredReminder[] = [];
    for (const source of REMINDER_SOURCES) {
      const key = reminderKey(source, taskId);
      const reminder = desired.get(source);
      if (reminder) {
        const triggerAt = reminder.triggerAt.toISOString();
        const fired = await this.ctx.storage.get<string>(
          reminderFiredKey(source, taskId),
        );
        if (fired === triggerAt) {
          await this.ctx.storage.delete(key);
          continue;
        }
        const entry = {
          taskId: reminder.taskId,
          title: reminder.title,
          source: reminder.source,
          triggerAt,
          ...(reminder.dispatchOnly ? { dispatchOnly: true } : {}),
        } satisfies StoredReminder;
        await this.ctx.storage.put(key, entry);
        stored.push(entry);
      } else {
        await this.ctx.storage.delete(key);
        await this.ctx.storage.delete(reminderFiredKey(source, taskId));
      }
    }
    return stored;
  }
  private async reconcileChangedTaskReminders(
    userId: string,
    changed: readonly SyncEntityRef[],
  ): Promise<void> {
    const taskIds = [
      ...new Set(
        changed
          .filter((ref) => ref.entity === "tasks")
          .map((ref) => ref.key[0]),
      ),
    ];
    if (taskIds.length === 0) return;
    try {
      await this.ctx.storage.put(REMINDER_USER_KEY, userId);
      const now = new Date();
      const tasksById = await this.readReminderTasks(taskIds);
      await this.reconcileReminderTaskSet(userId, taskIds, tasksById, now);
      await this.rearmAlarm();
    } catch (error) {
      await this.scheduleReminderIntegrityRepairRetry();
      throw error;
    }
  }
  private async reconcileReminderTaskSet(
    userId: string,
    taskIds: Iterable<string>,
    tasksById: Map<string, ReminderTask>,
    now: Date,
  ): Promise<StoredReminder[]> {
    const db = this.createInternalTenantDb(userId);
    const resolveAgent = this.createRunnableAgentResolver(db);
    const stored: StoredReminder[] = [];
    for (const taskId of taskIds) {
      const task = tasksById.get(taskId) ?? null;
      if (task) {
        await this.advanceStaleRecurringDue(db, resolveAgent, task, now);
      }
      stored.push(
        ...(await this.writeTaskReminderState(taskId, task, now, resolveAgent)),
      );
    }
    return stored;
  }
  private async advanceStaleRecurringDue(
    db: TenantDb,
    resolveAgent: ResolveRunnableAgent,
    task: ReminderTask,
    now: Date,
  ): Promise<void> {
    if (
      !task.assigneeId ||
      !task.dueDate ||
      typeof task.recurrence !== "string" ||
      task.recurrence.length === 0 ||
      PAUSED_TASK_STATUSES.has(task.status)
    ) {
      return;
    }
    const [currentRequest] = buildTaskReminderRequests({
      task,
      now,
      sources: ["dueDate"],
      futureOnly: false,
      isAutomation: true,
    });
    if (
      !currentRequest ||
      currentRequest.triggerAt.getTime() >=
        now.getTime() - REMINDER_DELIVERY_GRACE_MS
    ) {
      return;
    }
    let nextDue: Date | null = null;
    try {
      nextDue = nextStoredRecurrenceDue(task.recurrence, task.dueDate, now);
    } catch {
      return;
    }
    if (!nextDue) return;
    if (!(await resolveAgent(task.assigneeId))) return;
    await taskService.updateTask(db, task.id, { dueDate: nextDue });
    task.dueDate = nextDue;
  }
  private async readReminderTasks(
    taskIds: readonly string[],
  ): Promise<Map<string, ReminderTask>> {
    const tasks = new Map<string, ReminderTask>();
    const CHUNK = 50;
    for (let start = 0; start < taskIds.length; start += CHUNK) {
      const chunk = taskIds.slice(start, start + CHUNK);
      const result = await executeTenantSql({
        storage: this.database,
        statement: `SELECT ${REMINDER_TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND id IN (${chunk.map((_, index) => `$${index + 1}`).join(", ")})`,
        values: chunk,
      });
      for (const raw of result.rows) {
        const task = rowToReminderTask(raw);
        tasks.set(task.id, task);
      }
    }
    return tasks;
  }
  private async readAllReminderTasks(): Promise<Map<string, ReminderTask>> {
    const result = await executeTenantSql({
      storage: this.database,
      statement: `SELECT ${REMINDER_TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND archived_at IS NULL AND status <> 'archived' AND due_date IS NOT NULL`,
      values: [],
    });
    const tasks = new Map<string, ReminderTask>();
    for (const raw of result.rows) {
      const task = rowToReminderTask(raw);
      tasks.set(task.id, task);
    }
    return tasks;
  }
  private async reconcileReminderIntegrity(
    userId: string,
    now: Date,
  ): Promise<StoredReminder[]> {
    const [tasks, reminders] = await Promise.all([
      this.readAllReminderTasks(),
      this.listReminders(),
    ]);
    const taskIds = new Set<string>(tasks.keys());
    for (const reminder of reminders) taskIds.add(reminder.taskId);
    return this.reconcileReminderTaskSet(userId, taskIds, tasks, now);
  }
  private async activeReminderUserId(now: Date): Promise<string | null> {
    const userId = await this.ctx.storage.get<string>(REMINDER_USER_KEY);
    if (!userId) return null;
    return (await this.scheduledAutomationUserIsActive(userId, now))
      ? userId
      : null;
  }
  private async repairActiveUserReminders(
    userId: string | null,
  ): Promise<void> {
    if (userId && userId !== this.knownReminderUserId) {
      await this.ctx.storage.put(REMINDER_USER_KEY, userId);
      this.knownReminderUserId = userId;
    }
    await this.touchUserActivityThrottled().catch(() => undefined);
    await this.runReminderIntegrityRepairIfDue(new Date(), true);
  }
  private async getIntegrityRepairedAt(): Promise<number | null> {
    if (this.knownIntegrityRepairedAt === undefined) {
      this.knownIntegrityRepairedAt =
        (await this.ctx.storage.get<number>(
          REMINDER_INTEGRITY_REPAIR_AT_KEY,
        )) ?? null;
    }
    return this.knownIntegrityRepairedAt;
  }
  private async ensureReminderIntegrityAlarm(at: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm == null || alarm > at) {
      await this.rearmAlarmVerified(at);
    }
  }
  private async scheduleReminderIntegrityRepairRetry(): Promise<void> {
    this.knownIntegrityRepairedAt = null;
    await this.ctx.storage
      .delete(REMINDER_INTEGRITY_REPAIR_AT_KEY)
      .catch(() => undefined);
    const retryAt = Date.now() + ALARM_RETRY_FLOOR_MS;
    const alarm = await this.ctx.storage.getAlarm().catch(() => null);
    if (alarm == null || alarm > retryAt) {
      await this.ctx.storage.setAlarm(retryAt).catch(() => undefined);
    }
  }
  private async runReminderIntegrityRepairIfDue(
    now: Date,
    assumeActive = false,
  ): Promise<void> {
    if (this.reminderIntegrityRepairRunning) {
      return;
    }
    const requestedAt = Date.now();
    this.reminderIntegrityRepairRunning = true;
    try {
      const persistedAt = (await this.getIntegrityRepairedAt()) ?? 0;
      const persistedDueAt = persistedAt + REMINDER_INTEGRITY_THROTTLE_MS;
      if (persistedAt > 0 && requestedAt < persistedDueAt) {
        await this.ensureReminderIntegrityAlarm(persistedDueAt);
        return;
      }
      const userId = assumeActive
        ? ((await this.ctx.storage.get<string>(REMINDER_USER_KEY)) ?? null)
        : await this.activeReminderUserId(now);
      if (!userId) {
        this.knownIntegrityRepairedAt = null;
        await this.ctx.storage.delete(REMINDER_INTEGRITY_REPAIR_AT_KEY);
        await this.rearmAlarmVerified();
        return;
      }
      const repairedAt = Date.now();
      const expected = await this.reconcileReminderIntegrity(userId, now);
      const state = await this.rearmAlarmVerified(
        repairedAt + REMINDER_INTEGRITY_THROTTLE_MS,
      );
      const reminderIdentity = (reminder: {
        source: string;
        taskId: string;
        triggerAt: string;
      }): string =>
        `${reminder.source}:${reminder.taskId}:${reminder.triggerAt}`;
      const actual = new Set(state.reminders.map(reminderIdentity));
      if (
        expected.some((reminder) => !actual.has(reminderIdentity(reminder)))
      ) {
        throw new Error("task reminder was not present after reconciliation");
      }
      await this.ctx.storage.put(REMINDER_INTEGRITY_REPAIR_AT_KEY, repairedAt);
      this.knownIntegrityRepairedAt = repairedAt;
    } catch (error) {
      await this.scheduleReminderIntegrityRepairRetry();
      log.warn("user-data", "reminder integrity repair failed", {
        error: errorMessage(error),
      });
    } finally {
      this.reminderIntegrityRepairRunning = false;
    }
  }
  private async handleReminderTestList(): Promise<Response> {
    return Response.json(await this.getReminderState());
  }
  private async handleReminderTestFire(request: Request): Promise<Response> {
    const body = (await request.json()) as TestFireBody;
    const result = await this.fireDueReminders(parseNow(body.now));
    return Response.json({ ok: true, ...result });
  }
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + ALARM_WATCHDOG_MS);
    try {
      const now = new Date();
      await this.fireDueReminders(now);
      await this.runReminderIntegrityRepairIfDue(now);
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + 60000);
    }
  }
  webSocketMessage(_ws: WebSocket, _message: ArrayBuffer | string) {}
  webSocketClose(
    ws: WebSocket,
    code: number,
    _reason: string,
    _wasClean: boolean,
  ) {
    try {
      ws.close(code, "user-data close");
    } catch {}
  }
  private getSyncUserId(request: Request): string | null {
    const userId = request.headers.get(SYNC_USER_ID_HEADER);
    return userId && this.ctx.id.equals(this.env.UserData.idFromName(userId))
      ? userId
      : null;
  }
  private syncUnauthorized(): Response {
    return Response.json({ error: "auth required" }, { status: 401 });
  }
  private isDev(): boolean {
    return this.env.IS_DEV === "1";
  }
  private async ensureDatabase(userId?: string): Promise<boolean> {
    if (userId !== undefined) this.assertOwnerUserId(userId);
    if (this.databaseStore) return true;
    let owner =
      userId ??
      (await this.ctx.storage.get<string>(OWNER_USER_KEY)) ??
      (await this.ctx.storage.get<string>(REMINDER_USER_KEY));
    if (!owner) {
      // Reverse lookup is only for a cold, ID-routed DO (for example a public share).
      const [row] = await new PostgresStore(this.env.HYPERDRIVE).sql.exec<{
        id: string;
      }>('SELECT id FROM "user" WHERE do_id = $1', this.ctx.id.toString());
      owner = row?.id;
    }
    if (!owner) return false;
    this.assertOwnerUserId(owner);
    await this.ctx.storage.put(OWNER_USER_KEY, owner);
    // Interleaved initialization must reuse the same store/session identity.
    this.databaseStore ??= new PostgresStore(this.env.HYPERDRIVE, owner);
    return true;
  }
  private async requireDatabase(userId: string): Promise<void> {
    this.assertOwnerUserId(userId);
    if (!(await this.ensureDatabase(userId)))
      throw new Error("UserData owner is not initialized");
  }
  private async ensureSyncMetadataReady(userId: string): Promise<void> {
    await this.requireDatabase(userId);
    if (this.syncMetadataReady) return;
    await ensureSyncMetadata(this.database);
    this.syncMetadataReady = true;
  }
  private async handleDebugStatus(): Promise<Response> {
    const status: Record<string, unknown> = { ok: true };
    let reminderUserId: string | null = null;
    try {
      status.reminders = await this.listReminders();
      status.reminderAlarm = await this.getAlarmIso();
      status.pushReceipts = (await this.listPushReceipts()).map((receipt) => ({
        receiptId: receipt.receiptId,
        deviceId: receipt.deviceId,
        checkAfterAt: receipt.checkAfterAt,
      }));
      reminderUserId =
        (await this.ctx.storage.get<string>(REMINDER_USER_KEY)) ?? null;
      status.reminderUserId = reminderUserId;
    } catch (error) {
      status.reminderError = errorMessage(error);
    }
    try {
      if (!(await this.ensureDatabase()))
        throw new Error("UserData owner is not initialized");
      const active = [
        ...(await this.database.sql.exec<{
          id: string;
          kind: string;
          status: string;
        }>(
          "SELECT id, kind, status FROM agent_tasks WHERE status IN ('pending','running','discussion','awaiting_approval') ORDER BY created_at DESC LIMIT 3",
        )),
      ];
      status.agentAlarms = (
        await Promise.allSettled(
          active.map(async (row) => {
            const stub = await getAgentByName(
              this.env.LiaoranTaskAgent,
              row.id,
            );
            const state = await stub.debugAlarmState();
            return {
              agentTaskId: row.id,
              kind: row.kind,
              status: row.status,
              ...state,
            };
          }),
        )
      ).map((result, index) =>
        result.status === "fulfilled"
          ? result.value
          : {
              agentTaskId: active[index]!.id,
              kind: active[index]!.kind,
              status: active[index]!.status,
              error: errorMessage(result.reason),
            },
      );
    } catch (error) {
      status.agentAlarmsError = errorMessage(error);
    }
    try {
      if (reminderUserId !== null) {
        const tokens = await listActiveDevicePushTokens(
          this.env.HYPERDRIVE,
          reminderUserId,
        );
        status.pushTokens = tokens.map((row) => ({
          token: redactPushToken(row.token),
          platform: row.platform,
          deviceId: row.deviceId,
          lastSeenAt: row.lastSeenAt,
        }));
      } else {
        status.pushTokens = null;
      }
    } catch (error) {
      status.pushTokenError = errorMessage(error);
    }
    return Response.json(status);
  }
  private async listByPrefix<T>(
    prefix: string,
    sortKey: (entry: T) => string,
  ): Promise<T[]> {
    const entries = await this.ctx.storage.list<T>({ prefix });
    return [...entries.values()].sort((a, b) =>
      sortKey(a).localeCompare(sortKey(b)),
    );
  }
  private listReminders(): Promise<StoredReminder[]> {
    return this.listByPrefix<StoredReminder>(
      "reminder:",
      (entry) => entry.triggerAt,
    );
  }
  private listCappedDispatches(): Promise<StoredCappedDispatch[]> {
    return this.listByPrefix<StoredCappedDispatch>(
      CAPPED_DISPATCH_PREFIX,
      (entry) => entry.retryAt,
    );
  }
  private listPushReceipts(): Promise<StoredPushReceipt[]> {
    return this.listByPrefix<StoredPushReceipt>(
      PUSH_RECEIPT_PREFIX,
      (entry) => entry.checkAfterAt,
    );
  }
  private async getAlarmIso(): Promise<string | null> {
    const alarm = await this.ctx.storage.getAlarm();
    return alarm == null ? null : new Date(alarm).toISOString();
  }
  private async getReminderState(): Promise<ReminderState> {
    const [reminders, cappedDispatches, alarm] = await Promise.all([
      this.listReminders(),
      this.listCappedDispatches(),
      this.getAlarmIso(),
    ]);
    return { reminders, cappedDispatches, alarm };
  }
  private async rearmAlarm(
    options: {
      notBeforeMs?: number;
      integrityDueAt?: number;
    } = {},
  ): Promise<ReminderState> {
    const { notBeforeMs, integrityDueAt } = options;
    const [reminders, cappedDispatches, receipts, repairedAt] =
      await Promise.all([
        this.listReminders(),
        this.listCappedDispatches(),
        this.listPushReceipts(),
        integrityDueAt == null
          ? this.getIntegrityRepairedAt()
          : Promise.resolve(null),
      ]);
    const nextIntegrityAt =
      integrityDueAt ??
      (repairedAt == null
        ? undefined
        : repairedAt + REMINDER_INTEGRITY_THROTTLE_MS);
    const candidates = [
      reminders[0]?.triggerAt,
      cappedDispatches[0]?.retryAt,
      receipts[0]?.checkAfterAt,
      nextIntegrityAt == null
        ? undefined
        : new Date(nextIntegrityAt).toISOString(),
    ].filter((value): value is string => typeof value === "string");
    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return { reminders, cappedDispatches, alarm: null };
    }
    const nearest = candidates.sort()[0];
    const at = Math.max(new Date(nearest).getTime(), notBeforeMs ?? 0);
    await this.ctx.storage.setAlarm(at);
    return { reminders, cappedDispatches, alarm: new Date(at).toISOString() };
  }
  private async rearmAlarmVerified(
    integrityDueAt?: number,
  ): Promise<ReminderState> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const state = await this.rearmAlarm({ integrityDueAt });
      if ((await this.getAlarmIso()) === state.alarm) return state;
    }
    throw new Error("reminder alarm did not match the earliest queued event");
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
  private async takeDuePushReceipts(now: Date): Promise<StoredPushReceipt[]> {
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
    userId: string,
    receipts: StoredPushReceipt[],
  ): void {
    if (receipts.length === 0) return;
    this.ctx.waitUntil(
      checkTaskReminderPushReceipts(receipts, {
        postgres: this.env.HYPERDRIVE,
        userId,
      })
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
  private async fanoutSyncChanged(head: number, opCount: number) {
    this.sendToSockets(
      JSON.stringify({
        type: "sync.changed",
        head,
        opCount,
        generation: await readOrCreateSyncGeneration(this.database.sql),
      }),
    );
  }
  private fanoutNotificationChanged() {
    this.sendToSockets(JSON.stringify({ type: "notification.changed" }));
  }
  private async dispatchAutoAgentRun(
    db: TenantDb,
    userId: string,
    params: {
      taskId: string;
      agentId: string;
      brief: string;
      now: Date;
      quietScheduledAutomation?: boolean;
    },
  ): Promise<AutoDispatchResult> {
    try {
      const entitlement = await resolveUserEntitlement(
        this.env.HYPERDRIVE,
        userId,
        params.now,
      );
      const limit = resolvePlanQuota(this.env, entitlement).agentAutoRunsPerDay;
      const { countKey, resetAt } = autoRunCapWindow(params.now);
      const count = (await this.ctx.storage.get<number>(countKey)) ?? 0;
      if (limit !== null && count >= limit) {
        log.warn("user-data", "agent auto-run daily cap hit", {
          context: "scheduled",
          taskId: params.taskId,
          agentId: params.agentId,
          plan: entitlement.plan,
          limit,
          count,
        });
        return {
          ok: false,
          reason: "auto_run_cap",
          message: `Daily autonomous-run cap reached (${count}/${limit} on the ${entitlement.plan} plan).`,
          retryAt: resetAt,
        };
      }
      const result = await startAgentExecutionRun(this.env, db, {
        userId,
        agentId: params.agentId,
        taskId: params.taskId,
        triggerCommentId: null,
        brief: params.brief,
        scheduledAutomation: true,
        quietScheduledAutomation: params.quietScheduledAutomation,
      });
      if (!result.ok) {
        log.info("user-data", "auto agent dispatch declined", {
          context: "scheduled",
          taskId: params.taskId,
          agentId: params.agentId,
          reason: result.reason,
        });
        return { ok: false, reason: result.reason, message: result.message };
      }
      await this.ctx.storage.put(countKey, count + 1);
      if (count === 0) {
        await this.ctx.storage.delete(
          autoRunCapWindow(new Date(params.now.getTime() - 2 * DAY_MS))
            .countKey,
        );
      }
      return { ok: true };
    } catch (err) {
      log.warn("user-data", "auto agent dispatch failed", {
        context: "scheduled",
        taskId: params.taskId,
        agentId: params.agentId,
        error: errorMessage(err),
      });
      const billing = asBillingLimitError(err);
      return billing
        ? { ok: false, reason: billing.code, message: billing.message }
        : { ok: false, reason: "dispatch_error", message: errorMessage(err) };
    }
  }
  private async raceAutoDispatch(
    dispatchPromise: Promise<AutoDispatchResult>,
  ): Promise<AutoDispatchResult | "timeout"> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const raced = await Promise.race([
      dispatchPromise,
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), AUTO_DISPATCH_TIMEOUT_MS);
      }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
    if (raced === "timeout") {
      this.ctx.waitUntil(
        dispatchPromise.then(
          () => {},
          () => {},
        ),
      );
    }
    return raced;
  }
  private async dispatchScheduledRun(
    db: TenantDb,
    userId: string,
    params: {
      task: ReminderTask;
      agentId: string;
      triggerAt: string;
      now: Date;
    },
  ): Promise<AutoDispatchResult | "timeout"> {
    const { task } = params;
    const recurring = task.recurrence != null;
    const quietScheduledAutomation = await isQuietTaskAssistant(task);
    return this.raceAutoDispatch(
      this.dispatchAutoAgentRun(db, userId, {
        taskId: task.id,
        agentId: params.agentId,
        now: params.now,
        quietScheduledAutomation,
        brief: scheduledTriggeredBrief({
          taskId: task.id,
          triggerAt: params.triggerAt,
          now: params.now,
          recurring,
          quietScheduledAutomation,
        }),
      }),
    );
  }
  private async surfaceScheduledRunDecline(
    db: TenantDb,
    params: {
      taskId: string;
      agentId: string;
      triggerAt: string;
      reason: string;
      message: string;
      recurring: boolean;
    },
  ): Promise<void> {
    await this.surfaceAutoRunDecline(db, {
      taskId: params.taskId,
      agentId: params.agentId,
      triggerLabel: `Scheduled run at ${params.triggerAt}`,
      reason: params.reason,
      message: params.message,
      resolutionHint: params.recurring
        ? "unblock it to re-arm the schedule at the next occurrence"
        : "unblock it and re-set its due date",
    });
  }
  private async deferCappedDispatch(
    db: TenantDb,
    params: {
      taskId: string;
      agentId: string;
      triggerAt: string;
      retryAt: Date;
      message: string;
    },
  ): Promise<void> {
    const retryAt = params.retryAt.toISOString();
    await this.ctx.storage.put(cappedDispatchKey(params.taskId), {
      taskId: params.taskId,
      agentId: params.agentId,
      triggerAt: params.triggerAt,
      retryAt,
    } satisfies StoredCappedDispatch);
    await createComment(db, {
      taskId: params.taskId,
      userId: params.agentId,
      text: `⏳ Scheduled run at ${params.triggerAt} is waiting on the daily run cap (${params.message})\n\nI'll retry automatically once the cap resets (${retryAt}).`,
    });
  }
  private async fireDueCappedDispatches(
    db: TenantDb,
    userId: string,
    now: Date,
    getUserIsActive: () => Promise<boolean>,
  ): Promise<{
    fired: number;
    deferred: boolean;
    pushFanouts: ReminderPushFanout[];
  }> {
    const due = (await this.listCappedDispatches()).filter(
      (entry) => new Date(entry.retryAt).getTime() <= now.getTime(),
    );
    let fired = 0;
    let deferred = false;
    const pushFanouts: ReminderPushFanout[] = [];
    const startedAt = Date.now();
    for (const entry of due) {
      if (Date.now() - startedAt > ALARM_TIME_BUDGET_MS) {
        deferred = true;
        break;
      }
      const key = cappedDispatchKey(entry.taskId);
      const task = (await taskService.getTask(
        db,
        entry.taskId,
      )) as ReminderTask | null;
      if (
        !task ||
        task.assigneeId !== entry.agentId ||
        PAUSED_TASK_STATUSES.has(task.status)
      ) {
        await this.ctx.storage.delete(key);
        continue;
      }
      const [currentRequest] = buildTaskReminderRequests({
        task,
        now,
        futureOnly: false,
        isAutomation: true,
      });
      if (
        !currentRequest ||
        currentRequest.triggerAt.toISOString() !== entry.triggerAt
      ) {
        await this.ctx.storage.delete(key);
        continue;
      }
      if (!(await getUserIsActive())) {
        if (task.recurrence != null) {
          if (await this.advanceInactiveRecurringTask(db, task, now)) {
            await this.ctx.storage.delete(key);
          } else {
            deferred = true;
          }
          continue;
        }
        if (!currentRequest.dispatchOnly) {
          const notification = await createTaskReminderNotification(db, {
            taskId: currentRequest.taskId,
            title: currentRequest.title,
            source: currentRequest.source,
            triggerAt: entry.triggerAt,
          });
          pushFanouts.push({
            notification,
            taskId: currentRequest.taskId,
            source: currentRequest.source,
          });
          fired++;
        }
        await this.ctx.storage.delete(key);
        continue;
      }
      const raced = await this.dispatchScheduledRun(db, userId, {
        task,
        agentId: entry.agentId,
        triggerAt: entry.triggerAt,
        now,
      });
      if (raced === "timeout") {
        log.warn("user-data", "capped dispatch retry timed out", {
          taskId: entry.taskId,
          agentId: entry.agentId,
          triggerAt: entry.triggerAt,
        });
        deferred = true;
        continue;
      }
      if (raced.ok) {
        await this.ctx.storage.delete(key);
        fired++;
        continue;
      }
      if (raced.retryAt) {
        await this.ctx.storage.put(key, {
          ...entry,
          retryAt: raced.retryAt.toISOString(),
        } satisfies StoredCappedDispatch);
        continue;
      }
      await this.ctx.storage.delete(key);
      if (NON_STALL_DECLINE_REASONS.has(raced.reason)) continue;
      await this.surfaceScheduledRunDecline(db, {
        taskId: entry.taskId,
        agentId: entry.agentId,
        triggerAt: entry.triggerAt,
        reason: raced.reason,
        message: raced.message,
        recurring: task.recurrence != null,
      });
    }
    return { fired, deferred, pushFanouts };
  }
  private async surfaceAutoRunDecline(
    db: TenantDb,
    params: {
      taskId: string;
      agentId: string;
      triggerLabel: string;
      reason: string;
      message: string;
      resolutionHint: string;
    },
  ): Promise<void> {
    const detail = `${params.triggerLabel} could not start (${params.reason}): ${params.message}`;
    await taskService.updateTask(db, params.taskId, {
      status: "blocked",
      blockerReason: detail,
    });
    await createComment(db, {
      taskId: params.taskId,
      userId: params.agentId,
      text: `⚠️ ${detail}\n\nI marked this task blocked — once the cause is resolved, ${params.resolutionHint}.`,
    });
  }
  private async consumeReminder(reminder: StoredReminder): Promise<void> {
    await this.ctx.storage.put(
      reminderFiredKey(reminder.source, reminder.taskId),
      reminder.triggerAt,
    );
    const key = reminderKey(reminder.source, reminder.taskId);
    const current = await this.ctx.storage.get<StoredReminder>(key);
    if (current?.triggerAt === reminder.triggerAt) {
      await this.ctx.storage.delete(
        reminderKey(reminder.source, reminder.taskId),
      );
    }
  }
  private async scheduledAutomationUserIsActive(
    userId: string,
    now: Date,
  ): Promise<boolean> {
    try {
      const result = await executeTenantSql({
        storage: this.database,
        statement: "SELECT value FROM user_preferences WHERE key = $1 LIMIT 1",
        values: [USER_ACTIVITY_PREFERENCE_KEY],
      });
      return isUserActivityRecent(result.rows[0]?.[0], now);
    } catch (err) {
      log.warn("user-data", "scheduled automation activity check failed", {
        userId,
        error: errorMessage(err),
      });
      return true;
    }
  }
  private async advanceInactiveRecurringTask(
    db: TenantDb,
    task: ReminderTask,
    now: Date,
  ): Promise<boolean> {
    if (task.recurrence == null || task.dueDate == null) return false;
    try {
      const nextDue = nextStoredRecurrenceDue(
        task.recurrence,
        new Date(task.dueDate),
        now,
      );
      if (nextDue) {
        await taskService.updateTask(db, task.id, { dueDate: nextDue });
      } else {
        await taskService.updateTask(db, task.id, {
          status: "done",
          recurrence: null,
        });
      }
      return true;
    } catch (err) {
      log.warn("user-data", "inactive recurring schedule could not advance", {
        taskId: task.id,
        error: errorMessage(err),
      });
      return false;
    }
  }
  private async fireDueReminders(now: Date): Promise<FireResult> {
    const userId = await this.ctx.storage.get<string>(REMINDER_USER_KEY);
    if (!userId) {
      await this.ctx.storage.deleteAlarm();
      return { fired: 0, skipped: 0, alarm: null };
    }
    await this.ensureSyncMetadataReady(userId);
    const runStartedAt = Date.now();
    const reminders = await this.listReminders();
    const listMs = Date.now() - runStartedAt;
    const due = reminders.filter(
      (reminder) => new Date(reminder.triggerAt).getTime() <= now.getTime(),
    );
    let fired = 0;
    let skipped = 0;
    const db = this.createInternalTenantDb(userId);
    const resolveAgent = this.createRunnableAgentResolver(db);
    let userActivityPromise: Promise<boolean> | undefined;
    const getUserIsActive = () =>
      (userActivityPromise ??= this.scheduledAutomationUserIsActive(
        userId,
        now,
      ));
    if (due.length === 0 && listMs > SLOW_LIST_WARN_MS) {
      log.warn("user-data", "slow reminder list", {
        listMs,
        reminderCount: reminders.length,
      });
    }
    const pushFanouts: ReminderPushFanout[] = [];
    const startedAt = Date.now();
    let deferred = false;
    let getTaskMs = 0;
    let dispatchTotalMs = 0;
    let notifyMs = 0;
    let slowestTaskId: string | null = null;
    let slowestReminderMs = 0;
    for (const reminder of due) {
      if (Date.now() - startedAt > ALARM_TIME_BUDGET_MS) {
        deferred = true;
        break;
      }
      const reminderStartedAt = Date.now();
      const getTaskStartedAt = Date.now();
      const task = (await taskService.getTask(
        db,
        reminder.taskId,
      )) as ReminderTask | null;
      getTaskMs += Date.now() - getTaskStartedAt;
      if (!task) {
        await this.ctx.storage.delete(
          reminderKey(reminder.source, reminder.taskId),
        );
        skipped++;
        continue;
      }
      const automationAssignee = task.assigneeId
        ? await resolveAgent(task.assigneeId)
        : null;
      const [request] = buildTaskReminderRequests({
        task,
        now,
        sources: [reminder.source],
        futureOnly: false,
        isAutomation: automationAssignee != null,
      });
      if (request?.triggerAt.toISOString() !== reminder.triggerAt) {
        await this.ctx.storage.delete(
          reminderKey(reminder.source, reminder.taskId),
        );
        skipped++;
        continue;
      }
      if (
        now.getTime() - new Date(reminder.triggerAt).getTime() >
        REMINDER_DELIVERY_GRACE_MS
      ) {
        await this.consumeReminder(reminder);
        skipped++;
        continue;
      }
      if (task.assigneeId && automationAssignee) {
        const userIsActive = await getUserIsActive();
        if (
          task.recurrence != null &&
          !userIsActive &&
          (await this.advanceInactiveRecurringTask(db, task, now))
        ) {
          await this.consumeReminder(reminder);
          skipped++;
          continue;
        }
        if (userIsActive) {
          const dispatchStartedAt = Date.now();
          const raced = await this.dispatchScheduledRun(db, userId, {
            task,
            agentId: task.assigneeId,
            triggerAt: reminder.triggerAt,
            now,
          });
          dispatchTotalMs += Date.now() - dispatchStartedAt;
          {
            const reminderMs = Date.now() - reminderStartedAt;
            if (reminderMs > slowestReminderMs) {
              slowestReminderMs = reminderMs;
              slowestTaskId = reminder.taskId;
            }
          }
          if (raced === "timeout") {
            log.warn("user-data", "auto agent dispatch timed out", {
              taskId: reminder.taskId,
              agentId: task.assigneeId,
              triggerAt: reminder.triggerAt,
            });
            deferred = true;
            continue;
          }
          const dispatch = raced;
          if (dispatch.ok) {
            await this.consumeReminder(reminder);
            fired++;
            continue;
          }
          if (dispatch.retryAt) {
            await this.deferCappedDispatch(db, {
              taskId: reminder.taskId,
              agentId: task.assigneeId,
              triggerAt: reminder.triggerAt,
              retryAt: dispatch.retryAt,
              message: dispatch.message,
            });
            await this.consumeReminder(reminder);
            skipped++;
            continue;
          }
          const permanentlySilent =
            task.recurrence != null || reminder.dispatchOnly === true;
          if (
            permanentlySilent &&
            !NON_STALL_DECLINE_REASONS.has(dispatch.reason)
          ) {
            const assigneeId = task.assigneeId;
            this.ctx.waitUntil(
              this.surfaceScheduledRunDecline(db, {
                taskId: reminder.taskId,
                agentId: assigneeId,
                triggerAt: reminder.triggerAt,
                reason: dispatch.reason,
                message: dispatch.message,
                recurring: task.recurrence != null,
              }).catch((err) => {
                log.warn("user-data", "auto-run decline surfacing failed", {
                  taskId: reminder.taskId,
                  error: errorMessage(err),
                });
              }),
            );
          }
        }
      }
      if (reminder.dispatchOnly) {
        await this.consumeReminder(reminder);
        skipped++;
        continue;
      }
      const notifyStartedAt = Date.now();
      const notification = await createTaskReminderNotification(db, {
        taskId: request.taskId,
        title: request.title,
        source: request.source,
        triggerAt: reminder.triggerAt,
      });
      notifyMs += Date.now() - notifyStartedAt;
      await this.consumeReminder(reminder);
      fired++;
      {
        const reminderMs = Date.now() - reminderStartedAt;
        if (reminderMs > slowestReminderMs) {
          slowestReminderMs = reminderMs;
          slowestTaskId = reminder.taskId;
        }
      }
      pushFanouts.push({
        notification,
        taskId: reminder.taskId,
        source: reminder.source,
      });
    }
    const loopMs = Date.now() - startedAt;
    if (deferred || listMs + loopMs > SLOW_ALARM_WARN_MS) {
      log.warn("user-data", "slow reminder alarm run", {
        listMs,
        loopMs,
        reminderCount: reminders.length,
        dueCount: due.length,
        fired,
        skipped,
        deferred,
        getTaskMs,
        dispatchTotalMs,
        notifyMs,
        slowestTaskId,
        slowestReminderMs,
      });
    }
    const capped = await this.fireDueCappedDispatches(
      db,
      userId,
      now,
      getUserIsActive,
    );
    fired += capped.fired;
    pushFanouts.push(...capped.pushFanouts);
    const receipts = await this.takeDuePushReceipts(now);
    const state = await this.rearmAlarm(
      deferred || capped.deferred
        ? { notBeforeMs: Date.now() + ALARM_RETRY_FLOOR_MS }
        : {},
    );
    this.schedulePushReceiptProcessing(userId, receipts);
    if (pushFanouts.length > 0) {
      this.fanoutNotificationChanged();
      this.ctx.waitUntil(
        Promise.all(
          pushFanouts.map(({ notification, taskId, source }) =>
            sendTaskReminderPushNotifications(db, notification, {
              postgres: this.env.HYPERDRIVE,
              userId,
            })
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
