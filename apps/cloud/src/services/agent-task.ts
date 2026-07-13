/**
 * Agent task service — all DB operations for agent task lifecycle,
 * context loading, and task status transitions.
 *
 * Cloud rebuild port of apps/server/src/services/agent-task.ts. Per-user
 * D1 means every row is owned by the user; the `users` table from the
 * legacy single-DB schema is gone (users live in the control plane DB),
 * so wherever the source joined `users WHERE isBot=1` we swap to the
 * cloud's `agents` table. Cross-service helpers that haven't been
 * ported yet (transcript loading, parent-task sync, broadcasts) are
 * stubbed with TODOs and called out at each site.
 */

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { kindDef } from "@liaoran/agent-core";
import * as schema from "../db/user/schema";
import { log } from "../lib/log";
import { parseTaskRelationIds } from "../lib/task-rules";
import { getAgent } from "./agent";
import * as notificationService from "./notification";
import * as taskService from "./task";
import { syncParentTaskStatus } from "./task-workflow";

import type { NormalizedAiUsage } from "../lib/billing/ai-usage";
import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

// ── Task lifecycle ───────────────────────────────────────

/**
 * Atomically claim the next eligible pending agent-task.
 * Uses a single UPDATE with subquery — SQLite serializes writes, so this is race-free.
 */
export async function claimNextTask(db: Db): Promise<{
  id: string;
  taskId: string | null;
  agentId: string;
  kind: string;
  triggerCommentId: string | null;
  resumeFromTaskId: string | null;
} | null> {
  const { rows } = await db.run(sql`
    UPDATE agent_tasks
    SET status = 'running', started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = (
      SELECT at.id FROM agent_tasks at
      LEFT JOIN tasks t ON t.id = at.task_id
      WHERE at.status = 'pending'
        AND (
          (
            at.kind = 'execution'
            AND at.task_id IS NOT NULL
            AND at.task_id NOT IN (
              SELECT task_id FROM agent_tasks WHERE status = 'running' AND task_id IS NOT NULL
            )
            AND t.status IN ('next', 'waiting')
            AND t.assignee_id = at.agent_id
          )
          OR (
            at.kind = 'gtd-task-triage'
            AND at.task_id IS NOT NULL
            AND t.deleted_at IS NULL
          )
          OR (
            at.kind = 'chat'
            AND at.task_id IS NOT NULL
            AND t.deleted_at IS NULL
          )
          OR (
            at.kind = 'gtd-inbox'
            AND at.task_id IS NULL
          )
        )
      ORDER BY at.created_at ASC
      LIMIT 1
    )
    RETURNING
      id,
      task_id as taskId,
      agent_id as agentId,
      kind,
      trigger_comment_id as triggerCommentId,
      resume_from_task_id as resumeFromTaskId
  `);

  const claimed = (rows?.[0] ?? null) as {
    id: string;
    taskId: string | null;
    agentId: string;
    kind: string;
    triggerCommentId: string | null;
    resumeFromTaskId: string | null;
  } | null;

  if (!claimed) return null;
  return {
    id: claimed.id,
    taskId: claimed.taskId,
    agentId: claimed.agentId,
    kind: claimed.kind,
    triggerCommentId: claimed.triggerCommentId,
    resumeFromTaskId: claimed.resumeFromTaskId,
  };
}

export async function failTask(
  db: Db,
  taskId: string,
  error: string,
): Promise<void> {
  await db
    .update(schema.agentTasks)
    .set({ status: "failed", error, completedAt: sqliteNow() })
    .where(eq(schema.agentTasks.id, taskId));
}

export async function completeTask(db: Db, taskId: string): Promise<void> {
  await db
    .update(schema.agentTasks)
    .set({ status: "completed", completedAt: sqliteNow() })
    .where(eq(schema.agentTasks.id, taskId));
}

export async function releaseTask(db: Db, taskId: string): Promise<void> {
  await db
    .update(schema.agentTasks)
    .set({ status: "pending", startedAt: null })
    .where(eq(schema.agentTasks.id, taskId));
}

export async function saveTaskSummary(
  db: Db,
  taskId: string,
  summary: string,
): Promise<void> {
  await db
    .update(schema.agentTasks)
    .set({ summary })
    .where(eq(schema.agentTasks.id, taskId));
}

/**
 * On startup, reset interrupted "running" agent-tasks.
 * Tasks with a linked GTD task go back to "pending"; taskless kinds
 * flagged resumeTasklessOnRestart also go back to pending. Truly orphan
 * tasks are marked failed.
 * Returns the number of recovered tasks.
 */
export async function resetStaleTasks(db: Db): Promise<number> {
  const stale = await db
    .select({
      id: schema.agentTasks.id,
      taskId: schema.agentTasks.taskId,
      kind: schema.agentTasks.kind,
    })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.status, "running"));

  for (const agentTask of stale) {
    if (!agentTask.taskId && !kindDef(agentTask.kind).resumeTasklessOnRestart) {
      await db
        .update(schema.agentTasks)
        .set({ status: "failed", error: "Interrupted by restart" })
        .where(eq(schema.agentTasks.id, agentTask.id));
    } else {
      await db
        .update(schema.agentTasks)
        .set({ status: "pending", startedAt: null })
        .where(eq(schema.agentTasks.id, agentTask.id));

      if (agentTask.taskId) {
        await runEntityWrite(db, {
          entity: "tasks",
          statement: db
            .update(schema.tasks)
            .set({ status: "next", updatedAt: sqliteNow() })
            .where(eq(schema.tasks.id, agentTask.taskId))
            .returning({ id: schema.tasks.id }),
        });
      }
    }
  }

  return stale.length;
}

/**
 * Find bot-owned tasks stuck in "in_progress" without a running agent-task
 * and reset them to "next".
 */
export async function recoverBotOwnedInProgressCards(db: Db): Promise<number> {
  const staleTasks = await db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.tasks.assigneeId))
    .where(eq(schema.tasks.status, "in_progress"));

  if (staleTasks.length === 0) return 0;

  const taskIds = staleTasks.map((t) => t.id);
  const runningRows = await db
    .select({ taskId: schema.agentTasks.taskId })
    .from(schema.agentTasks)
    .where(
      and(
        inArray(schema.agentTasks.taskId, taskIds),
        eq(schema.agentTasks.status, "running"),
      ),
    );
  const runningTaskIds = new Set(
    runningRows
      .map((r) => r.taskId)
      .filter((id): id is string => id !== null),
  );

  const toReset = taskIds.filter((id) => !runningTaskIds.has(id));
  if (toReset.length === 0) return 0;

  await runEntityWrite(db, {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set({ status: "next", updatedAt: sqliteNow() })
      .where(inArray(schema.tasks.id, toReset))
      .returning({ id: schema.tasks.id }),
  });

  return toReset.length;
}

// ── Context loading ──────────────────────────────────────

export function loadAgent(db: Db, agentId: string) {
  return getAgent(db, agentId);
}

/**
 * Load the task and its project context for execution.
 */
export async function loadTaskContext(db: Db, taskId: string) {
  const [task] = await db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);
  if (!task) return null;

  const [project] = task.projectId
    ? await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.id, task.projectId))
        .limit(1)
    : [null];

  return { task, project: project ?? null };
}

export async function loadCardComments(db: Db, taskId: string) {
  // Source joined users for userName; UserData SQLite has no users table.
  // userId is opaque text; UI resolves names via the control-plane DB.
  return db
    .select({
      id: schema.comments.id,
      text: schema.comments.text,
      userId: schema.comments.userId,
      createdAt: schema.comments.createdAt,
    })
    .from(schema.comments)
    .where(eq(schema.comments.taskId, taskId))
    .orderBy(desc(schema.comments.createdAt));
}

/**
 * Check if a task's blockedBy dependencies are all resolved.
 */
export async function isCardUnblocked(
  db: Db,
  taskId: string,
): Promise<boolean> {
  const [task] = await db
    .select({ blockedBy: schema.tasks.blockedBy })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);

  if (!task) return false;

  const ids = parseTaskRelationIds(task.blockedBy);
  if (ids.length === 0) return true;

  const blockers = await db
    .select({ id: schema.tasks.id, status: schema.tasks.status })
    .from(schema.tasks)
    .where(inArray(schema.tasks.id, ids));

  return blockers.every(
    (b: { id: string; status: string }) =>
      b.status === "done" || b.status === "archived",
  );
}

/**
 * Load dependency tasks (blocks or blockedBy) with id, title, status.
 */
export async function loadCardDependencies(
  db: Db,
  taskId: string,
  field: "blocks" | "blockedBy",
): Promise<Array<{ id: string; name: string; status: string }>> {
  const [task] = await db
    .select({ [field]: schema.tasks[field] })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);

  if (!task) return [];

  const ids = parseTaskRelationIds(task[field]);
  if (ids.length === 0) return [];

  const deps = await db
    .select({
      id: schema.tasks.id,
      name: schema.tasks.title,
      status: schema.tasks.status,
    })
    .from(schema.tasks)
    .where(inArray(schema.tasks.id, ids));

  return deps;
}

/**
 * Load handoff context from completed blockedBy dependencies.
 */
export async function loadCompletedDependencyContext(
  db: Db,
  taskId: string,
  _projectId: string | undefined | null,
  _workDir: string,
  _model: unknown,
  _apiKey: string | undefined,
): Promise<
  Array<{
    id: string;
    name: string;
    description: string | null;
    lastComment: string | null;
    handoffSummary: string | null;
  }>
> {
  const [task] = await db
    .select({ blockedBy: schema.tasks.blockedBy })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);

  if (!task?.blockedBy) return [];

  const ids = parseTaskRelationIds(task.blockedBy);
  if (ids.length === 0) return [];

  const depTasks = await db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      status: schema.tasks.status,
      description: schema.tasks.description,
      assigneeId: schema.tasks.assigneeId,
    })
    .from(schema.tasks)
    .where(inArray(schema.tasks.id, ids));

  const depTaskById = new Map(depTasks.map((t) => [t.id, t]));
  const closedIds = ids.filter((id) => {
    const t = depTaskById.get(id);
    return !!t && (t.status === "done" || t.status === "archived");
  });
  if (closedIds.length === 0) return [];

  // Source joined users for userName; cloud's per-user DB has no
  // users table — comment authors are opaque text userIds.
  const commentRows = await db
    .select({
      taskId: schema.comments.taskId,
      text: schema.comments.text,
      userId: schema.comments.userId,
    })
    .from(schema.comments)
    .where(inArray(schema.comments.taskId, closedIds))
    .orderBy(desc(schema.comments.createdAt));
  const lastCommentByTaskId = new Map<
    string,
    { text: string; userId: string }
  >();
  for (const c of commentRows) {
    if (c.taskId && !lastCommentByTaskId.has(c.taskId)) {
      lastCommentByTaskId.set(c.taskId, { text: c.text, userId: c.userId });
    }
  }

  // TODO(phase-2-port-transcripts): server reads transcripts from
  // disk via loadTranscript + getAgentTranscriptsDir and summarizes
  // with summarizeTranscriptForHandoff. Cloud transcripts live in R2
  // and the summarization helper hasn't been ported yet; defer.
  return closedIds.map((depId) => {
    const depTask = depTaskById.get(depId)!;
    const lastComment = lastCommentByTaskId.get(depId);
    const handoffSummary: string | null = null;
    return {
      id: depId,
      name: depTask.title,
      description: depTask.description,
      lastComment: lastComment
        ? `${lastComment.userId}: ${lastComment.text}`
        : null,
      handoffSummary,
    };
  });
}

/**
 * List agent runs that were launched against the given user task via the
 * Ask-AI flow. Clarify runs point directly at the target task through
 * agent_tasks.task_id and carry kind="gtd-task-triage"; no internal task row is
 * created.
 */
export async function listAgentRunHistoryForTask(db: Db, parentTaskId: string) {
  return db
    .select({
      id: schema.agentTasks.id,
      agentId: schema.agentTasks.agentId,
      taskId: schema.agentTasks.taskId,
      triggerCommentId: schema.agentTasks.triggerCommentId,
      status: schema.agentTasks.status,
      summary: schema.agentTasks.summary,
      error: schema.agentTasks.error,
      startedAt: schema.agentTasks.startedAt,
      completedAt: schema.agentTasks.completedAt,
      createdAt: schema.agentTasks.createdAt,
      targetTaskTitle: schema.tasks.title,
    })
    .from(schema.agentTasks)
    .leftJoin(schema.tasks, eq(schema.agentTasks.taskId, schema.tasks.id))
    .where(
      and(
        eq(schema.agentTasks.taskId, parentTaskId),
        eq(schema.agentTasks.kind, "gtd-task-triage"),
      ),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(20);
}

/**
 * Load all tasks for a project as a simple board-like state list.
 */
export async function loadBoardState(
  db: Db,
  projectId: string | undefined | null,
): Promise<
  Array<{
    id: string;
    name: string;
    status: string;
    listName: string;
    description?: string | null;
  }>
> {
  // Project-less runs (e.g. inbox triage) have no project board context to
  // attach. Return empty so the prompt's project section drops out.
  if (!projectId) return [];
  const rows = await db
    .select({
      id: schema.tasks.id,
      name: schema.tasks.title,
      status: schema.tasks.status,
      description: schema.tasks.description,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        isNull(schema.tasks.deletedAt),
        isNull(schema.tasks.archivedAt),
      ),
    );

  return rows.map(
    (r: {
      id: string;
      name: string;
      status: string;
      description: string | null;
    }) => ({ ...r, listName: r.status }),
  );
}

export async function findNextAssignedCardForAgent(
  db: Db,
  params: {
    agentId: string;
    excludeCardId?: string;
  },
): Promise<{ cardId: string; boardId: string } | null> {
  const candidates = await db
    .select({
      taskId: schema.tasks.id,
      projectId: schema.tasks.projectId,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.assigneeId, params.agentId),
        inArray(schema.tasks.status, ["next", "waiting"]),
        sql`${schema.tasks.deletedAt} IS NULL`,
        params.excludeCardId
          ? sql`${schema.tasks.id} <> ${params.excludeCardId}`
          : sql`1 = 1`,
        sql`NOT EXISTS (
          SELECT 1
          FROM agent_tasks at
          WHERE at.task_id = ${schema.tasks.id}
            AND at.status IN ('pending', 'running')
        )`,
      ),
    )
    .orderBy(asc(schema.tasks.createdAt));

  for (const candidate of candidates) {
    if (candidate.taskId && (await isCardUnblocked(db, candidate.taskId))) {
      return {
        cardId: candidate.taskId,
        boardId: candidate.projectId ?? "",
      };
    }
  }

  return null;
}

// ── Task status transitions ──────────────────────────────

export async function addAgentAsCardMember(
  db: Db,
  taskId: string,
  agentId: string,
): Promise<void> {
  await db
    .insert(schema.taskMembers)
    .values({ taskId, userId: agentId })
    .onConflictDoNothing();
}

/**
 * Mark a task as in_progress when an agent picks it up. Skip if the
 * task is already in_progress (no-op), reference (info-only — no
 * action implied), or terminal (done / archived — already over).
 * Every other status flips so the badge truthfully reflects "an
 * agent is on this right now."
 */
export async function markCardInProgress(
  db: Db,
  taskId: string,
  currentStatus: string,
): Promise<void> {
  if (
    currentStatus === "in_progress" ||
    currentStatus === "reference" ||
    currentStatus === "done" ||
    currentStatus === "archived"
  ) {
    return;
  }
  await runEntityWrite(db, {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set({ status: "in_progress", updatedAt: sqliteNow() })
      .where(eq(schema.tasks.id, taskId))
      .returning({ id: schema.tasks.id }),
  });
}

/**
 * Mark a task as done after successful agent-task completion.
 */
export async function markCardDone(
  db: Db,
  taskId: string,
  agentId: string,
  _cardKind: string,
  parentCardId: string | null,
): Promise<boolean> {
  const [current] = await db
    .select({
      status: schema.tasks.status,
      assigneeId: schema.tasks.assigneeId,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);

  if (
    !current ||
    current.assigneeId !== agentId ||
    current.status === "blocked" ||
    current.status === "done" ||
    current.status === "archived"
  ) {
    return false;
  }

  const now = sqliteNow();

  await runEntityWrite(db, {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set({
        status: "done",
        completedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.tasks.id, taskId))
      .returning({ id: schema.tasks.id }),
  });

  if (parentCardId) {
    await syncParentTaskStatus(db, parentCardId);
  }

  return true;
}

/**
 * Reset a task back to next after agent-task failure.
 */
export async function resetCardToReady(
  db: Db,
  taskId: string,
  agentId: string,
  _cardKind: string,
  parentCardId: string | null,
): Promise<boolean> {
  const [current] = await db
    .select({
      status: schema.tasks.status,
      assigneeId: schema.tasks.assigneeId,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .limit(1);

  if (
    !current ||
    current.assigneeId !== agentId ||
    current.status !== "in_progress"
  ) {
    return false;
  }

  await runEntityWrite(db, {
    entity: "tasks",
    statement: db
      .update(schema.tasks)
      .set({ status: "next", updatedAt: sqliteNow() })
      .where(eq(schema.tasks.id, taskId))
      .returning({ id: schema.tasks.id }),
  });

  if (parentCardId) {
    await syncParentTaskStatus(db, parentCardId);
  }

  return true;
}


// ackAgentReview lives on services/agent-review.ts — that's the version the
// /api/tasks/:id/ack-review route calls. It returns the updated row so
// the route can broadcast task.updated. Leaving the duplicate out of
// agent-task.ts to avoid a dead-code path.

// ── Cloud-only helpers ───────────────────────────────────
//
// The legacy server didn't have these; the cloud rebuild's
// routes/run-driver/agent service depend on them. Kept alongside the
// ported server logic so callers don't fan out across modules.

export interface CreateAgentTaskParams {
  agentId: string;
  taskId?: string | null;
  kind?: string;
  triggerCommentId?: string | null;
  resumeFromTaskId?: string | null;
}

export async function createAgentTask(db: Db, params: CreateAgentTaskParams) {
  const [row] = await db
    .insert(schema.agentTasks)
    .values({
      agentId: params.agentId,
      taskId: params.taskId ?? null,
      kind: params.kind ?? "execution",
      triggerCommentId: params.triggerCommentId ?? null,
      resumeFromTaskId: params.resumeFromTaskId ?? null,
    })
    .returning();
  if (row && kindDef(row.kind).notifyOnQueue) {
    const [agent] = (await db
      .select({ name: schema.agents.name })
      .from(schema.agents)
      .where(eq(schema.agents.id, row.agentId))
      .limit(1)) as Array<{ name: string }>;
    await notificationService.createNotification(db, {
      kind: "agent_run",
      taskId: row.taskId ?? null,
      entityId: row.id,
      actorId: row.agentId,
      payload: {
        agentId: row.agentId,
        agentName: agent?.name ?? "Liaoran",
        runKind: row.kind,
        status: row.status,
        summary: null,
        error: null,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        targetTaskId: row.taskId ?? null,
      },
    });
  }
  return row;
}

export async function getAgentTask(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, id))
    .limit(1);
  return row ?? null;
}

export interface MarkAgentTaskUsageSettledParams {
  id: string;
  expectedCreditsCharged: number;
  expectedSettledInputTokens: number;
  expectedSettledOutputTokens: number;
  expectedSettledCacheReadTokens: number;
  expectedSettledCost: number;
  creditsCharged: number;
  settledInputTokens: number;
  settledOutputTokens: number;
  settledCacheReadTokens: number;
  settledCost: number;
  usageSettledAt: string | null;
}

export async function markAgentTaskUsageSettled(
  db: Db,
  params: MarkAgentTaskUsageSettledParams,
): Promise<boolean> {
  const updated = await db
    .update(schema.agentTasks)
    .set({
      creditsCharged: params.creditsCharged,
      settledInputTokens: params.settledInputTokens,
      settledOutputTokens: params.settledOutputTokens,
      settledCacheReadTokens: params.settledCacheReadTokens,
      settledCost: params.settledCost,
      usageSettledAt: params.usageSettledAt,
    })
    .where(
      and(
        eq(schema.agentTasks.id, params.id),
        eq(schema.agentTasks.creditsCharged, params.expectedCreditsCharged),
        eq(
          schema.agentTasks.settledInputTokens,
          params.expectedSettledInputTokens,
        ),
        eq(
          schema.agentTasks.settledOutputTokens,
          params.expectedSettledOutputTokens,
        ),
        eq(
          schema.agentTasks.settledCacheReadTokens,
          params.expectedSettledCacheReadTokens,
        ),
        eq(schema.agentTasks.settledCost, params.expectedSettledCost),
      ),
    )
    .returning({ id: schema.agentTasks.id });

  return updated.length === 1;
}

/**
 * Set the summary only if it's currently null. Used to snapshot the
 * first user message of a chat as its title without overwriting later
 * summaries (or anything else a non-chat run wrote on completion).
 */
export async function setSummaryIfNull(
  db: Db,
  id: string,
  summary: string,
) {
  const [updated] = await db
    .update(schema.agentTasks)
    .set({ summary })
    .where(
      and(
        eq(schema.agentTasks.id, id),
        isNull(schema.agentTasks.summary),
      ),
    )
    .returning();
  return updated ?? null;
}

/**
 * Park an agent-chat row in the between-turns state. Used by
 * LiaoranTaskAgent.onChatResponse after each chat turn finishes — the
 * agent has replied and the conversation is in flight, just not
 * actively inferring. "discussion" is a chat-specific status; non-chat
 * kinds use completed/failed as their terminal states.
 */
export async function markAgentTaskDiscussing(
  db: Db,
  id: string,
  usage?: NormalizedAiUsage,
  options: { error?: string | null; summary?: string } = {},
) {
  const [updated] = await db
    .update(schema.agentTasks)
    .set({
      status: "discussion",
      ...(options.error !== undefined ? { error: options.error } : {}),
      ...(options.summary !== undefined ? { summary: options.summary } : {}),
      ...(usage ? usageIncrementSet(usage, 1) : {}),
    })
    .where(eq(schema.agentTasks.id, id))
    .returning();
  return updated ?? null;
}

/**
 * Flip a possibly-completed agent_task back to running for a fresh
 * turn. Called from LiaoranTaskAgent.beforeTurn so a row can't lie
 * "completed" while the agent is actually mid-inference — important
 * when the user types a follow-up into a finished run (chat-again),
 * which lands on the same DO without going through any other status-
 * changing path. Clears completed_at and the prior summary/error so
 * the UI doesn't keep rendering stale "stopped"/"completed" badges
 * for a run that's now active again.
 */
export async function markAgentTaskRunning(db: Db, id: string) {
  const [row] = await db
    .select({
      id: schema.agentTasks.id,
      startedAt: schema.agentTasks.startedAt,
    })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, id))
    .limit(1);
  if (!row) return null;

  const now = sqliteNow();
  const [updated] = await db
    .update(schema.agentTasks)
    .set({
      status: "running",
      startedAt: row.startedAt ?? now,
      completedAt: null,
      error: null,
    })
    .where(eq(schema.agentTasks.id, id))
    .returning();
  return updated ?? null;
}

/**
 * Find the most-recent open agent-chat row for an agent, or null. A
 * chat is "open" while `completed_at` is still null. Unlike other
 * kinds, agent-chat runs are NOT auto-completed at turn end (see
 * LiaoranTaskAgent.onChatResponse) — the row stays running until the
 * user explicitly ends the chat, which calls completeAgentTask.
 * Used by `POST /agents/:id/chats` to reuse an existing conversation
 * instead of piling up new rows on every sidebar click.
 */
export async function findOpenChatForAgent(db: Db, agentId: string) {
  const [row] = await db
    .select()
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.agentId, agentId),
        eq(schema.agentTasks.kind, "agent-chat"),
        isNull(schema.agentTasks.completedAt),
      ),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Atomically claim the oldest pending agent_task. Per-user DB means
 * the user owns everything in this DB; no cross-tenant race.
 */
export async function claimNextPendingTask(db: Db) {
  const [claimed] = await db
    .update(schema.agentTasks)
    .set({ status: "running", startedAt: sqliteNow() })
    .where(
      sql`${schema.agentTasks.id} = (
        SELECT id FROM agent_tasks WHERE status = 'pending'
        ORDER BY created_at ASC LIMIT 1
      )`,
    )
    .returning();
  return claimed ?? null;
}

export interface CompleteAgentTaskResult {
  summary?: string;
  logs?: unknown;
  usage?: NormalizedAiUsage;
}


function usageFromCompleteResult(
  result: CompleteAgentTaskResult | undefined,
): NormalizedAiUsage | undefined {
  return result?.usage;
}

function modelIdFromUsage(usage: NormalizedAiUsage): string | undefined {
  return typeof usage.modelId === "string" && usage.modelId.trim()
    ? usage.modelId
    : undefined;
}

function nonNegativeSafeInteger(value: unknown): number {
  const numberValue = typeof value === "number" ? value : Number.NaN;
  if (
    !Number.isFinite(numberValue) ||
    numberValue < 0 ||
    !Number.isSafeInteger(Math.floor(numberValue))
  ) {
    return 0;
  }

  return Math.floor(numberValue);
}

function nonNegativeFinite(value: unknown): number {
  const numberValue = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : 0;
}

function usageIncrementSet(
  usage: NormalizedAiUsage,
  turnCountIncrement: number,
) {
  const modelId = modelIdFromUsage(usage);
  return {
    totalInputTokens: sql`coalesce(${schema.agentTasks.totalInputTokens}, 0) + ${nonNegativeSafeInteger(usage.inputTokens)}`,
    totalOutputTokens: sql`coalesce(${schema.agentTasks.totalOutputTokens}, 0) + ${nonNegativeSafeInteger(usage.outputTokens)}`,
    totalCacheReadTokens: sql`coalesce(${schema.agentTasks.totalCacheReadTokens}, 0) + ${nonNegativeSafeInteger(usage.cacheReadTokens)}`,
    totalCost: sql`coalesce(${schema.agentTasks.totalCost}, 0) + ${nonNegativeFinite(usage.cost)}`,
    usageUpdatedAt: sqliteNow(),
    turnCount: sql`coalesce(${schema.agentTasks.turnCount}, 0) + ${nonNegativeSafeInteger(turnCountIncrement)}`,
    ...(modelId ? { modelId } : {}),
  };
}

export async function completeAgentTask(
  db: Db,
  id: string,
  result?: CompleteAgentTaskResult,
) {
  const completedAt = sqliteNow();
  const usage = usageFromCompleteResult(result);
  await db
    .update(schema.agentTasks)
    .set({
      status: "completed",
      completedAt,
      ...(result?.summary !== undefined ? { summary: result.summary } : {}),
      logs: result?.logs == null ? null : JSON.stringify(result.logs),
      ...(usage ? usageIncrementSet(usage, 1) : {}),
    })
    .where(eq(schema.agentTasks.id, id));
  await updateAgentTaskTerminalSideEffects(db, id, {
    status: "completed",
    completedAt,
  });
}

export async function addAgentTaskUsage(
  db: Db,
  id: string,
  usage: NormalizedAiUsage,
) {
  const [updated] = await db
    .update(schema.agentTasks)
    .set(usageIncrementSet(usage, usage.turnCount))
    .where(eq(schema.agentTasks.id, id))
    .returning();
  return updated ?? null;
}

/**
 * Hard-delete an agent_task row. Caller is expected to have already
 * wiped the per-task DO (see purge-artifacts.wipeAgentTaskDO) — this
 * helper only touches D1. Returns false if the row was already gone,
 * letting the route translate that into a 404.
 *
 * Soft references (comments.agent_task_id, notifications.entity_id for
 * kind=clarify) are intentionally left in place: they snapshot what
 * happened at the time and shouldn't disappear when the run history
 * is pruned. Lookups that follow those pointers tolerate a missing row.
 */
export async function deleteAgentTask(db: Db, id: string): Promise<boolean> {
  const result = await db
    .delete(schema.agentTasks)
    .where(eq(schema.agentTasks.id, id))
    .returning({ id: schema.agentTasks.id });
  return result.length > 0;
}

/**
 * Deliberate user stop — terminal like `failed`, but neutral: no error
 * text, and the UI renders it as "stopped" rather than a failure.
 */
export async function stopAgentTask(db: Db, id: string) {
  const completedAt = sqliteNow();
  await db
    .update(schema.agentTasks)
    .set({ status: "stopped", error: null, completedAt })
    .where(eq(schema.agentTasks.id, id));
  await updateAgentTaskTerminalSideEffects(db, id, {
    status: "stopped",
    completedAt,
  });
}

export async function failAgentTask(db: Db, id: string, error: string) {
  const completedAt = sqliteNow();
  await db
    .update(schema.agentTasks)
    .set({
      status: "failed",
      error,
      completedAt,
    })
    .where(eq(schema.agentTasks.id, id));
  await updateAgentTaskTerminalSideEffects(db, id, {
    status: "failed",
    error,
    completedAt,
  });
}

async function updateAgentTaskTerminalSideEffects(
  db: Db,
  agentTaskId: string,
  payload: {
    status: "completed" | "failed" | "stopped";
    completedAt: string;
    error?: string;
  },
): Promise<void> {
  try {
    await stampParentTaskForReview(db, agentTaskId, payload.completedAt);
  } catch (error) {
    log.warn("agent-task", "stamp parent task for review failed", {
      agentTaskId,
      status: payload.status,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    await notificationService.updateAgentRunNotification(
      db,
      agentTaskId,
      payload,
    );
  } catch (error) {
    log.warn("agent-task", "update clarify notification failed", {
      agentTaskId,
      status: payload.status,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * On every terminal transition (complete / fail) we stamp the parent
 * GTD task with this run as the latest clarify activity. Any
 * unviewed run — even one that did no field edits — keeps the task
 * in the To-review queue and lights up the row stripe in the list
 * + kanban surfaces, until the user opens the task detail or the
 * agent terminal (both auto-ack via `/tasks/:id/ack-review`).
 *
 * Resolve the parent task first so the synced task UPDATE remains
 * portable to client-local SQLite. The user sync oplog only includes
 * task/project/section data; it cannot replay SQL that references
 * server-only agent_tasks.
 */
async function stampParentTaskForReview(
  db: Db,
  agentTaskId: string,
  touchedAt: string,
): Promise<void> {
  const [agentTask] = await db
    .select({ taskId: schema.agentTasks.taskId })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, agentTaskId))
    .limit(1);
  if (!agentTask?.taskId) return;

  await taskService.stampTaskForAgentReview(
    db,
    agentTask.taskId,
    agentTaskId,
    touchedAt,
  );
}

export interface ListAgentTasksFilters {
  agentId?: string;
  taskId?: string;
  status?: string;
}

// Runs parked in "discussion" are waiting on the USER — pin them ahead
// of everything else, newest first within each group. Shared by every
// list consumer (task run history, /agents/tasks, active-pill map).
const DISCUSSION_FIRST_ORDER = [
  sql`CASE WHEN ${schema.agentTasks.status} = 'discussion' THEN 0 ELSE 1 END`,
  desc(schema.agentTasks.createdAt),
] as const;

export async function listAgentTasks(
  db: Db,
  filters: ListAgentTasksFilters = {},
) {
  const conditions = [];
  if (filters.agentId)
    conditions.push(eq(schema.agentTasks.agentId, filters.agentId));
  if (filters.taskId)
    conditions.push(eq(schema.agentTasks.taskId, filters.taskId));
  if (filters.status)
    conditions.push(eq(schema.agentTasks.status, filters.status));

  const base = db.select().from(schema.agentTasks);
  const scoped =
    conditions.length === 0
      ? base
      : base.where(conditions.length === 1 ? conditions[0] : and(...conditions));
  return scoped.orderBy(...DISCUSSION_FIRST_ORDER);
}
