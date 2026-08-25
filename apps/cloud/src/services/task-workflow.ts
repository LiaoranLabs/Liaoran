/**
 * Task workflow service — agent-task queueing, status transitions, and
 * parent/child task synchronization.
 *
 * Cloud rebuild port of apps/server/src/services/task-workflow.ts.
 * Adapted for async drizzle proxy + UserData SQLite (no users table — bots
 * live in the dedicated `agents` table). Pure DB-side workflow service.
 * Run dispatch is the responsibility of the run-driver layer; this
 * module only manages agent_task rows + status transitions.
 */

import {
  and,
  desc,
  eq,
  inArray,
  lt,
  ne,
  notExists,
  or,
} from "drizzle-orm";
import * as schema from "../db/user/schema";
import { agentIsRunnable } from "./agent";
import { updateTask } from "./task";

import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

// ── Inlined from apps/server/src/lib/task-rules.ts ────────
// The old server's workflow-transition validation was never wired into
// the local-first cloud (user edits sync as authoritative rows and
// can't be rejected server-side); its dead port was removed rather
// than left suggesting rules that nothing enforces.

export type WorkflowAgentTaskStatus =
  | "pending"
  | "running"
  | "discussion"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "stopped";

const ACTIVE_TASK_STATUSES: WorkflowAgentTaskStatus[] = ["pending", "running"];
const RUNNING_TASK_STATUS: WorkflowAgentTaskStatus = "running";
const EXECUTION_BLOCKER_PREFIX = "[execution]";

function isExecutionDerivedBlockerReason(
  reason: string | null | undefined,
): boolean {
  return Boolean(reason?.startsWith(`${EXECUTION_BLOCKER_PREFIX} `));
}

function buildExecutionBlockedReason(taskName: string): string {
  return `${EXECUTION_BLOCKER_PREFIX} Blocked by execution task: ${taskName}`;
}

// ── Service ──────────────────────────────────────────────

type ActiveAgentTaskRow = {
  id: string;
  taskId: string | null;
  agentId: string;
  triggerCommentId: string | null;
  status: string;
};

export type QueueAgentTaskFailureReason =
  | "task_not_found"
  | "agent_not_found"
  | "agent_not_bot"
  | "assignee_mismatch"
  | "task_not_discussable"
  | "task_has_active_task"
  | "agent_has_active_task"
  | "work_task_has_execution_children";

export type QueueAgentTaskResult =
  | { ok: true; taskId: string }
  | { ok: false; reason: QueueAgentTaskFailureReason; message: string };

function fail(
  reason: QueueAgentTaskFailureReason,
  message: string,
): QueueAgentTaskResult {
  return { ok: false, reason, message };
}


// Direct chat sessions (kind="chat") are long-lived conversations
// that cycle pending→running→completed across many turns. They must NOT
// count as "the agent is busy" in workflow gates — otherwise an open
// chat would block /ask-ai and other dispatches with 409s. Filter them
// out at the source so every caller of these helpers sees the same
// agent-busy semantics.
/**
 * Superseding run lifecycle: starting a new run on a task closes every
 * PARKED run (discussion / awaiting_approval) that belongs to a
 * different (agent, kind) pair. Parked runs wait on the human; once the
 * human starts something new on the task, the newer run IS the
 * conversation — without this, parked rows accumulate forever (one per
 * agent × kind) and every surface shows a pile of stale "waiting on
 * you" states. The same-pair row is excluded because the queue recycles
 * it into the new run. pending/running rows are untouched — those are
 * genuine conflicts the queue declines on.
 */
async function supersedeParkedRunsForTask(
  db: Db,
  params: { taskId: string; agentId: string; kind: string },
): Promise<void> {
  await db
    .update(schema.agentTasks)
    .set({
      status: "stopped",
      error: "superseded",
      completedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(schema.agentTasks.taskId, params.taskId),
        inArray(schema.agentTasks.status, [
          "discussion",
          "awaiting_approval",
        ]),
        ne(schema.agentTasks.kind, "chat"),
        or(
          ne(schema.agentTasks.agentId, params.agentId),
          ne(schema.agentTasks.kind, params.kind),
        ),
      ),
    );
}

/**
 * Recurrence continuity for agent runs. Scheduled recurring briefs do
 * not ask the model to mutate their control task; after an execution
 * run completes, the scheduler rolls the recurrence server-side:
 * - only recurring tasks with a PAST due (the fired occurrence). A
 *   future due means the agent already rolled it (or the run was an
 *   early manual one — the scheduled occurrence should still fire).
 * - only workable statuses. blocked / waiting / someday / done /
 *   archived mean the agent (or user) deliberately parked or settled
 *   the task — respect that.
 * Returns the updated task row when it rolled (for broadcasting),
 * null otherwise.
 */
export async function rollRecurrenceAfterExecutionRun(
  db: Db,
  params: { taskId: string },
): Promise<Awaited<ReturnType<typeof updateTask>> | null> {
  const [task] = await db
    .select({
      id: schema.tasks.id,
      status: schema.tasks.status,
      dueDate: schema.tasks.dueDate,
      recurrence: schema.tasks.recurrence,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, params.taskId))
    .limit(1);
  if (!task?.recurrence) return null;
  if (!task.dueDate || new Date(task.dueDate).getTime() > Date.now()) {
    return null;
  }
  if (!["inbox", "next", "in_progress"].includes(task.status)) return null;

  // updateTask's recurring bump converts the bookkeeping done-mark into
  // status="next" + advanced dueDate (phase-preserving), which re-arms
  // the reminder → the next scheduled dispatch. Leave this bookkeeping
  // write un-attributed: advancing the schedule is not review work itself.
  return updateTask(db, params.taskId, { status: "done" });
}

export async function listActiveTasksForTask(
  db: Db,
  taskId: string,
): Promise<ActiveAgentTaskRow[]> {
  return db
    .select({
      id: schema.agentTasks.id,
      taskId: schema.agentTasks.taskId,
      agentId: schema.agentTasks.agentId,
      triggerCommentId: schema.agentTasks.triggerCommentId,
      status: schema.agentTasks.status,
    })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.taskId, taskId),
        inArray(schema.agentTasks.status, ACTIVE_TASK_STATUSES),
        ne(schema.agentTasks.kind, "chat"),
      ),
    );
}

export async function listSubTasks(db: Db, parentTaskId: string) {
  return db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.parentTaskId, parentTaskId));
}

export async function hasIncompleteSubTasks(
  db: Db,
  parentTaskId: string,
): Promise<boolean> {
  const children = await listSubTasks(db, parentTaskId);
  return children.some(
    (child: typeof schema.tasks.$inferSelect) =>
      child.status !== "done" && child.status !== "archived",
  );
}

/** `fail(...)` unless the agent exists and is a runnable bot. */
async function requireRunnableAgent(
  db: Db,
  agentId: string,
): Promise<QueueAgentTaskResult | null> {
  const [agent] = await db
    .select({ botConfig: schema.agents.botConfig })
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId))
    .limit(1);
  if (!agent || !agentIsRunnable(agent.botConfig))
    return fail("agent_not_found", `Agent not found: ${agentId}`);
  return null;
}

/** `fail(...)` if the task already has a pending/running agent task. */
async function failIfTaskHasActiveTask(
  db: Db,
  taskId: string,
): Promise<QueueAgentTaskResult | null> {
  const activeTasksForTask = await listActiveTasksForTask(db, taskId);
  if (activeTasksForTask.length === 0) return null;
  const isRunning = activeTasksForTask.some(
    (agentTask) => agentTask.status === RUNNING_TASK_STATUS,
  );
  return fail(
    "task_has_active_task",
    isRunning
      ? "Task already has a running agent task."
      : "Task already has a pending agent task queued.",
  );
}

/** The queue gates shared by queueAgentTaskForTask and its dry-run
 * explain variant. The caller resolves the task row (so a queue call
 * doesn't fetch it twice). */
async function evaluateQueueGates(
  db: Db,
  params: {
    task: { id: string; assigneeId: string | null };
    agentId: string;
  },
): Promise<QueueAgentTaskResult> {
  const agentFailure = await requireRunnableAgent(db, params.agentId);
  if (agentFailure) return agentFailure;

  if (params.task.assigneeId !== params.agentId) {
    return fail(
      "assignee_mismatch",
      "Task can only queue an agent task for its assigned agent.",
    );
  }

  // No status gate. Earlier iterations rejected non-`next/waiting`
  // tasks, then non-terminal-only — both forced friction (triage
  // inbox first; re-open done first). The user-facing reality is
  // "if I comment on this, the agent should look at it," so done
  // and archived tasks dispatch too. The agent inspects the task
  // via task_view (which surfaces status) and decides whether
  // there's anything to do. We also drop the blockedBy-deps gate:
  // an explicit dispatch on a task with open dependencies is the
  // user's call (the deps are visible in the task detail).

  const activeFailure = await failIfTaskHasActiveTask(db, params.task.id);
  if (activeFailure) return activeFailure;

  if (await hasIncompleteSubTasks(db, params.task.id)) {
    return fail(
      "work_task_has_execution_children",
      "Tasks with unfinished sub-tasks cannot queue agent tasks.",
    );
  }

  return { ok: true, taskId: "" };
}

export async function queueAgentTaskForTask(
  db: Db,
  params: {
    taskId: string;
    agentId: string;
    triggerCommentId?: string | null;
    resumeFromTaskId?: string | null;
    /** Exact discussion row to continue after its user replies. */
    resumeAgentTaskId?: string | null;
    /** startedAt generation token for the selected discussion turn. */
    resumeAgentTaskStartedAt?: string | null;
  },
): Promise<QueueAgentTaskResult> {
  const kind = "task";
  // The task row and the parked-row verification are independent reads.
  const [taskRows, parkedRows] = await Promise.all([
    db
      .select({ id: schema.tasks.id, assigneeId: schema.tasks.assigneeId })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, params.taskId))
      .limit(1),
    params.resumeAgentTaskId
      ? db
          .select({
            id: schema.agentTasks.id,
            taskId: schema.agentTasks.taskId,
            agentId: schema.agentTasks.agentId,
            kind: schema.agentTasks.kind,
            status: schema.agentTasks.status,
            startedAt: schema.agentTasks.startedAt,
          })
          .from(schema.agentTasks)
          .where(eq(schema.agentTasks.id, params.resumeAgentTaskId))
          .limit(1)
      : Promise.resolve([]),
  ]);
  const [task] = taskRows;
  if (!task) return fail("task_not_found", `Task not found: ${params.taskId}`);

  let parkedContinuationId: string | null = null;
  if (params.resumeAgentTaskId) {
    const [parked] = parkedRows;
    if (
      !params.triggerCommentId ||
      !params.resumeAgentTaskStartedAt ||
      !parked ||
      parked.taskId !== params.taskId ||
      parked.agentId !== params.agentId ||
      parked.kind !== kind ||
      parked.status !== "discussion" ||
      parked.startedAt !== params.resumeAgentTaskStartedAt
    ) {
      return fail(
        "task_not_discussable",
        "Agent task is not waiting for a reply on this task.",
      );
    }
    parkedContinuationId = parked.id;
  }

  // Sweep stale pending agent-tasks for this task — any pending agent-task
  // whose agent is no longer the task's assignee can never be claimed
  // (claim requires agent_id = task.assignee_id), so it would
  // otherwise block the queue forever.
  if (task.assigneeId) {
    await db
      .update(schema.agentTasks)
      .set({
        status: "failed",
        error: "Stale: task assignee changed",
        completedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(schema.agentTasks.taskId, params.taskId),
          eq(schema.agentTasks.status, "pending"),
          ne(schema.agentTasks.agentId, task.assigneeId),
        ),
      );
  }

  const now = new Date().toISOString();
  // One reset shape for both "resume the parked row" and "recycle a
  // terminal row" below. resumeFromTaskId was for cross-row transcript
  // replay — same-row reuse makes it dead weight; clear it so a future
  // run-driver doesn't double-replay.
  const pendingReset = {
    status: "pending",
    triggerCommentId: params.triggerCommentId ?? null,
    resumeFromTaskId: null,
    startedAt: now,
    completedAt: null,
    error: null,
  } as const;

  if (parkedContinuationId) {
    // The resume path needs only the runnable-agent gate: the assignee
    // and sub-task gates deliberately don't apply to a continuation,
    // and the active-run check lives in the guarded UPDATE below —
    // it's re-run only to classify a miss.
    const agentFailure = await requireRunnableAgent(db, params.agentId);
    if (agentFailure) return agentFailure;

    const conflictingActiveRun = db
      .select({ id: schema.agentTasks.id })
      .from(schema.agentTasks)
      .where(
        and(
          eq(schema.agentTasks.taskId, params.taskId),
          inArray(schema.agentTasks.status, ACTIVE_TASK_STATUSES),
          ne(schema.agentTasks.id, parkedContinuationId),
        ),
      );
    const [resumed] = await db
      .update(schema.agentTasks)
      .set(pendingReset)
      .where(
        and(
          eq(schema.agentTasks.id, parkedContinuationId),
          eq(schema.agentTasks.status, "discussion"),
          eq(
            schema.agentTasks.startedAt,
            params.resumeAgentTaskStartedAt ?? "",
          ),
          notExists(conflictingActiveRun),
        ),
      )
      .returning({ id: schema.agentTasks.id });
    if (!resumed) {
      return (
        (await failIfTaskHasActiveTask(db, params.taskId)) ??
        fail(
          "task_not_discussable",
          "Agent task is no longer waiting for a reply.",
        )
      );
    }
    return { ok: true, taskId: resumed.id };
  }

  const evaluation = await evaluateQueueGates(db, {
    task,
    agentId: params.agentId,
  });
  if (!evaluation.ok) return evaluation;

  await supersedeParkedRunsForTask(db, {
    taskId: params.taskId,
    agentId: params.agentId,
    kind,
  });

  // Reuse policy: if this (task, agent) pair has run before, recycle
  // the existing agent_task row instead of inserting a fresh one. The
  // per-agent_task DO (sqlite + R2 spill, keyed by row id) is preserved
  // — the next turn picks up with the prior transcript already in
  // memory, no `resumeFromTaskId` replay needed.
  //
  // Active rows can't reach here: `evaluateQueueGates` above would
  // have failed with `task_has_active_task`. So any existing row
  // is in a terminal state (completed / failed) and safe to reset.
  const [existing] = await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.taskId, params.taskId),
        eq(schema.agentTasks.agentId, params.agentId),
        eq(schema.agentTasks.kind, kind),
      ),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(1);

  if (existing) {
    await db
      .update(schema.agentTasks)
      .set(pendingReset)
      .where(eq(schema.agentTasks.id, existing.id));
    return { ok: true, taskId: existing.id };
  }

  const [agentTask] = await db
    .insert(schema.agentTasks)
    .values({
      id: crypto.randomUUID(),
      agentId: params.agentId,
      taskId: params.taskId,
      kind,
      status: "pending",
      triggerCommentId: params.triggerCommentId ?? null,
      resumeFromTaskId: params.resumeFromTaskId ?? null,
      createdAt: now,
    })
    .returning({ id: schema.agentTasks.id });

  if (!agentTask) {
    return fail("task_not_found", "Failed to create agent task.");
  }
  // Dispatch is handled by the run-driver layer (rewriting).
  return { ok: true, taskId: agentTask.id };
}

export async function abortActiveTasksForTask(
  db: Db,
  params: {
    taskId: string;
    error: string;
    /** "stopped" = deliberate user stop (neutral, no error text on the
     * row); "failed" (default) = abnormal termination. */
    outcome?: "stopped" | "failed";
  },
): Promise<ActiveAgentTaskRow[]> {
  const activeTasks = await listActiveTasksForTask(db, params.taskId);
  if (activeTasks.length === 0) return [];

  // Source called stopRunningTask from ../ai/agents/runner.js to stop
  // the in-process Node agent runner. Cloud runs agents inside sandbox
  // Durable Objects; in-flight cancellation is handled at the route
  // layer via the sandbox API. Pure DB-side abort here.

  const stopped = params.outcome === "stopped";
  await db
    .update(schema.agentTasks)
    .set({
      status: stopped ? "stopped" : "failed",
      error: stopped ? null : params.error,
      completedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(schema.agentTasks.taskId, params.taskId),
        inArray(schema.agentTasks.status, ACTIVE_TASK_STATUSES),
      ),
    );

  return activeTasks;
}
