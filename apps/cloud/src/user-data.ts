import { DurableObject } from "cloudflare:workers";
import { getAgentByName } from "agents";
import {
  buildTaskReminderRequests,
  DAY_MS,
  nextRecurrenceOccurrenceAfter,
  TaskRecurrenceSchema,
  EntityPushRequestSchema,
  REMINDER_DELIVERY_GRACE_MS,
  LOCAL_DB_SCHEMA_VERSION,
  SYNC_UPGRADE_REQUIRED_STATUS,
  matchesTriggerCondition,
  taskCanTriggerAutomations,
  type SyncEntityRef,
  type TriggerCandidate,
  type Task,
  type TaskReminderSource,
} from "@liaoran/shared";
import { errorMessage, log } from "./lib/log";
import {
  applyAgentSyncCursorOp,
  type AgentSyncCursorOp,
  type AgentSyncCursorOpResult,
} from "./sync/agent-cursor";
import { createUserDbProxy, type UserDb } from "./lib/user-db";
import { ensureUserSqlInitialized } from "./lib/user-init";
import {
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
  type PendingTaskReminderPushReceipt,
} from "./services/mobile-push";
import { findMentionedAgent } from "@liaoran/shared/util/agent-mentions";
import {
  automationTriggeredBrief,
  commentTriggeredBrief,
  scheduledTriggeredBrief,
  startAgentExecutionRun,
} from "./services/agent-dispatch";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "./lib/billing/entitlements";
import { asBillingLimitError } from "./lib/billing/errors";
import { getAgentUser, listAgents } from "./services/agent";
import { listActiveTasksForTask } from "./services/task-workflow";
import { createComment, getComment } from "./services/comment";
import { createTaskReminderNotification } from "./services/notification";
import { auditDevicePushTokens, redactPushToken } from "./services/push-token";
import * as taskService from "./services/task";
import {
  executeEntitySqlBatch,
  executeEntityPush,
  executeUserSql,
  getEntitySyncHead,
  pullEntityChanges,
  readOrCreateSyncGeneration,
  type EntitySqlOperation,
} from "./sync/user-data";

const REMINDER_USER_KEY = "reminders:userId";
const REMINDER_SOURCES = ["dueDate"] as const;
// Scheduled agent dispatch: a due reminder on an agent-assigned task
// starts a run instead of a push. The per-UTC-day cap is the runaway
// brake for agents that keep scheduling themselves work; dispatches
// past the cap (or failed ones) fall back to a normal push reminder so
// the human hears about the task either way.
const AGENT_AUTO_RUN_COUNT_PREFIX = "agentAutoRun:";
const MENTION_DISPATCHED_PREFIX = "mentionDispatched:";
const AUTOMATION_DISPATCHED_PREFIX = "automationDispatched:";
const PUSH_RECEIPT_PREFIX = "pushReceipt:";
const PUSH_RECEIPT_RETRY_DELAY_MS = 5 * 60 * 1000;
const SYNC_PUSH_BODY_BYTES = 1_000_000;

// Alarm-run guards (fireDueReminders). The alarm must never run
// unbounded: its loop interleaves storage ops with cross-DO dispatches,
// and a pinned run backs the queued storage ops up past the platform
// timeout — "storage operation exceeded timeout", the whole object is
// RESET mid-run, and the alarm is lost (reminders stop until an entity
// write happens to reconcile).
/** Wall-clock budget for one alarm run; leftovers defer to the next. */
const ALARM_TIME_BUDGET_MS = 20_000;
/** Cap on one cross-DO auto-dispatch; a wedged agent DO must not pin
 * the loop. On timeout the reminder is retried next alarm (the
 * one-active-run-per-task invariant makes retry safe) and the shared
 * delivery grace expires it as the final backstop. */
const AUTO_DISPATCH_TIMEOUT_MS = 10_000;
/** Armed before any alarm work so a mid-run object reset can't strand
 * the queue with no alarm; the normal path overwrites it on rearm. */
const ALARM_WATCHDOG_MS = 2 * 60_000;
/** Re-poll floor after a deferred (budget/timeout) run — stops a still-
 * due leftover from re-firing the alarm in a hot loop. */
const ALARM_RETRY_FLOOR_MS = 60_000;
/** Instrumentation floors: a run (or a bare reminder list) slower than
 * this logs phase timings, so the next storage-timeout reset has an
 * attributable warn right before it instead of a bare platform error. */
const SLOW_ALARM_WARN_MS = 5_000;
const SLOW_LIST_WARN_MS = 2_000;

type ReminderTask = Pick<Task, "id" | "title" | "status" | "dueDate"> & {
  recurrence?: unknown;
  assigneeId?: string | null;
};

interface StoredReminder {
  taskId: string;
  triggerAt: string;
  title: string;
  source: TaskReminderSource;
  /** Trigger exists only to start the assignee's scheduled run (date-
   * only due); a declined dispatch must not fall back to a push. */
  dispatchOnly?: boolean;
}

interface StoredPushReceipt {
  receiptId: string;
  token: string;
  deviceId: string;
  claimId: string;
  checkAfterAt: string;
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
  | { ok: true }
  | { ok: false; reason: string; message: string };

interface FireResult {
  fired: number;
  skipped: number;
  alarm: string | null;
}

interface ReminderState {
  reminders: StoredReminder[];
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

/** Marker for a trigger instant this DO already handled (delivered,
 * dispatched, or dropped as stale). The reconcile grace keeps
 * past-but-deliverable triggers alive, so without this a task write
 * minutes after a firing would re-create the entry and fire it twice.
 * One key per (source, task); overwritten by newer trigger instants. */
function reminderFiredKey(
  source: TaskReminderSource,
  taskId: string,
): string {
  return `reminderFired:${source}:${taskId}`;
}

function pushReceiptKey(receiptId: string): string {
  return `${PUSH_RECEIPT_PREFIX}${receiptId}`;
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
    throw new Error("sync push body exceeds the encoded size limit");
  }
  if (!request.body) throw new Error("sync push body is required");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("sync push body exceeds the encoded size limit");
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
  return version !== LOCAL_DB_SCHEMA_VERSION;
}

function syncUpgradeRequiredResponse(): Response {
  return Response.json(
    {
      mode: "upgrade_required",
      requiredSchemaVersion: LOCAL_DB_SCHEMA_VERSION,
    },
    { status: SYNC_UPGRADE_REQUIRED_STATUS },
  );
}

// One DO per Liaoran user. Owns the user's authoritative business data and
// globally merged latest entity states, plus the transient websocket/reminder
// channels that share the same per-user coordinator.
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
      pathname: "/sync/push",
      handler: (request) => this.handleSyncPush(request),
    },
    {
      method: "GET",
      pathname: "/sync/pull",
      handler: (request, url) => this.handleSyncPull(request, url),
    },
    {
      // Test seam only: entity writes reconcile reminders themselves;
      // this exists so tests can inject stale reminder state.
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
    // Schema is provisioned lazily on the first real operation (query or
    // non-debug fetch calls ensureDataSql), not eagerly here.
    // Eager provisioning would resurrect a deleted orphan: deleteAll wipes
    // the init marker, and merely re-instantiating the DO (e.g. the Inspect
    // that confirms the delete) would recreate all tables from init.sql.
    // ensureUserSqlInitialized is synchronous and DO events are serialized, so
    // the first request provisions before any interleaving.
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[][] }> {
    this.ensureDataSql();
    const result = await executeUserSql({
      storage: this.ctx.storage,
      statement: sql,
      values: params as (string | number | boolean | null)[],
    });
    return { rows: result.rows };
  }

  /** Agent sync-cursor ops (incremental change feed: read / count /
   * commit). Generic user SQL cannot write sync metadata by design,
   * so all cursor work comes through this sanctioned method and runs
   * inside the sync module (sync/agent-cursor). */
  async agentSyncCursor(
    op: AgentSyncCursorOp,
  ): Promise<AgentSyncCursorOpResult> {
    this.ensureDataSql();
    return applyAgentSyncCursorOp(this.ctx.storage.sql, op);
  }

  async entityBatch(
    operations: readonly EntitySqlOperation[],
    userId: string,
  ): Promise<{ results: Array<{ rows: unknown[][] }> }> {
    this.ensureDataSql();
    const execution = await executeEntitySqlBatch({
      storage: this.ctx.storage,
      operations,
    });
    await this.afterEntityWrite(userId, execution);
    return { results: execution.results };
  }

  /** Post-commit obligations shared by EVERY entity write path: broadcast
   * the new sync head and reconcile derived state (task reminder alarms).
   * New write paths must route through entityBatch/handleSyncPush or call
   * this themselves — invoking the execute functions directly skips
   * reminder reconciliation, which is how reminders got lost before. */
  private async afterEntityWrite(
    userId: string,
    execution: {
      head: number;
      published: number;
      changed: SyncEntityRef[];
      createdTaskIds?: string[];
    },
  ): Promise<void> {
    if (execution.published > 0) {
      this.fanoutSyncChanged(execution.head, execution.published);
    }
    await this.reconcileChangedTaskReminders(userId, execution.changed);
    // Mention dispatch involves an agent-DO RPC; keep it off the sync
    // push's critical path.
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
    // task.created automations — same off-critical-path treatment.
    // Only the client push path reports created ids, so server-born
    // tasks (agent tools, sample seeding) never cascade into rules.
    const createdTaskIds = execution.createdTaskIds ?? [];
    if (createdTaskIds.length > 0) {
      this.ctx.waitUntil(
        this.dispatchTaskCreatedAutomations(userId, createdTaskIds).catch(
          (err) => {
            log.warn("user-data", "automation dispatch failed", {
              error: errorMessage(err),
            });
          },
        ),
      );
    }
  }

  /** Owner-comment fan-in for agents, two behaviors in one scan:
   * a fresh comment on a task whose assignee is mid-run is STEERED
   * into the live run's conversation, and `@AgentName` starts a run of
   * that agent on the comment's task — the comment-triggered twin of
   * the scheduled dispatch. Only comments authored by the DB owner
   * trigger (agent comments never cascade into other agents). Mention
   * dedupe is two-layered:
   * agent_tasks.trigger_comment_id catches client-initiated dispatches
   * of the same comment, and a durable storage marker survives the
   * queue recycling that row (queueAgentTaskForTask overwrites
   * trigger_comment_id on reuse) so an edited/re-synced comment never
   * fires twice. */
  private async dispatchMentionedAgents(
    userId: string,
    commentIds: readonly string[],
  ): Promise<void> {
    const db = this.createInternalUserDb(userId);
    // Loaded lazily: most changed comments are agent-authored progress
    // notes that fail the owner check before any agent lookup is
    // needed.
    let agents: { id: string; name: string }[] | null = null;

    for (const commentId of commentIds) {
      const comment = (await getComment(db, commentId)) as {
        id: string;
        taskId: string;
        userId: string;
        text: string;
      } | null;
      if (!comment || comment.userId !== userId) continue;

      agents ??= (await listAgents(db)).map((agent) => ({
        id: agent.id,
        name: agent.name,
      }));
      const mentioned = findMentionedAgent(comment.text, agents);

      const task = (await taskService.getTask(db, comment.taskId)) as {
        assigneeId?: string | null;
      } | null;
      if (!task) continue;

      // Live steering: a comment on a task whose assignee is mid-run
      // (pending/running) goes straight into that run's conversation —
      // Think queues it for the next inference turn — instead of
      // bouncing off the task_has_active_task queue gate and going
      // silent. A mention of a DIFFERENT agent is a hand-over and
      // skips this; idle and parked (discussion) runs keep going
      // through the clients' /run comment wake-up. steerUserComment
      // dedupes on the comment id, so a re-synced comment is a no-op.
      if (
        task.assigneeId &&
        (!mentioned || mentioned.id === task.assigneeId)
      ) {
        const liveRun = (
          await listActiveTasksForTask(db, comment.taskId)
        ).find((row) => row.agentId === task.assigneeId);
        if (liveRun) {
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
      }

      if (!mentioned) continue;

      const markerKey = `${MENTION_DISPATCHED_PREFIX}${comment.id}`;
      if (await this.ctx.storage.get(markerKey)) continue;
      const existing = await executeUserSql({
        storage: this.ctx.storage,
        statement: "SELECT id FROM agent_tasks WHERE trigger_comment_id = ?",
        values: [comment.id],
      });
      if (existing.rows.length > 0) continue;

      // The queue requires agent == task assignee; a mention hands the
      // task over explicitly, so make that true first.
      if (task.assigneeId !== mentioned.id) {
        await taskService.updateTask(db, comment.taskId, {
          assigneeId: mentioned.id,
        });
      }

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

  /** A task freshly created by the user starts the first automation
   * rule it matches. Rules are ordinary tasks holding a trigger spec
   * and an agent assignee (the rule's executor); the matched rule's
   * agent takes the new task over — assignee handover, mirroring
   * mention dispatch — and runs briefed by the rule's title and
   * description. The durable marker makes the one-shot created event
   * replay-safe. */
  private async dispatchTaskCreatedAutomations(
    userId: string,
    taskIds: readonly string[],
  ): Promise<void> {
    const db = this.createInternalUserDb(userId);
    // Loaded lazily: most pushes create ordinary tasks in workspaces
    // that have no automation rules at all.
    let automations: taskService.TaskAutomation[] | null = null;

    for (const taskId of taskIds) {
      // Zero rules is the common case — once known, skip the per-task
      // marker/task reads entirely.
      if (automations !== null && automations.length === 0) return;
      const markerKey = `${AUTOMATION_DISPATCHED_PREFIX}${taskId}`;
      if (await this.ctx.storage.get(markerKey)) continue;
      const task = await taskService.getTask(db, taskId);
      if (!task) continue;
      // Wire rows type loosely (status/priority as string, dates as
      // ISO strings); narrow per field so a schema drift surfaces here
      // instead of hiding behind one blanket cast.
      const candidate: TriggerCandidate = {
        kind: task.kind,
        status: task.status as TriggerCandidate["status"],
        projectId: task.projectId ?? null,
        priority: (task.priority ?? null) as TriggerCandidate["priority"],
        dueDate: task.dueDate != null ? new Date(task.dueDate) : null,
        description: task.description ?? null,
        labels: (task.labels ?? []) as TriggerCandidate["labels"],
        trigger: task.trigger ?? null,
      };
      if (!taskCanTriggerAutomations(candidate)) continue;

      automations ??= await taskService.listTaskAutomations(db);
      const rule = automations.find(
        (automation) =>
          automation.id !== taskId &&
          matchesTriggerCondition(candidate, automation.trigger.condition),
      );
      if (!rule) continue;

      await this.ctx.storage.put(markerKey, true);
      // The queue requires agent == task assignee; the rule claims the
      // task explicitly, so make that true first (mention pattern).
      if (task.assigneeId !== rule.assigneeId) {
        await taskService.updateTask(db, taskId, {
          assigneeId: rule.assigneeId,
        });
      }
      const dispatched = await this.dispatchAutoAgentRun(db, userId, {
        taskId,
        agentId: rule.assigneeId,
        now: new Date(),
        context: "automation",
        brief: automationTriggeredBrief({
          taskId,
          ruleTitle: rule.title,
          ruleInstructions: rule.description,
        }),
      });
      if (!dispatched.ok) {
        log.info("user-data", "automation dispatch declined", {
          taskId,
          ruleTaskId: rule.id,
          agentId: rule.assigneeId,
          reason: dispatched.reason,
        });
        // The rule already claimed the task (assignee flip) and the
        // created event is one-shot — without surfacing, this is a
        // permanently silent dead task. task_has_active_task is the
        // one benign reason: a run IS live, the user sees activity.
        if (dispatched.reason !== "task_has_active_task") {
          await this.surfaceAutoRunDecline(db, {
            taskId,
            agentId: rule.assigneeId,
            triggerLabel: `Automation "${rule.title}"`,
            reason: dispatched.reason,
            message: dispatched.message,
            resolutionHint:
              "unblock this task and run the agent manually, or adjust the rule",
          }).catch((err) => {
            log.warn("user-data", "automation decline surfacing failed", {
              taskId,
              error: errorMessage(err),
            });
          });
        }
      }
    }
  }

  private createInternalUserDb(userId: string): UserDb {
    return createUserDbProxy({
      query: async (sql, params) => {
        const result = await executeUserSql({
          storage: this.ctx.storage,
          statement: sql,
          values: params as (string | number | boolean | null)[],
        });
        return { rows: result.rows };
      },
      entityBatch: (operations) => this.entityBatch(operations, userId),
      agentSyncCursor: (op) => this.agentSyncCursor(op),
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Debug introspection must work even when schema initialization is broken,
    // so it runs before ensureDataSql() and never mutates state.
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
    // Send the authoritative head and generation on every connection.
    // Reconnecting clients that already match both skip the blind Pull; a
    // generation mismatch still forces one so lineage resets are detected.
    server.send(
      JSON.stringify({
        type: "sync.changed",
        head: getEntitySyncHead(this.ctx.storage.sql),
        opCount: 0,
        generation: readOrCreateSyncGeneration(this.ctx.storage.sql),
      }),
    );
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Send one frame to every connected socket, skipping dead ones.
   * Returns how many sends succeeded. */
  private sendToSockets(body: string): number {
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(body);
        sent++;
      } catch {
        // dead socket; ignore
      }
    }
    return sent;
  }

  private async handleBroadcast(request: Request): Promise<Response> {
    const body = await request.text();
    const sockets = this.ctx.getWebSockets().length;
    const sent = this.sendToSockets(body);
    return Response.json({ ok: true, sockets, sent });
  }

  private async handleSyncPush(request: Request): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();

    let body: ReturnType<typeof EntityPushRequestSchema.parse>;
    try {
      body = EntityPushRequestSchema.parse(
        await readJsonWithByteLimit(request, SYNC_PUSH_BODY_BYTES),
      );
    } catch (err) {
      log.critical("sync-push", "request rejected", {
        userId,
        status: 400,
        phase: "parse",
        error: errorMessage(err),
      });
      return Response.json(
        { error: err instanceof Error ? err.message : "invalid sync push" },
        { status: 400 },
      );
    }
    if (hasMismatchedSyncSchema(body.schemaVersion)) {
      return syncUpgradeRequiredResponse();
    }
    const execution = await executeEntityPush({
      storage: this.ctx.storage,
      changes: body.changes,
    });
    await this.afterEntityWrite(userId, execution);
    return Response.json(execution.response);
  }

  private async handleSyncPull(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const userId = this.getSyncUserId(request);
    if (!userId) return this.syncUnauthorized();
    if (hasMismatchedSyncSchema(url.searchParams.get("schemaVersion"))) {
      return syncUpgradeRequiredResponse();
    }
    const sinceRaw = url.searchParams.get("since") ?? "0";
    const since = Number(sinceRaw);
    if (!/^\d+$/.test(sinceRaw) || !Number.isSafeInteger(since) || since < 0) {
      return Response.json({ error: "invalid since" }, { status: 400 });
    }
    return Response.json(
      await pullEntityChanges({ storage: this.ctx.storage, since }),
    );
  }

  private async handleReminderReconcileTask(
    request: Request,
  ): Promise<Response> {
    const body = (await request.json()) as ReconcileTaskBody;
    await this.ctx.storage.put(REMINDER_USER_KEY, body.userId);
    await this.writeTaskReminderState(
      body.task.id,
      body.task,
      parseNow(body.now),
    );
    const state = await this.rearmAlarm();
    return Response.json({ ok: true, ...state });
  }

  /** Put/delete the stored reminder for every source of one task.
   * `task: null` (deleted/missing) clears them all. */
  private async writeTaskReminderState(
    taskId: string,
    task: ReminderTask | null,
    now: Date,
  ): Promise<void> {
    const desired = new Map(
      (task
        ? buildTaskReminderRequests({
            task,
            now,
            sources: [...REMINDER_SOURCES],
          })
        : []
      ).map((reminder) => [reminder.source, reminder]),
    );
    for (const source of REMINDER_SOURCES) {
      const key = reminderKey(source, taskId);
      const reminder = desired.get(source);
      if (reminder) {
        const triggerAt = reminder.triggerAt.toISOString();
        const fired = await this.ctx.storage.get<string>(
          reminderFiredKey(source, taskId),
        );
        if (fired === triggerAt) continue; // already handled this instant
        await this.ctx.storage.put(key, {
          taskId: reminder.taskId,
          title: reminder.title,
          source: reminder.source,
          triggerAt,
          ...(reminder.dispatchOnly ? { dispatchOnly: true } : {}),
        } satisfies StoredReminder);
      } else {
        await this.ctx.storage.delete(key);
        await this.ctx.storage.delete(reminderFiredKey(source, taskId));
      }
    }
  }

  /** Reminders are derived state of the tasks table, not a separate
   * command surface: any write that touched tasks rebuilds their
   * reminder entries and re-arms the shared alarm. */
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
    // fireDueReminders attributes pushes to this key; refresh it on any
    // path that touches reminder state.
    await this.ctx.storage.put(REMINDER_USER_KEY, userId);
    const now = new Date();
    const tasksById = await this.readReminderTasks(taskIds);
    for (const taskId of taskIds) {
      const task = tasksById.get(taskId) ?? null;
      if (task) await this.advanceStaleRecurringDue(userId, task, now);
      await this.writeTaskReminderState(taskId, task, now);
    }
    await this.rearmAlarm();
  }

  /** A recurring task whose due instant passed without a completed run
   * (declined past the grace, dev downtime) is otherwise dead forever:
   * the roll only happens on run completion, and reminder derivation
   * skips past dues. Any write that touches the task re-anchors it on
   * the next future occurrence (phase-preserving), which also makes
   * "assign an agent to an overdue recurring task" just work.
   *
   * ONLY for tasks assigned to a runnable agent: the re-anchor exists
   * to revive the agent's automation loop. An unassigned (or
   * human-assigned) recurring task is the human's loop — silently
   * advancing its due would auto-skip the missed occurrence, hiding
   * overdue work the human still owes; their own done-mark rolls the
   * recurrence via updateTask's recurring bump.
   *
   * Blocked stays paused on purpose — the stall surfacing put it
   * there, and unblocking is the re-arm gesture; someday and terminal
   * statuses are never advanced. The dueDate write recurses into this
   * reconcile once; the second pass sees a future due and no-ops. */
  private async advanceStaleRecurringDue(
    userId: string,
    task: ReminderTask,
    now: Date,
  ): Promise<void> {
    if (
      !task.assigneeId ||
      !task.dueDate ||
      task.dueDate.getTime() > now.getTime() ||
      typeof task.recurrence !== "string" ||
      task.recurrence.length === 0 ||
      ["done", "archived", "blocked", "someday"].includes(task.status)
    ) {
      return;
    }
    let nextDue: Date | null = null;
    try {
      const rule = TaskRecurrenceSchema.parse(JSON.parse(task.recurrence));
      nextDue = nextRecurrenceOccurrenceAfter(rule, task.dueDate, now);
    } catch {
      return; // corrupt rule — leave the row alone
    }
    if (!nextDue) return; // `until` exhausted the series
    const db = this.createInternalUserDb(userId);
    // Human assignees read as null here (agents table, runnable bots
    // only) — their loop stays anchored, same as unassigned.
    if (!(await getAgentUser(db, task.assigneeId))) return;
    await taskService.updateTask(db, task.id, { dueDate: nextDue });
    // Keep this pass's reminder derivation in step with what was just
    // written (the recursive reconcile writes the same state).
    task.dueDate = nextDue;
  }

  /** Reconciliation needs only five columns; a lean chunked SELECT
   * avoids taskService.getTask's full row + label join per task (a
   * bootstrap-sized sync push can carry hundreds of tasks). Mirrors
   * getTask's deleted_at IS NULL filter — a deleted task reads as
   * missing and clears its reminders. */
  private async readReminderTasks(
    taskIds: readonly string[],
  ): Promise<Map<string, ReminderTask>> {
    const tasks = new Map<string, ReminderTask>();
    const CHUNK = 50;
    for (let start = 0; start < taskIds.length; start += CHUNK) {
      const chunk = taskIds.slice(start, start + CHUNK);
      const result = await executeUserSql({
        storage: this.ctx.storage,
        statement: `SELECT id, title, status, due_date, assignee_id, recurrence FROM tasks WHERE deleted_at IS NULL AND id IN (${chunk.map(() => "?").join(", ")})`,
        values: chunk,
      });
      for (const raw of result.rows) {
        const [id, title, status, dueDate, assigneeId, recurrence] = raw as [
          string,
          string,
          ReminderTask["status"],
          string | null,
          string | null,
          string | null,
        ];
        tasks.set(id, {
          id,
          title,
          status,
          dueDate: dueDate == null ? null : new Date(dueDate),
          assigneeId,
          recurrence,
        });
      }
    }
    return tasks;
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
    // Fail closed on a pre-init store. Keep this outside the retry catch so an
    // incompatible schema cannot rearm itself every minute indefinitely.
    this.ensureDataSql();
    // Watchdog first: if this run is killed by an object reset, the
    // already-durable alarm still refires and the queue survives.
    await this.ctx.storage.setAlarm(Date.now() + ALARM_WATCHDOG_MS);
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
    ensureUserSqlInitialized(this.ctx.storage.sql);
    this.dataSchemaReady = true;
  }

  // Read-only snapshot of this user DO's storage for the backoffice
  // debug tool: which tables exist, the applied init tag, latest sync head,
  // and per-table row counts. Every probe is guarded so a half-initialized
  // or empty DB reports what it can instead of throwing.
  private async handleDebugStatus(): Promise<Response> {
    const sql = this.ctx.storage.sql;
    const status: Record<string, unknown> = { ok: true };
    // Reminder state lives in DO KV storage, not SQL — surface it so a
    // "why didn't my reminder fire" report can be diagnosed from the
    // backoffice inspect view without guessing.
    let reminderUserId: string | null = null;
    try {
      status.reminders = await this.listReminders();
      status.reminderAlarm = await this.getAlarmIso();
      // The other alarm-driving queue besides reminders: pending mobile
      // push delivery-receipt checks. The DO alarm always sits at the
      // earliest entry across both lists.
      status.pushReceipts = (await this.listPushReceipts()).map(
        (receipt) => ({
          receiptId: receipt.receiptId,
          deviceId: receipt.deviceId,
          checkAfterAt: receipt.checkAfterAt,
        }),
      );
      reminderUserId =
        (await this.ctx.storage.get<string>(REMINDER_USER_KEY)) ?? null;
      status.reminderUserId = reminderUserId;
    } catch (error) {
      status.reminderError = errorMessage(error);
    }
    // Worker alarms of the user's live agent runs: each non-terminal
    // agent_task is its own LiaoranTaskAgent DO with its own alarm +
    // agents-SDK schedule rows. Capped and allSettled so one wedged DO
    // can't take the whole inspect view down.
    try {
      const active = [
        ...sql.exec<{ id: string; kind: string; status: string }>(
          "SELECT id, kind, status FROM agent_tasks WHERE status IN ('pending','running','discussion','awaiting_approval') ORDER BY created_at DESC LIMIT 3",
        ),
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
    // Push deliverability: distinguish "no token registered at all" from
    // "tokens exist but fail the ownership-claim filter", with the
    // per-token reject reason inline.
    try {
      if (reminderUserId !== null) {
        const db = this.createInternalUserDb(reminderUserId);
        const audit = await auditDevicePushTokens(
          this.env.liaoran_control,
          reminderUserId,
          db,
        );
        status.pushTokens = audit.accepted.map((row) => ({
          token: redactPushToken(row.token),
          platform: row.platform,
          deviceId: row.deviceId,
          lastSeenAt: row.lastSeenAt,
        }));
        status.pushTokensRejected = audit.rejected;
      } else {
        status.pushTokens = null;
      }
      status.pushTokenRows = [
        ...sql.exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM device_push_tokens WHERE revoked_at IS NULL",
        ),
      ][0]?.n ?? 0;
    } catch (error) {
      status.pushTokenError = errorMessage(error);
    }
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

      status.syncHeadSeq = has("sync_ops")
        ? ([
            ...sql.exec<{ seq: number | null }>(
              "SELECT MAX(seq) AS seq FROM sync_ops",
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

  // Wipe all stored data for this DO. Reached only through the backoffice
  // per-user wipe (deliberately destructive). The SQLite handle stays
  // usable after deleteAll (verified against workerd in
  // backoffice-factory-reset.test.ts) — no self-abort, no zombie window:
  // the same instance keeps serving and the next query re-runs init.sql
  // via ensureDataSql.
  private async handleDebugDelete(): Promise<Response> {
    this.dataSchemaReady = false;
    await this.ctx.storage.deleteAll();
    return Response.json({ deleted: true });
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

  private async rearmAlarm(notBeforeMs?: number): Promise<ReminderState> {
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
    // A deferred run passes a floor so leftover already-due entries
    // re-poll on a pace instead of re-firing the alarm immediately.
    const at = Math.max(new Date(nearest).getTime(), notBeforeMs ?? 0);
    await this.ctx.storage.setAlarm(at);
    return { reminders, alarm: new Date(at).toISOString() };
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
    db: UserDb,
    userId: string,
    receipts: StoredPushReceipt[],
  ): void {
    if (receipts.length === 0) return;

    this.ctx.waitUntil(
      checkTaskReminderPushReceipts(db, receipts, {
        controlDb: this.env.liaoran_control,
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

  private fanoutSyncChanged(head: number, opCount: number) {
    this.sendToSockets(
      JSON.stringify({
        type: "sync.changed",
        head,
        opCount,
        generation: readOrCreateSyncGeneration(this.ctx.storage.sql),
      }),
    );
  }

  /** Nudge connected clients to refetch the bell — notifications are
   * served over HTTP now (not entity sync), so they need their own
   * change signal. */
  private fanoutNotificationChanged() {
    this.sendToSockets(JSON.stringify({ type: "notification.changed" }));
  }

  /** Try to start an agent run for a task whose scheduled time just
   * arrived. Returns true when a run was dispatched (the reminder is
   * consumed); false means "fall back to the normal push reminder" —
   * the assignee isn't a runnable agent, the daily cap is spent, or
   * the dispatch failed (billing, active run, provider). */
  /** Cap-guarded autonomous dispatch shared by the scheduled reminder
   * path and task-created automations: one per-UTC-day budget — the
   * plan quota `agentAutoRunsPerDay` (null = unlimited) — covers every
   * run agents start without a human in the loop. The cap is the
   * runaway brake (sub-daily recurrences, bulk imports matching an
   * automation); billing remains the cost gate. Returns true when a
   * run was dispatched; false means declined — callers keep their own
   * fallbacks. */
  private async dispatchAutoAgentRun(
    db: UserDb,
    userId: string,
    params: {
      taskId: string;
      agentId: string;
      brief: string;
      now: Date;
      /** Which autonomous trigger asked for this run (log context). */
      context: "scheduled" | "automation";
    },
  ): Promise<AutoDispatchResult> {
    try {
      const entitlement = await resolveUserEntitlement(
        this.env.liaoran_control,
        userId,
        params.now,
      );
      const limit = resolvePlanQuota(
        this.env,
        entitlement,
      ).agentAutoRunsPerDay;
      const countKey = `${AGENT_AUTO_RUN_COUNT_PREFIX}${params.now.toISOString().slice(0, 10)}`;
      const count = (await this.ctx.storage.get<number>(countKey)) ?? 0;
      if (limit !== null && count >= limit) {
        log.warn("user-data", "agent auto-run daily cap hit", {
          context: params.context,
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
        };
      }

      // Double-dispatch safety: a retry that re-fires the same trigger
      // hits queueAgentTaskForTask's one-active-run-per-task invariant
      // and is declined, so no dispatchId plumbing is needed.
      const result = await startAgentExecutionRun(this.env, db, {
        userId,
        agentId: params.agentId,
        taskId: params.taskId,
        triggerCommentId: null,
        brief: params.brief,
      });
      if (!result.ok) {
        log.info("user-data", "auto agent dispatch declined", {
          context: params.context,
          taskId: params.taskId,
          agentId: params.agentId,
          reason: result.reason,
        });
        return { ok: false, reason: result.reason, message: result.message };
      }
      await this.ctx.storage.put(countKey, count + 1);
      if (count === 0) {
        // First dispatch of the day: drop the day-before-yesterday
        // counter so at most two keys ever exist.
        const previousDay = new Date(params.now.getTime() - 2 * DAY_MS);
        await this.ctx.storage.delete(
          `${AGENT_AUTO_RUN_COUNT_PREFIX}${previousDay.toISOString().slice(0, 10)}`,
        );
      }
      return { ok: true };
    } catch (err) {
      log.warn("user-data", "auto agent dispatch failed", {
        context: params.context,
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

  /** Make a permanently-declined autonomous run visible where the user
   * already looks: flip the task to blocked (with the reason) and
   * leave a comment on the thread, authored by the agent that was
   * supposed to run. Used when no other signal will fire — a stalled
   * recurring schedule, a dispatch-only trigger with no push fallback,
   * or an automation claim whose run couldn't start. Deliberately NOT
   * the [execution] blocker prefix — that family auto-clears, while
   * this one must stay until the human resolves the cause. */
  private async surfaceAutoRunDecline(
    db: UserDb,
    params: {
      taskId: string;
      agentId: string;
      /** e.g. `Scheduled run at <iso>` or `Automation "<rule>"`. */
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

  /** Handle-and-forget a due reminder: remember the trigger instant
   * (so the reconcile grace can't re-create and double-fire it) and
   * drop the stored entry. */
  private async consumeReminder(reminder: StoredReminder): Promise<void> {
    await this.ctx.storage.put(
      reminderFiredKey(reminder.source, reminder.taskId),
      reminder.triggerAt,
    );
    await this.ctx.storage.delete(
      reminderKey(reminder.source, reminder.taskId),
    );
  }

  private async fireDueReminders(now: Date): Promise<FireResult> {
    const userId = await this.ctx.storage.get<string>(REMINDER_USER_KEY);
    if (!userId) {
      await this.ctx.storage.deleteAlarm();
      return { fired: 0, skipped: 0, alarm: null };
    }

    const runStartedAt = Date.now();
    const reminders = await this.listReminders();
    const listMs = Date.now() - runStartedAt;
    const due = reminders.filter(
      (reminder) => new Date(reminder.triggerAt).getTime() <= now.getTime(),
    );
    let fired = 0;
    let skipped = 0;

    const db = this.createInternalUserDb(userId);
    if (due.length === 0) {
      // A slow bare list with nothing due points at prefix-key bloat
      // (leaked reminder:/pushReceipt: entries), not at the fire loop.
      if (listMs > SLOW_LIST_WARN_MS) {
        log.warn("user-data", "slow reminder list", {
          listMs,
          reminderCount: reminders.length,
        });
      }
      const receipts = await this.takeDuePushReceipts(now);
      const state = await this.rearmAlarm();
      this.schedulePushReceiptProcessing(db, userId, receipts);
      return { fired, skipped, alarm: state.alarm };
    }
    const pushFanouts: {
      notification: Awaited<ReturnType<typeof createTaskReminderNotification>>;
      taskId: string;
      source: TaskReminderSource;
    }[] = [];

    const startedAt = Date.now();
    // Set when work is left for the next alarm (budget hit / dispatch
    // timed out) — the rearm below then floors the retry so leftovers
    // don't re-fire the alarm in a hot loop.
    let deferred = false;
    // Phase timings for the slow-run warn: which suspect ate the budget
    // (sync SQL task reads / cross-DO dispatch / notification writes).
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

      // Expired: the due time passed long ago (entry survived from an
      // idle DO / older code) — delete without notifying or
      // dispatching. Same window the reconcile path keeps deliverable
      // entries for (REMINDER_DELIVERY_GRACE_MS).
      if (
        now.getTime() - new Date(reminder.triggerAt).getTime() >
        REMINDER_DELIVERY_GRACE_MS
      ) {
        await this.consumeReminder(reminder);
        skipped++;
        continue;
      }

      // Agent-assigned task reaching its scheduled time → dispatch a
      // run instead of reminding the human. Any failure (cap, billing,
      // an already-active run, provider outage) falls through to the
      // normal push path below.
      if (task.assigneeId) {
        const dispatchStartedAt = Date.now();
        const dispatchPromise = this.dispatchAutoAgentRun(db, userId, {
          taskId: reminder.taskId,
          agentId: task.assigneeId,
          now,
          context: "scheduled",
          brief: scheduledTriggeredBrief({
            taskId: reminder.taskId,
            triggerAt: reminder.triggerAt,
            now,
          }),
        });
        let dispatchTimer: ReturnType<typeof setTimeout> | undefined;
        const raced = await Promise.race([
          dispatchPromise,
          new Promise<"timeout">((resolve) => {
            dispatchTimer = setTimeout(
              () => resolve("timeout"),
              AUTO_DISPATCH_TIMEOUT_MS,
            );
          }),
        ]);
        if (dispatchTimer !== undefined) clearTimeout(dispatchTimer);
        dispatchTotalMs += Date.now() - dispatchStartedAt;
        {
          const reminderMs = Date.now() - reminderStartedAt;
          if (reminderMs > slowestReminderMs) {
            slowestReminderMs = reminderMs;
            slowestTaskId = reminder.taskId;
          }
        }
        if (raced === "timeout") {
          // A wedged agent DO must not pin this loop. Let the in-flight
          // dispatch land in the background; the reminder stays stored
          // and is retried next alarm (double-dispatch is declined by
          // the one-active-run invariant), with the shared delivery
          // grace as the expiry backstop.
          this.ctx.waitUntil(dispatchPromise.then(
            () => {},
            () => {},
          ));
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
        // Surface declines that die silently: a recurring loop (no run
        // → no roll → never re-arms) or a dispatch-only trigger (no
        // push fallback below). Excluded: agent_not_found — a HUMAN
        // assignee, whose loop continues through their own completion —
        // and task_has_active_task, where a run is visibly live.
        const permanentlySilent =
          task.recurrence != null || reminder.dispatchOnly === true;
        if (
          permanentlySilent &&
          dispatch.reason !== "agent_not_found" &&
          dispatch.reason !== "task_has_active_task"
        ) {
          const stalled = {
            taskId: reminder.taskId,
            agentId: task.assigneeId,
            triggerLabel: `Scheduled run at ${reminder.triggerAt}`,
            reason: dispatch.reason,
            message: dispatch.message,
            resolutionHint:
              task.recurrence != null
                ? "unblock it to re-arm the schedule at the next occurrence"
                : "unblock it and re-set its due date",
          };
          this.ctx.waitUntil(
            this.surfaceAutoRunDecline(db, stalled).catch((err) => {
              log.warn("user-data", "auto-run decline surfacing failed", {
                taskId: reminder.taskId,
                error: errorMessage(err),
              });
            }),
          );
        }
      }

      // Dispatch-only triggers (date-only due on an assigned task)
      // never fall back to a push: the trigger time is the day's local
      // midnight, an hour no human reminder is allowed to fire at.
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

    // Attribute slow runs BEFORE the trailing storage ops: if the run
    // dies to a storage-timeout reset right after, this warn is the
    // evidence of which phase ate the time.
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

    const receipts = await this.takeDuePushReceipts(now);
    const state = await this.rearmAlarm(
      deferred ? Date.now() + ALARM_RETRY_FLOOR_MS : undefined,
    );
    this.schedulePushReceiptProcessing(db, userId, receipts);
    if (pushFanouts.length > 0) {
      this.fanoutNotificationChanged();
      this.ctx.waitUntil(
        Promise.all(
          pushFanouts.map(({ notification, taskId, source }) =>
            sendTaskReminderPushNotifications(db, notification, {
              controlDb: this.env.liaoran_control,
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
