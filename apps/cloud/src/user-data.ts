import {
  PENDING_COMMENT_AUTHOR_ID,
  type SchedulerState,
} from "@liaoran/shared";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import { getAgentByName } from "agents";
import { DurableObject } from "cloudflare:workers";
import { createTenantDb, type EntityWriteEffects, type TenantDb } from "./db";
import { PostgresStore } from "./db/postgres";
import { errorMessage, log } from "./lib/log";
import { isTenantAvailable } from "./lib/account-state";
import { ACTOR_USER_ID_HEADER, assertTenantWritable, getTenantContextById, TenantAccessError } from "./lib/tenant-context";
import { USER_ACTIVITY_PREFERENCE_KEY } from "./lib/user-activity";
import { listAgents } from "./services/agent";
import {
  commentTriggeredBrief,
  startAgentExecutionRun,
} from "./services/agent-dispatch";
import { getComment } from "./services/comment";
import { removeAttachmentsForWorkspacePath } from "./services/task";
import { listActiveTasksForTask } from "./services/task-workflow";
import {
  drainTaskOwnerCancellations,
  TASK_OWNER_CANCELLATION_PENDING,
  TASK_OWNER_CANCELLATION_RETRY_AT_KEY,
} from "./services/task-owner-handoff";
import { UserScheduler } from "./scheduling/user-scheduler";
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
  getEntitySyncHead,
  readOrCreateSyncGeneration,
} from "./sync/user-data";
export const SYNC_USER_ID_HEADER = "x-liaoran-user-id";
const OWNER_USER_KEY = "identity:userId";
const ACCOUNT_DELETING_KEY = "account:deleting";
const MENTION_DISPATCHED_PREFIX = "mentionDispatched:";
const ACTIVITY_TOUCH_THROTTLE_MS = 5 * 60 * 1000;
const AGENT_CONNECTION_PREFIX = "agentConnection:";
type CommentDelivery =
  true | { agentTaskId: string } | { handledTextHash: string };

async function commentTextHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export class UserData extends DurableObject<Env> {
  protected readonly scheduler: UserScheduler;
  private syncMetadataReady = false;
  private databaseStore: PostgresStore | null = null;
  private get database(): PostgresStore {
    if (!this.databaseStore)
      throw new Error("UserData owner is not initialized");
    return this.databaseStore;
  }
  private lastActivityTouchMs = 0;
  private taskOwnerCancellation: Promise<void> | null = null;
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
    if (await this.ctx.storage.get(ACCOUNT_DELETING_KEY)) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.scheduler.alarm();
    const userId = await this.ctx.storage.get<string>(OWNER_USER_KEY);
    if (userId) {
      await this.requireDatabase(userId);
      await this.cancelHandedOffTaskRuns(userId);
    }
  }
  async pauseForAccountDeletion(userId: string): Promise<void> {
    this.assertOwnerUserId(userId);
    await this.ctx.storage.put(ACCOUNT_DELETING_KEY, true);
    await this.ctx.storage.deleteAlarm();
    for (const socket of this.ctx.getWebSockets())
      socket.close(1000, "Account deleted");
  }
  async finishAccountDeletion(userId: string): Promise<void> {
    this.assertOwnerUserId(userId);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put(ACCOUNT_DELETING_KEY, true);
    this.databaseStore = null;
    this.syncMetadataReady = false;
  }
  async repairActiveUserReminders(userId: string): Promise<void> {
    await this.ensureSyncMetadataReady(userId);
    await this.scheduler.repairActiveUserReminders(userId);
  }
  async touchUserActivity(userId: string, at?: string): Promise<void> {
    await this.ensureSyncMetadataReady(userId);
    const activityAt = at == null ? new Date() : new Date(at);
    if (!Number.isFinite(activityAt.getTime())) {
      throw new Error("invalid user activity timestamp");
    }
    const iso = activityAt.toISOString();
    await this.database.sql.exec(
      `INSERT INTO user_preferences (key, value, updated_at)
        VALUES ($1, $2, $3)
        ON CONFLICT(tenant_key, key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
        WHERE user_preferences.value IS NULL
          OR user_preferences.value < excluded.value`,
      USER_ACTIVITY_PREFERENCE_KEY,
      iso,
      iso,
    );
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
      !this.ctx.id.equals(this.env.UserData.idFromName(share.ownerUserId)) ||
      !(await isTenantAvailable(this.env.HYPERDRIVE, share.ownerUserId))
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
  async removeAttachmentsForWorkspacePath(
    userId: string,
    path: string,
    recursive: boolean,
  ): Promise<void> {
    await this.requireDatabase(userId);
    await removeAttachmentsForWorkspacePath(
      this.createInternalTenantDb(userId),
      path,
      recursive,
    );
  }
  private async touchUserActivityThrottled(): Promise<void> {
    if (Date.now() - this.lastActivityTouchMs < ACTIVITY_TOUCH_THROTTLE_MS) {
      return;
    }
    await this.touchUserActivity(this.database.tenantKey!);
    this.lastActivityTouchMs = Date.now();
  }
  async afterEntityWrite(
    userId: string,
    execution: EntityWriteEffects,
    userActivity = false,
  ): Promise<void> {
    await this.ensureSyncMetadataReady(userId);
    if (
      execution.changed.some((ref) => ref.entity === "tasks") &&
      await this.armTaskOwnerCancellationRetry()
    ) {
      this.ctx.waitUntil(this.cancelHandedOffTaskRuns(userId));
    }
    if (userActivity) await this.touchUserActivityThrottled();
    if (execution.published > 0) {
      await this.fanoutSyncChanged(execution.head, execution.published);
    }
    await this.scheduler.recordTaskEvents(userId, execution);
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
  private async armTaskOwnerCancellationRetry(): Promise<boolean> {
    const [pending] = await this.database.sql.exec(
      `SELECT id FROM agent_tasks WHERE status = 'stopped' AND error = $1 LIMIT 1`,
      TASK_OWNER_CANCELLATION_PENDING,
    );
    if (!pending) {
      await this.ctx.storage.delete(TASK_OWNER_CANCELLATION_RETRY_AT_KEY);
      return false;
    }
    const at = Date.now() + 60_000;
    await this.ctx.storage.put(TASK_OWNER_CANCELLATION_RETRY_AT_KEY, at);
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm == null || alarm > at) await this.ctx.storage.setAlarm(at);
    return true;
  }
  private cancelHandedOffTaskRuns(userId: string): Promise<void> {
    this.taskOwnerCancellation ??= (async () => {
      try {
        const result = await drainTaskOwnerCancellations(
          this.createInternalTenantDb(userId),
          async (agentTaskId) => {
            const agent = await getAgentByName(this.env.LiaoranTaskAgent, agentTaskId);
            await agent.abort({ retryCleanup: true });
          },
        );
        for (const error of result.failures)
          log.warn("user-data", "task owner cancellation failed", {
            userId,
            error: errorMessage(error),
          });
      } catch (error) {
        log.warn("user-data", "task owner cancellation failed", {
          userId,
          error: errorMessage(error),
        });
      } finally {
        await this.armTaskOwnerCancellationRetry();
      }
    })().finally(() => {
      this.taskOwnerCancellation = null;
    });
    return this.taskOwnerCancellation;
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
    const writableAuthors = new Map<string, boolean>();
    for (const commentId of commentIds) {
      const comment = (await getComment(db, commentId)) as {
        id: string;
        taskId: string;
        userId: string;
        text: string;
      } | null;
      if (!comment) continue;
      const initiatedByUserId = comment.userId === PENDING_COMMENT_AUTHOR_ID ? userId : comment.userId;
      if (!writableAuthors.has(initiatedByUserId)) {
        try {
          assertTenantWritable(await getTenantContextById(this.env.HYPERDRIVE, initiatedByUserId, userId));
          writableAuthors.set(initiatedByUserId, true);
        } catch (error) {
          if (!(error instanceof TenantAccessError)) throw error;
          writableAuthors.set(initiatedByUserId, false);
        }
      }
      if (!writableAuthors.get(initiatedByUserId)) continue;
      const markerKey = `${MENTION_DISPATCHED_PREFIX}${comment.id}`;
      const delivery = await this.ctx.storage.get<CommentDelivery>(markerKey);
      if (delivery === true) continue;
      if (delivery && "agentTaskId" in delivery) {
        await this.steerCommentToRun(comment, delivery.agentTaskId, initiatedByUserId);
        continue;
      }
      if (
        delivery &&
        delivery.handledTextHash === (await commentTextHash(comment.text))
      )
        continue;
      // Retain delivery deduplication even when its historical run is soft-deleted.
      const existing = await this.database.sql.exec(
        "SELECT id FROM agent_tasks WHERE trigger_comment_id = $1",
        comment.id,
      );
      if (existing.length > 0) {
        await this.ctx.storage.put(markerKey, true);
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
        await this.steerCommentToRun(comment, liveRun.id, initiatedByUserId);
        continue;
      }
      if (!mentioned) {
        const handledTextHash = await commentTextHash(comment.text);
        await this.ctx.storage.transaction(async (storage) => {
          const current = await storage.get<CommentDelivery>(markerKey);
          if (current === true || (current && "agentTaskId" in current)) return;
          if (current && current.handledTextHash !== delivery?.handledTextHash)
            return;
          await storage.put(markerKey, { handledTextHash });
        });
        continue;
      }
      const dispatch = await startAgentExecutionRun(this.env, db, {
        userId,
        initiatedByUserId,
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
  private async steerCommentToRun(
    comment: { id: string; text: string },
    agentTaskId: string,
    actorUserId: string,
  ): Promise<void> {
    const markerKey = `${MENTION_DISPATCHED_PREFIX}${comment.id}`;
    const target = await this.ctx.storage.transaction(async (storage) => {
      const current = await storage.get<CommentDelivery>(markerKey);
      if (current === true) return null;
      if (current && "agentTaskId" in current) return current.agentTaskId;
      // A lost RPC response must retry the same run, never a later active run.
      await storage.put(markerKey, { agentTaskId });
      return agentTaskId;
    });
    if (!target) return;
    const stub = await getAgentByName(this.env.LiaoranTaskAgent, target);
    const result = await stub.steerUserComment({
      commentId: comment.id,
      text: comment.text,
      actorUserId,
    });
    if (result.accepted) {
      await this.ctx.storage.put(markerKey, {
        handledTextHash: await commentTextHash(comment.text),
      });
    }
  }
  private createInternalTenantDb(userId: string): TenantDb {
    this.assertOwnerUserId(userId);
    return createTenantDb(this.database, (execution) =>
      this.afterEntityWrite(userId, execution),
    );
  }
  async fetch(request: Request): Promise<Response> {
    if (
      request.method !== "GET" ||
      new URL(request.url).pathname !== "/connect"
    ) {
      return new Response("not found", { status: 404 });
    }
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    const actorUserId = request.headers.get(ACTOR_USER_ID_HEADER) || userId;
    try {
      await getTenantContextById(this.env.HYPERDRIVE, actorUserId, userId);
    } catch (error) {
      if (error instanceof TenantAccessError) return error.getResponse();
      throw error;
    }
    await this.ensureSyncMetadataReady(userId);
    this.ctx.waitUntil(this.scheduler.repairActiveUserReminders(userId));
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, [actorUserId]);
    server.serializeAttachment({ actorUserId, tenantId: userId });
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
  private sendToSockets(body: string): void {
    this.ctx.waitUntil(this.sendAuthorized(body));
  }
  private async sendAuthorized(body: string): Promise<void> {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length || !(await this.ensureDatabase())) return;
    const tenantId = this.database.tenantKey!;
    const identities = sockets.map((socket) => {
      const attachment = socket.deserializeAttachment() as { actorUserId?: string } | null;
      return { socket, actorUserId: attachment?.actorUserId || tenantId };
    });
    const allowed = await new PostgresStore(this.env.HYPERDRIVE).sql.exec<{ id: string }>(
      `SELECT u.id FROM "user" u WHERE u.id = ANY($1::text[]) AND u.kind = 'person'
       AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
       AND (u.id = $2 OR EXISTS (
         SELECT 1 FROM organization_members m JOIN "user" o ON o.id = m.organization_id
         WHERE m.user_id = u.id AND m.organization_id = $2 AND o.kind = 'organization'
           AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL
       ))`,
      [...new Set(identities.map(({ actorUserId }) => actorUserId))],
      tenantId,
    );
    const authorized = new Set(allowed.map(({ id }) => id));
    for (const { socket: ws, actorUserId } of identities) {
      if (!authorized.has(actorUserId)) {
        ws.close(1008, "Space access changed");
        continue;
      }
      try {
        ws.send(body);
      } catch {}
    }
  }
  async disconnectMember(actorUserId?: string): Promise<void> {
    for (const socket of actorUserId ? this.ctx.getWebSockets(actorUserId) : this.ctx.getWebSockets())
      socket.close(1008, "Space access changed");
    const connections = await this.ctx.storage.list<string>({
      prefix: actorUserId ? `${AGENT_CONNECTION_PREFIX}${encodeURIComponent(actorUserId)}:` : AGENT_CONNECTION_PREFIX,
    });
    await Promise.all([...new Set(connections.values())].map(async (agentTaskId) => {
      const agent = await getAgentByName(this.env.LiaoranTaskAgent, agentTaskId);
      await agent.disconnectMember(actorUserId);
    }));
    if (connections.size) await this.ctx.storage.delete([...connections.keys()]);
  }
  async registerAgentConnection(tenantId: string, agentTaskId: string, actorUserId: string): Promise<void> {
    this.assertOwnerUserId(tenantId);
    await getTenantContextById(this.env.HYPERDRIVE, actorUserId, tenantId);
    await this.requireDatabase(tenantId);
    await this.ctx.storage.put(`${AGENT_CONNECTION_PREFIX}${encodeURIComponent(actorUserId)}:${agentTaskId}`, agentTaskId);
  }
  async unregisterAgentConnection(tenantId: string, agentTaskId: string, actorUserId: string): Promise<void> {
    this.assertOwnerUserId(tenantId);
    await this.ctx.storage.delete(`${AGENT_CONNECTION_PREFIX}${encodeURIComponent(actorUserId)}:${agentTaskId}`);
  }
  async broadcast(event: Record<string, unknown>): Promise<void> {
    this.sendToSockets(JSON.stringify(event));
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
  private async ensureDatabase(userId?: string): Promise<boolean> {
    if (await this.ctx.storage.get(ACCOUNT_DELETING_KEY)) return false;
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
      }>(`SELECT id FROM "user" WHERE do_id = $1 LIMIT 1`, this.ctx.id.toString());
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
