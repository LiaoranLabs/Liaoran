/**
 * Task workflow service — agent-task queueing, status transitions, and
 * parent/child task synchronization.
 *
 * Cloud rebuild port of apps/server/src/services/task-workflow.ts.
 * Adapted for drizzle-d1 (async) + per-user D1 (no users table — bots
 * live in the dedicated `agents` table). Pure DB-side workflow service.
 * Run dispatch is the responsibility of the run-driver layer; this
 * module only manages agent_task rows + status transitions.
 */

import { and, desc, eq, inArray, lt, ne } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

const sqliteNow = () => new Date().toISOString();

// ── Inlined from apps/server/src/lib/task-rules.ts ────────
// task-rules hasn't been ported yet; inlining only the helpers this
// service touches matches the pattern used in services/agent-task.ts.

export type WorkflowTaskStatus =
  | "inbox"
  | "next"
  | "waiting"
  | "in_progress"
  | "blocked"
  | "someday"
  | "reference"
  | "done"
  | "archived";

export type WorkflowAgentTaskStatus =
  | "pending"
  | "running"
  | "discussion"
  | "completed"
  | "failed";

const ACTIVE_TASK_STATUSES: WorkflowAgentTaskStatus[] = ["pending", "running"];
const RUNNING_TASK_STATUS: WorkflowAgentTaskStatus = "running";
const EXECUTION_BLOCKER_PREFIX = "[execution]";

const ALLOWED_TASK_TRANSITIONS: Record<
  WorkflowTaskStatus,
  WorkflowTaskStatus[]
> = {
  inbox: [
    "next",
    "waiting",
    "in_progress",
    "blocked",
    "someday",
    "reference",
    "done",
    "archived",
  ],
  next: [
    "inbox",
    "waiting",
    "in_progress",
    "blocked",
    "someday",
    "reference",
    "done",
    "archived",
  ],
  waiting: [
    "inbox",
    "next",
    "in_progress",
    "blocked",
    "someday",
    "reference",
    "done",
    "archived",
  ],
  in_progress: [
    "inbox",
    "next",
    "waiting",
    "blocked",
    "someday",
    "reference",
    "done",
    "archived",
  ],
  blocked: [
    "inbox",
    "next",
    "waiting",
    "in_progress",
    "someday",
    "reference",
    "done",
    "archived",
  ],
  someday: [
    "inbox",
    "next",
    "waiting",
    "in_progress",
    "blocked",
    "reference",
    "done",
    "archived",
  ],
  reference: [
    "inbox",
    "next",
    "waiting",
    "in_progress",
    "blocked",
    "someday",
    "done",
    "archived",
  ],
  done: [
    "inbox",
    "next",
    "waiting",
    "in_progress",
    "blocked",
    "someday",
    "reference",
    "archived",
  ],
  archived: [
    "inbox",
    "next",
    "waiting",
    "in_progress",
    "blocked",
    "someday",
    "reference",
    "done",
  ],
};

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

function canTransitionTaskStatus(
  current: WorkflowTaskStatus,
  next: WorkflowTaskStatus,
): boolean {
  return current === next || ALLOWED_TASK_TRANSITIONS[current].includes(next);
}

function assertAllowedTaskTransition(
  current: WorkflowTaskStatus,
  next: WorkflowTaskStatus,
): void {
  if (!canTransitionTaskStatus(current, next)) {
    throw new Error(`Invalid task status transition: ${current} -> ${next}`);
  }
}

interface TaskRuleInput {
  currentStatus: WorkflowTaskStatus;
  nextStatus: WorkflowTaskStatus;
  currentActorId?: string | null;
  currentActorIsBot?: boolean;
  currentAssigneeId: string | null;
  nextAssigneeId: string | null;
  nextAssigneeIsBot: boolean;
  nextBlockedByIds: string[];
  nextBlockerReason: string | null;
  nextDescription: string | null;
  hasActiveTasksForCard: boolean;
  hasRunningTaskForCard: boolean;
  activeTaskAgentIds: string[];
}

function validateTaskRuleInput(input: TaskRuleInput): void {
  const assigneeChanged = input.currentAssigneeId !== input.nextAssigneeId;
  const enforceWorkflowRules = input.currentActorIsBot !== false;

  if (enforceWorkflowRules) {
    assertAllowedTaskTransition(input.currentStatus, input.nextStatus);
  }

  if (enforceWorkflowRules && input.nextStatus === "in_progress") {
    if (!input.nextAssigneeId) {
      throw new Error("Task cannot enter in_progress without an assignee.");
    }

    if (input.nextAssigneeIsBot) {
      if (!input.hasRunningTaskForCard) {
        throw new Error(
          "Agent-owned tasks can only enter in_progress when their agent task is running.",
        );
      }
      if (
        input.activeTaskAgentIds.length !== 1 ||
        !input.activeTaskAgentIds.includes(input.nextAssigneeId)
      ) {
        throw new Error(
          "in_progress task must be backed by the assigned agent's running task.",
        );
      }
    } else if (
      input.hasActiveTasksForCard &&
      input.currentStatus !== "waiting"
    ) {
      throw new Error(
        "Human-owned in_progress tasks cannot keep agent tasks active.",
      );
    }
  }

  if (
    enforceWorkflowRules &&
    input.nextStatus === "blocked" &&
    !input.nextBlockerReason?.trim()
  ) {
    throw new Error("blockerReason is required when moving a task to blocked.");
  }

  if (enforceWorkflowRules && input.nextStatus === "done") {
    const assignedBotCompletingOwnTask =
      input.nextAssigneeIsBot &&
      !!input.currentActorId &&
      input.currentActorId === input.nextAssigneeId &&
      input.activeTaskAgentIds.length === 1 &&
      input.activeTaskAgentIds[0] === input.nextAssigneeId;

    if (input.hasActiveTasksForCard && !assignedBotCompletingOwnTask) {
      throw new Error(
        "Task cannot enter done while agent tasks are still active.",
      );
    }
  }

  if (enforceWorkflowRules && assigneeChanged && input.hasActiveTasksForCard) {
    throw new Error(
      "Cannot change assignee while the task has an active agent task.",
    );
  }

  if (
    enforceWorkflowRules &&
    input.hasActiveTasksForCard &&
    input.nextAssigneeIsBot &&
    input.activeTaskAgentIds.some((agentId) => agentId !== input.nextAssigneeId)
  ) {
    throw new Error("Active agent task must match the task's assigned agent.");
  }
}

function validateTaskHierarchy(params: {
  parentTaskId: string | null;
}): void {
  void params;
}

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
  status: string;
};

export type QueueAgentTaskFailureReason =
  | "task_not_found"
  | "agent_not_found"
  | "agent_not_bot"
  | "assignee_mismatch"
  | "task_not_ready"
  | "task_not_discussable"
  | "task_blocked"
  | "task_has_active_task"
  | "agent_has_active_task"
  | "work_task_has_execution_children";

export type QueueAgentTaskResult =
  | { ok: true; taskId: string }
  | { ok: false; reason: QueueAgentTaskFailureReason; message: string };

export type ClarifyKind = "gtd-inbox" | "gtd-task-triage" | "gtd-review";

// Direct chat sessions (kind="agent-chat") are long-lived conversations
// that cycle pending→running→completed across many turns. They must NOT
// count as "the agent is busy" in workflow gates — otherwise an open
// chat would block /ask-ai and other dispatches with 409s. Filter them
// out at the source so every caller of these helpers sees the same
// agent-busy semantics.
export async function listActiveTasksForTask(
  db: Db,
  taskId: string,
): Promise<ActiveAgentTaskRow[]> {
  return db
    .select({
      id: schema.agentTasks.id,
      taskId: schema.agentTasks.taskId,
      agentId: schema.agentTasks.agentId,
      status: schema.agentTasks.status,
    })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.taskId, taskId),
        inArray(schema.agentTasks.status, ACTIVE_TASK_STATUSES),
        ne(schema.agentTasks.kind, "agent-chat"),
      ),
    );
}

export async function listActiveTasksForAgent(
  db: Db,
  agentId: string,
): Promise<ActiveAgentTaskRow[]> {
  return db
    .select({
      id: schema.agentTasks.id,
      taskId: schema.agentTasks.taskId,
      agentId: schema.agentTasks.agentId,
      status: schema.agentTasks.status,
    })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.agentId, agentId),
        inArray(schema.agentTasks.status, ACTIVE_TASK_STATUSES),
        ne(schema.agentTasks.kind, "agent-chat"),
      ),
    );
}

export async function getRunningTaskForTask(
  db: Db,
  taskId: string,
): Promise<ActiveAgentTaskRow | null> {
  const [agentTask] = await db
    .select({
      id: schema.agentTasks.id,
      taskId: schema.agentTasks.taskId,
      agentId: schema.agentTasks.agentId,
      status: schema.agentTasks.status,
    })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.taskId, taskId),
        eq(schema.agentTasks.status, RUNNING_TASK_STATUS),
      ),
    )
    .limit(1);

  return agentTask ?? null;
}

export async function validateTaskWorkflowChange(
  db: Db,
  params: {
    taskId: string;
    currentActorId?: string | null;
    currentActorIsBot?: boolean;
    currentStatus: WorkflowTaskStatus;
    currentAssigneeId: string | null;
    nextStatus: WorkflowTaskStatus;
    nextParentTaskId: string | null;
    nextAssigneeId: string | null;
    nextBlockedByRaw: string | null;
    nextBlockerReason: string | null;
    nextDescription: string | null;
  },
): Promise<{
  nextAssigneeIsBot: boolean;
  activeTasksForTask: ActiveAgentTaskRow[];
}> {
  const activeTasksForTask = await listActiveTasksForTask(db, params.taskId);
  const runningTaskForTask = activeTasksForTask.find(
    (agentTask) => agentTask.status === RUNNING_TASK_STATUS,
  );

  // Source joined `users WHERE id = ? AND isBot = 1`. Cloud's per-user
  // DB has no users table — agents are the only bots and live in the
  // dedicated `agents` table; presence in that table = isBot.
  let nextAssigneeIsBot = false;
  if (params.nextAssigneeId) {
    const [assignee] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.id, params.nextAssigneeId))
      .limit(1);
    nextAssigneeIsBot = Boolean(assignee);
  }

  validateTaskHierarchy({
    parentTaskId: params.nextParentTaskId,
  });

  validateTaskRuleInput({
    currentStatus: params.currentStatus,
    nextStatus: params.nextStatus,
    currentActorId: params.currentActorId,
    currentActorIsBot: params.currentActorIsBot,
    currentAssigneeId: params.currentAssigneeId,
    nextAssigneeId: params.nextAssigneeId,
    nextAssigneeIsBot,
    nextBlockedByIds: parseTaskRelationIds(params.nextBlockedByRaw),
    nextBlockerReason: params.nextBlockerReason,
    nextDescription: params.nextDescription,
    hasActiveTasksForCard: activeTasksForTask.length > 0,
    hasRunningTaskForCard: Boolean(runningTaskForTask),
    activeTaskAgentIds: activeTasksForTask.map(
      (agentTask) => agentTask.agentId,
    ),
  });

  return { nextAssigneeIsBot, activeTasksForTask };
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

export async function queueAgentTaskForTask(
  db: Db,
  params: {
    taskId: string;
    agentId: string;
    triggerCommentId?: string | null;
    resumeFromTaskId?: string | null;
  },
): Promise<QueueAgentTaskResult> {
  const fail = (
    reason: QueueAgentTaskFailureReason,
    message: string,
  ): QueueAgentTaskResult => {
    return { ok: false, reason, message };
  };

  const [task] = await db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, params.taskId))
    .limit(1);
  if (!task) return fail("task_not_found", `Task not found: ${params.taskId}`);

  // Sweep stale pending agent-tasks for this task — any pending agent-task
  // whose agent is no longer the task's assignee can never be claimed
  // (claimNextTask requires agent_id = task.assignee_id), so it would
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

  const evaluation = await explainQueueAgentTaskForTask(db, {
    taskId: params.taskId,
    agentId: params.agentId,
  });
  if (!evaluation.ok) return evaluation;

  // Chain to the most recent completed agent-task on this task by this agent
  // so the runner replays its transcript as prior context. Same task + same
  // agent only — cross-task context is handled via dependency handoff.
  const [priorTask] = await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.taskId, params.taskId),
        eq(schema.agentTasks.agentId, params.agentId),
        eq(schema.agentTasks.kind, "execution"),
        eq(schema.agentTasks.status, "completed"),
      ),
    )
    .orderBy(desc(schema.agentTasks.completedAt))
    .limit(1);

  const [agentTask] = await db
    .insert(schema.agentTasks)
    .values({
      id: crypto.randomUUID(),
      agentId: params.agentId,
      taskId: params.taskId,
      status: "pending",
      triggerCommentId: params.triggerCommentId ?? null,
      resumeFromTaskId: params.resumeFromTaskId ?? priorTask?.id ?? null,
      createdAt: new Date().toISOString(),
    })
    .returning({ id: schema.agentTasks.id });

  if (!agentTask) {
    return fail("task_not_found", "Failed to create agent task.");
  }

  // Dispatch is handled by the run-driver layer (rewriting).
  return { ok: true, taskId: agentTask.id };
}

export async function queueClarify(
  db: Db,
  params: {
    agentId: string;
    kind: ClarifyKind;
    targetTaskId?: string | null;
    triggerCommentId?: string | null;
    resumeFromTaskId?: string | null;
  },
): Promise<QueueAgentTaskResult> {
  const fail = (
    reason: QueueAgentTaskFailureReason,
    message: string,
  ): QueueAgentTaskResult => ({ ok: false, reason, message });

  // Source queried `users WHERE id = ? AND isBot = 1`. Cloud uses
  // `agents` (implicit isBot).
  const [agent] = await db
    .select({ id: schema.agents.id, name: schema.agents.name })
    .from(schema.agents)
    .where(eq(schema.agents.id, params.agentId))
    .limit(1);
  if (!agent)
    return fail("agent_not_found", `Agent not found: ${params.agentId}`);

  if (params.kind === "gtd-task-triage") {
    if (!params.targetTaskId)
      return fail("task_not_found", "Target task is required.");
    const [task] = await db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, params.targetTaskId))
      .limit(1);
    if (!task)
      return fail(
        "task_not_found",
        `Task not found: ${params.targetTaskId}`,
      );

    const activeTasksForTask = await listActiveTasksForTask(
      db,
      params.targetTaskId,
    );
    if (activeTasksForTask.length > 0) {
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
  }

  const activeTasksForAgent = await listActiveTasksForAgent(db, params.agentId);
  if (activeTasksForAgent.length > 0) {
    const agentLabel = agent.name || params.agentId;
    return fail(
      "agent_has_active_task",
      `Agent ${agentLabel} already has an active task.`,
    );
  }

  const [agentTask] = await db
    .insert(schema.agentTasks)
    .values({
      id: crypto.randomUUID(),
      agentId: params.agentId,
      taskId: params.targetTaskId ?? null,
      kind: params.kind,
      status: "pending",
      triggerCommentId: params.triggerCommentId ?? null,
      resumeFromTaskId: params.resumeFromTaskId ?? null,
      createdAt: new Date().toISOString(),
    })
    .returning({ id: schema.agentTasks.id });

  if (!agentTask) {
    return fail("task_not_found", "Failed to create agent task.");
  }

  // Dispatch is handled by the run-driver layer (rewriting).
  return { ok: true, taskId: agentTask.id };
}

export async function requeueAgentTaskForChat(
  db: Db,
  params: {
    agentTaskId: string;
    triggerCommentId?: string | null;
  },
): Promise<QueueAgentTaskResult> {
  const fail = (
    reason: QueueAgentTaskFailureReason,
    message: string,
  ): QueueAgentTaskResult => ({ ok: false, reason, message });

  const [existingTask] = await db
    .select({
      id: schema.agentTasks.id,
      agentId: schema.agentTasks.agentId,
      taskId: schema.agentTasks.taskId,
      kind: schema.agentTasks.kind,
      status: schema.agentTasks.status,
    })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, params.agentTaskId))
    .limit(1);
  if (!existingTask)
    return fail(
      "task_not_found",
      `Agent task not found: ${params.agentTaskId}`,
    );
  if (
    existingTask.status === "pending" ||
    existingTask.status === RUNNING_TASK_STATUS
  ) {
    return fail("task_has_active_task", "This activity is already active.");
  }
  if (!existingTask.taskId) {
    return fail("task_not_found", "This activity is not attached to a task.");
  }

  // Source queried users; cloud uses agents.
  const [agent] = await db
    .select({ id: schema.agents.id, name: schema.agents.name })
    .from(schema.agents)
    .where(eq(schema.agents.id, existingTask.agentId))
    .limit(1);
  if (!agent)
    return fail("agent_not_found", `Agent not found: ${existingTask.agentId}`);

  const [task] = await db
    .select({ id: schema.tasks.id, deletedAt: schema.tasks.deletedAt })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, existingTask.taskId))
    .limit(1);
  if (!task || task.deletedAt)
    return fail("task_not_found", `Task not found: ${existingTask.taskId}`);

  const activeTasksForTask = await listActiveTasksForTask(
    db,
    existingTask.taskId,
  );
  if (activeTasksForTask.length > 0) {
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

  const activeTasksForAgent = await listActiveTasksForAgent(
    db,
    existingTask.agentId,
  );
  if (activeTasksForAgent.length > 0) {
    const agentLabel = agent.name || existingTask.agentId;
    return fail(
      "agent_has_active_task",
      `Agent ${agentLabel} already has an active task.`,
    );
  }

  const nextKind =
    existingTask.kind === "gtd-task-triage" ? "gtd-task-triage" : "chat";
  const now = new Date().toISOString();
  const [agentTask] = await db
    .update(schema.agentTasks)
    .set({
      kind: nextKind,
      status: "pending",
      triggerCommentId: params.triggerCommentId ?? null,
      resumeFromTaskId: existingTask.id,
      startedAt: now,
      completedAt: null,
      error: null,
    })
    .where(eq(schema.agentTasks.id, existingTask.id))
    .returning({ id: schema.agentTasks.id });

  if (!agentTask) {
    return fail("task_not_found", "Failed to requeue agent task.");
  }

  // Dispatch is handled by the run-driver layer (rewriting).
  return { ok: true, taskId: agentTask.id };
}

export async function explainQueueAgentTaskForTask(
  db: Db,
  params: {
    taskId: string;
    agentId: string;
  },
): Promise<QueueAgentTaskResult> {
  const fail = (
    reason: QueueAgentTaskFailureReason,
    message: string,
  ): QueueAgentTaskResult => ({ ok: false, reason, message });

  const [task] = await db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, params.taskId))
    .limit(1);
  if (!task) return fail("task_not_found", `Task not found: ${params.taskId}`);

  // Source queried users; cloud uses agents (implicit isBot).
  const [agent] = await db
    .select({ id: schema.agents.id, name: schema.agents.name })
    .from(schema.agents)
    .where(eq(schema.agents.id, params.agentId))
    .limit(1);
  if (!agent) {
    return fail("agent_not_found", `Agent not found: ${params.agentId}`);
  }
  const agentLabel = agent.name || params.agentId;

  if (task.assigneeId !== params.agentId) {
    return fail(
      "assignee_mismatch",
      "Task can only queue an agent task for its assigned agent.",
    );
  }

  if (task.status !== "next" && task.status !== "waiting") {
    return fail(
      task.status === "blocked" ? "task_blocked" : "task_not_ready",
      "Only next or waiting tasks can queue agent tasks.",
    );
  }

  if (
    task.status !== "waiting" &&
    parseTaskRelationIds(task.blockedBy).length > 0
  ) {
    return fail(
      "task_blocked",
      "Tasks with blockedBy dependencies cannot queue agent tasks until dependencies clear.",
    );
  }

  const activeTasksForTask = await listActiveTasksForTask(db, params.taskId);
  if (activeTasksForTask.length > 0) {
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

  const activeTasksForAgent = await listActiveTasksForAgent(db, params.agentId);
  if (activeTasksForAgent.length > 0) {
    return fail(
      "agent_has_active_task",
      `Agent ${agentLabel} already has an active task.`,
    );
  }

  if (await hasIncompleteSubTasks(db, task.id)) {
    return fail(
      "work_task_has_execution_children",
      "Tasks with unfinished sub-tasks cannot queue agent tasks.",
    );
  }

  return { ok: true, taskId: "" };
}

export async function abortActiveTasksForTask(
  db: Db,
  params: {
    taskId: string;
    error: string;
  },
): Promise<ActiveAgentTaskRow[]> {
  const activeTasks = await listActiveTasksForTask(db, params.taskId);
  if (activeTasks.length === 0) return [];

  // Source called stopRunningTask from ../ai/agents/runner.js to stop
  // the in-process Node agent runner. Cloud runs agents inside sandbox
  // Durable Objects; in-flight cancellation is handled at the route
  // layer via the sandbox API. Pure DB-side abort here.

  await db
    .update(schema.agentTasks)
    .set({
      status: "failed",
      error: params.error,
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

/**
 * Mark any pending agent_tasks older than `maxAgeMs` as failed. Rescues rows
 * orphaned by server restarts, agent re-assignment races, or eviction bugs so
 * they don't linger in the UI as "queued" forever.
 */
export async function expirePendingTasksOlderThan(
  db: Db,
  maxAgeMs: number,
): Promise<number> {
  const cutoffIso = new Date(Date.now() - maxAgeMs).toISOString();
  const expired = await db
    .update(schema.agentTasks)
    .set({
      status: "failed",
      error: `Pending task expired (stuck > ${Math.round(maxAgeMs / 60_000)} min)`,
      completedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(schema.agentTasks.status, "pending"),
        lt(schema.agentTasks.createdAt, cutoffIso),
      ),
    )
    .returning({ id: schema.agentTasks.id });
  return expired.length;
}

export async function syncParentTaskStatus(
  db: Db,
  parentTaskId: string,
): Promise<void> {
  const [parent] = await db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.id, parentTaskId))
    .limit(1);
  if (!parent || parent.status === "done" || parent.status === "archived") {
    return;
  }

  const children = await listSubTasks(db, parentTaskId);
  if (children.length === 0) return;

  const blockedChild = children.find(
    (child: typeof schema.tasks.$inferSelect) => child.status === "blocked",
  );
  if (blockedChild) {
    const blockerReason = buildExecutionBlockedReason(blockedChild.title);
    await db
      .update(schema.tasks)
      .set({
        status: "blocked",
        blockerReason,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.tasks.id, parentTaskId));
    return;
  }

  const hasActiveChildren = children.some(
    (child: typeof schema.tasks.$inferSelect) =>
      child.status === "next" || child.status === "in_progress",
  );
  if (hasActiveChildren) {
    await db
      .update(schema.tasks)
      .set({
        status: "in_progress",
        blockerReason: isExecutionDerivedBlockerReason(parent.blockerReason)
          ? null
          : parent.blockerReason,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.tasks.id, parentTaskId));
    return;
  }

  const allChildrenClosed = children.every(
    (child: typeof schema.tasks.$inferSelect) =>
      child.status === "done" || child.status === "archived",
  );
  if (allChildrenClosed) {
    await db
      .update(schema.tasks)
      .set({
        status: "next",
        blockerReason: isExecutionDerivedBlockerReason(parent.blockerReason)
          ? null
          : parent.blockerReason,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.tasks.id, parentTaskId));
  }
}

// sqliteNow is exported only for parity with other cloud services that
// share the helper; not currently used by external callers but kept to
// match the file-level convention.
void sqliteNow;
