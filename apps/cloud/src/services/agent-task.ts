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

import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { isTasklessLiaoranRun } from "@liaoran/agent-core";
import * as schema from "../db/user/schema";
import { getAgent } from "./agent";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const sqliteNow = () =>
  new Date().toISOString().slice(0, 19).replace("T", " ");

// Inlined from apps/server/src/lib/task-rules.ts — the cloud rebuild
// hasn't ported task-rules yet; this is the only helper this service
// uses from it.
function parseTaskRelationIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (value): value is string =>
            typeof value === "string" && value.trim().length > 0,
        )
      : [];
  } catch {
    return [];
  }
}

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
        AND at.agent_id NOT IN (
          SELECT agent_id FROM agent_tasks WHERE status = 'running'
        )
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
          OR (
            at.kind = 'gtd-review'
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
 * Tasks with a linked GTD task go back to "pending"; taskless Liaoran
 * runs (see isTasklessLiaoranRun) also go back to pending. Truly orphan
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
    if (!agentTask.taskId && !isTasklessLiaoranRun(agentTask.kind)) {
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
        await db
          .update(schema.tasks)
          .set({ status: "next", updatedAt: sqliteNow() })
          .where(eq(schema.tasks.id, agentTask.taskId));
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

  let recovered = 0;

  for (const task of staleTasks) {
    const [runningAgentTask] = await db
      .select({ id: schema.agentTasks.id })
      .from(schema.agentTasks)
      .where(
        and(
          eq(schema.agentTasks.taskId, task.id),
          eq(schema.agentTasks.status, "running"),
        ),
      )
      .limit(1);

    if (runningAgentTask) continue;

    await db
      .update(schema.tasks)
      .set({ status: "next", updatedAt: sqliteNow() })
      .where(eq(schema.tasks.id, task.id));

    recovered++;
  }

  return recovered;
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
  // Source joined users for userName; per-user D1 has no users table.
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
  const results: Array<{
    id: string;
    name: string;
    description: string | null;
    lastComment: string | null;
    handoffSummary: string | null;
  }> = [];

  for (const depId of ids) {
    const [depTask] = await db
      .select({
        title: schema.tasks.title,
        status: schema.tasks.status,
        description: schema.tasks.description,
        assigneeId: schema.tasks.assigneeId,
      })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, depId))
      .limit(1);

    if (
      !depTask ||
      (depTask.status !== "done" && depTask.status !== "archived")
    )
      continue;

    // Source joined users for userName; cloud's per-user DB has no
    // users table — comment authors are opaque text userIds.
    const [lastComment] = await db
      .select({
        text: schema.comments.text,
        userId: schema.comments.userId,
      })
      .from(schema.comments)
      .where(eq(schema.comments.taskId, depId))
      .orderBy(desc(schema.comments.createdAt))
      .limit(1);

    // TODO(phase-2-port-transcripts): server reads transcripts from
    // disk via loadTranscript + getAgentTranscriptsDir and summarizes
    // with summarizeTranscriptForHandoff. Cloud transcripts live in R2
    // and the summarization helper hasn't been ported yet; defer.
    const handoffSummary: string | null = null;

    results.push({
      id: depId,
      name: depTask.title,
      description: depTask.description,
      lastComment: lastComment
        ? `${lastComment.userId}: ${lastComment.text}`
        : null,
      handoffSummary,
    });
  }

  return results;
}

/**
 * List agent runs that were launched against the given user task via the
 * Ask-AI flow. Liaoran runs point directly at the target task through
 * agent_tasks.task_id and carry kind="gtd-task-triage"; no internal task row is
 * created.
 */
export async function listLiaoranRunsForTask(db: Db, parentTaskId: string) {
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
    .orderBy(asc(schema.tasks.createdAt), asc(schema.tasks.orderNum));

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

/** Mark a task as in_progress if it's currently next/waiting. */
export async function markCardInProgress(
  db: Db,
  taskId: string,
  currentStatus: string,
): Promise<void> {
  if (currentStatus === "next" || currentStatus === "waiting") {
    await db
      .update(schema.tasks)
      .set({ status: "in_progress", updatedAt: sqliteNow() })
      .where(eq(schema.tasks.id, taskId));
  }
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

  await db
    .update(schema.tasks)
    .set({
      status: "done",
      completedAt: now,
      updatedAt: now,
    })
    .where(eq(schema.tasks.id, taskId));

  if (parentCardId) {
    // TODO(phase-2-port-task-workflow): syncParentTaskStatus from
    // ./task-workflow hasn't been ported yet.
    // await syncParentTaskStatus(db, parentCardId);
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

  await db
    .update(schema.tasks)
    .set({ status: "next", updatedAt: sqliteNow() })
    .where(eq(schema.tasks.id, taskId));

  if (parentCardId) {
    // TODO(phase-2-port-task-workflow): syncParentTaskStatus from
    // ./task-workflow hasn't been ported yet.
    // await syncParentTaskStatus(db, parentCardId);
  }

  return true;
}

// ── Inbox Liaoran run helpers ──────────────────────────────

interface ParsedLiaoranSummary {
  touchedTasks: Array<{
    taskId: string;
    fields: string[];
    assigneeChanged?: boolean;
    assignedTo?: string | null;
  }>;
  comments: Array<{ taskId: string; preview: string }>;
  completedAt: string;
}

function parseLiaoranSummary(
  raw: string | null,
): ParsedLiaoranSummary | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ParsedLiaoranSummary;
    if (!parsed || !Array.isArray(parsed.touchedTasks)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface InboxLiaoranRunSummary {
  id: string;
  agentId: string;
  agentName: string;
  kind: string;
  targetTaskId: string | null;
  status: string;
  // Wire-format field for the parsed summary. The DB column is still
  // agent_tasks.liaoran_summary.
  liaoranSummary: ParsedLiaoranSummary | null;
  unreviewedCount: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export async function getLastLiaoranRunByKind(
  db: Db,
  kind: string,
): Promise<InboxLiaoranRunSummary | null> {
  const [run] = await db
    .select({
      id: schema.agentTasks.id,
      agentId: schema.agentTasks.agentId,
      kind: schema.agentTasks.kind,
      taskId: schema.agentTasks.taskId,
      status: schema.agentTasks.status,
      liaoranSummary: schema.agentTasks.liaoranSummary,
      startedAt: schema.agentTasks.startedAt,
      completedAt: schema.agentTasks.completedAt,
      createdAt: schema.agentTasks.createdAt,
    })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.kind, kind))
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(1);
  if (!run) return null;

  // Source queried users WHERE id = run.agentId; cloud uses agents.
  const [agent] = await db
    .select({ name: schema.agents.name })
    .from(schema.agents)
    .where(eq(schema.agents.id, run.agentId));

  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.liaoranLastRunId, run.id),
        or(
          isNull(schema.tasks.liaoranReviewedAt),
          gt(
            schema.tasks.liaoranLastTouchedAt,
            schema.tasks.liaoranReviewedAt,
          ),
        ),
      ),
    );

  return {
    id: run.id,
    agentId: run.agentId,
    agentName: agent?.name ?? "Liaoran",
    kind: run.kind,
    targetTaskId: run.taskId ?? null,
    status: run.status,
    liaoranSummary: parseLiaoranSummary(run.liaoranSummary),
    unreviewedCount: Number(count) || 0,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    createdAt: run.createdAt,
  };
}

export const getLastInboxLiaoranRun = (db: Db, _userId: string) =>
  getLastLiaoranRunByKind(db, "gtd-inbox");
export const getLastReviewLiaoranRun = (db: Db, _userId: string) =>
  getLastLiaoranRunByKind(db, "gtd-review");

export async function listLiaoranRunsForUser(
  db: Db,
  userId: string,
  limit = 50,
): Promise<InboxLiaoranRunSummary[]> {
  const dismissedIds = await db
    .select({ runId: schema.liaoranRunDismissals.runId })
    .from(schema.liaoranRunDismissals)
    .where(eq(schema.liaoranRunDismissals.userId, userId));
  const dismissedSet = new Set(
    dismissedIds.map((d: { runId: string }) => d.runId),
  );

  const runs = await db
    .select()
    .from(schema.agentTasks)
    .where(sql`${schema.agentTasks.kind} LIKE 'gtd-%'`)
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(Math.max(limit, 1) * 2);

  const filtered = runs
    .filter(
      (r: typeof schema.agentTasks.$inferSelect) => !dismissedSet.has(r.id),
    )
    .slice(0, limit);

  const agentIds = Array.from(
    new Set(
      filtered.map((r: typeof schema.agentTasks.$inferSelect) => r.agentId),
    ),
  ) as string[];
  // Source queried users; cloud uses agents.
  const agentRows = agentIds.length
    ? await db
        .select({ id: schema.agents.id, name: schema.agents.name })
        .from(schema.agents)
        .where(
          sql`${schema.agents.id} IN (${sql.join(
            agentIds.map((a) => sql`${a}`),
            sql`, `,
          )})`,
        )
    : [];
  const nameById = new Map(
    (agentRows as Array<{ id: string; name: string }>).map((r) => [
      r.id,
      r.name,
    ]),
  );

  // Single grouped query replacing the prior per-row COUNT(*) loop.
  // Same semantics as countUnreviewedLiaoranTasks but partitioned by run id.
  const runIds = filtered.map(
    (r: typeof schema.agentTasks.$inferSelect) => r.id,
  );
  const countByRunId = new Map<string, number>();
  if (runIds.length > 0) {
    const counts = await db
      .select({
        runId: schema.tasks.liaoranLastRunId,
        count: sql<number>`count(*)`.as("count"),
      })
      .from(schema.tasks)
      .where(
        and(
          inArray(schema.tasks.liaoranLastRunId, runIds),
          or(
            isNull(schema.tasks.liaoranReviewedAt),
            gt(
              schema.tasks.liaoranLastTouchedAt,
              schema.tasks.liaoranReviewedAt,
            ),
          ),
        ),
      )
      .groupBy(schema.tasks.liaoranLastRunId);
    for (const row of counts as Array<{
      runId: string | null;
      count: number;
    }>) {
      if (row.runId) countByRunId.set(row.runId, Number(row.count) || 0);
    }
  }

  return filtered.map((r: typeof schema.agentTasks.$inferSelect) => ({
    id: r.id,
    agentId: r.agentId,
    agentName: nameById.get(r.agentId) ?? "Liaoran",
    kind: r.kind,
    targetTaskId: r.taskId ?? null,
    status: r.status,
    liaoranSummary: parseLiaoranSummary(r.liaoranSummary),
    unreviewedCount: countByRunId.get(r.id) ?? 0,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    createdAt: r.createdAt,
  }));
}

export async function dismissLiaoranRun(
  db: Db,
  userId: string,
  runId: string,
): Promise<void> {
  await db
    .insert(schema.liaoranRunDismissals)
    .values({ userId, runId })
    .onConflictDoNothing();
}

export async function dismissAllLiaoranRunsForUser(
  db: Db,
  userId: string,
): Promise<number> {
  const runs = await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(sql`${schema.agentTasks.kind} LIKE 'gtd-%'`);
  if (runs.length === 0) return 0;
  for (const run of runs) {
    await db
      .insert(schema.liaoranRunDismissals)
      .values({ userId, runId: run.id })
      .onConflictDoNothing();
  }
  return runs.length;
}

export async function countUnreviewedLiaoranTasks(db: Db): Promise<number> {
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)`.as("count") })
    .from(schema.tasks)
    .where(
      and(
        sql`${schema.tasks.liaoranLastRunId} IS NOT NULL`,
        or(
          isNull(schema.tasks.liaoranReviewedAt),
          gt(
            schema.tasks.liaoranLastTouchedAt,
            schema.tasks.liaoranReviewedAt,
          ),
        ),
        isNull(schema.tasks.deletedAt),
      ),
    );
  return Number(count) || 0;
}

export async function ackLiaoranReview(
  db: Db,
  taskId: string,
): Promise<boolean> {
  const [row] = await db
    .update(schema.tasks)
    .set({ liaoranReviewedAt: sqliteNow() })
    .where(eq(schema.tasks.id, taskId))
    .returning();
  if (!row) return false;
  // TODO(phase-2-port-broadcast): server calls broadcastTaskUpdated
  // (../ws/broadcast.js) to push the update over WebSocket so every
  // open view refreshes the row immediately. Cloud's broadcast layer
  // (lib/broadcast.ts → broadcastToUser) needs the userId/namespace
  // bindings that don't thread through this service yet; defer.
  return true;
}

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
  totalInputTokens?: number;
  totalOutputTokens?: number;
  totalCacheReadTokens?: number;
  totalCost?: number;
  turnCount?: number;
  modelId?: string;
}

export async function completeAgentTask(
  db: Db,
  id: string,
  result?: CompleteAgentTaskResult,
) {
  await db
    .update(schema.agentTasks)
    .set({
      status: "completed",
      completedAt: sqliteNow(),
      summary: result?.summary ?? null,
      logs: result?.logs == null ? null : JSON.stringify(result.logs),
      totalInputTokens: result?.totalInputTokens ?? 0,
      totalOutputTokens: result?.totalOutputTokens ?? 0,
      totalCacheReadTokens: result?.totalCacheReadTokens ?? 0,
      totalCost: result?.totalCost ?? 0,
      turnCount: result?.turnCount ?? 0,
      modelId: result?.modelId ?? null,
    })
    .where(eq(schema.agentTasks.id, id));
}

export async function failAgentTask(db: Db, id: string, error: string) {
  await db
    .update(schema.agentTasks)
    .set({
      status: "failed",
      error,
      completedAt: sqliteNow(),
    })
    .where(eq(schema.agentTasks.id, id));
}

export interface ListAgentTasksFilters {
  agentId?: string;
  taskId?: string;
  status?: string;
}

export async function listAgentTasks(
  db: Db,
  filters: ListAgentTasksFilters = {},
) {
  let rows = await db.select().from(schema.agentTasks);
  if (filters.agentId) {
    rows = rows.filter(
      (r: typeof schema.agentTasks.$inferSelect) =>
        r.agentId === filters.agentId,
    );
  }
  if (filters.taskId) {
    rows = rows.filter(
      (r: typeof schema.agentTasks.$inferSelect) => r.taskId === filters.taskId,
    );
  }
  if (filters.status) {
    rows = rows.filter(
      (r: typeof schema.agentTasks.$inferSelect) => r.status === filters.status,
    );
  }
  return rows;
}
