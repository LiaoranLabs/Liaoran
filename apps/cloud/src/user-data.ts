import {
  SYNC_PROTOCOL_VERSION,
  PENDING_COMMENT_AUTHOR_ID,
  SYNC_UPGRADE_REQUIRED_STATUS,
  SyncGenerationSchema,
  type SchedulerState,
  type SyncEntityRef,
} from "@liaoran/shared";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import { getAgentByName } from "agents";
import { DurableObject } from "cloudflare:workers";
import { createTenantDb, type TenantDb } from "./db";
import { PostgresStore } from "./db/postgres";
import { errorMessage, log } from "./lib/log";
import { USER_ACTIVITY_PREFERENCE_KEY } from "./lib/user-activity";
import { listAgents } from "./services/agent";
import {
  commentTriggeredBrief,
  startAgentExecutionRun,
} from "./services/agent-dispatch";
import { getComment } from "./services/comment";
import { listActiveTasksForTask } from "./services/task-workflow";
import { UserScheduler, type ReminderTask } from "./scheduling/user-scheduler";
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
const MENTION_DISPATCHED_PREFIX = "mentionDispatched:";
const ACTIVITY_TOUCH_THROTTLE_MS = 5 * 60 * 1000;
const SYNC_MUTATION_BODY_BYTES = 1000000;
interface ReconcileTaskBody {
  userId: string;
  task: ReminderTask;
  now?: string;
}
interface TestFireBody {
  now?: string;
}
type UserDataRouteMethod = "GET" | "POST" | "*";
interface UserDataFetchRoute {
  method: UserDataRouteMethod;
  pathname: string;
  devOnly?: boolean;
  handler: (request: Request, url: URL) => Promise<Response>;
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
  private readonly scheduler: UserScheduler;
  private syncMetadataReady = false;
  private databaseStore: PostgresStore | null = null;
  private get database(): PostgresStore {
    if (!this.databaseStore)
      throw new Error("UserData owner is not initialized");
    return this.databaseStore;
  }
  private lastActivityTouchMs = 0;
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
    this.scheduler = new UserScheduler(ctx, env, {
      database: () => this.database,
      prepare: (userId) => this.ensureSyncMetadataReady(userId),
      tenantDb: (userId) => this.createInternalTenantDb(userId),
      touchUserActivity: () => this.touchUserActivityThrottled(),
      notify: () =>
        this.sendToSockets(JSON.stringify({ type: "notification.changed" })),
    });
    ctx.blockConcurrencyWhile(() => this.scheduler.restoreAlarm());
  }
  async getSchedulerState(userId: string): Promise<SchedulerState> {
    this.assertOwnerUserId(userId);
    return this.scheduler.getState();
  }
  async requestScheduleAction(
    userId: string,
    action: "wake" | "reconcile",
  ): Promise<{ accepted: true }> {
    this.assertOwnerUserId(userId);
    return this.scheduler.requestScheduleAction(userId, action);
  }
  async alarm(): Promise<void> {
    await this.scheduler.alarm();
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
    await this.scheduler.reconcileChangedTasks(userId, execution.changed);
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
    this.ctx.waitUntil(this.scheduler.repairActiveUserReminders(userId));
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
    this.ctx.waitUntil(this.scheduler.repairActiveUserReminders(userId));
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
    this.ctx.waitUntil(this.scheduler.repairActiveUserReminders(userId));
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
    const state = await this.scheduler.reconcileTask(
      body.userId,
      body.task,
      parseNow(body.now),
    );
    return Response.json({ ok: true, ...state });
  }
  private async handleReminderTestList(): Promise<Response> {
    return Response.json(await this.scheduler.getReminderState());
  }
  private async handleReminderTestFire(request: Request): Promise<Response> {
    const body = (await request.json()) as TestFireBody;
    const result = await this.scheduler.runDue(parseNow(body.now));
    return Response.json({ ok: true, ...result });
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
      (await this.scheduler.getUserId());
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
}
