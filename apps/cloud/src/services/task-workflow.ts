import { getTaskReminderTriggerAt } from "@liaoran/shared";
import { and, desc, eq, inArray, isNull, ne, notExists, notInArray, or } from "drizzle-orm";
import * as schema from "../db/schema/tenant";
import { agentIsRunnable } from "./agent";
import { updateTask } from "./task";
import { TASK_OWNER_CANCELLATION_REASONS } from "./task-owner-handoff";

import { type TenantDb as Db } from "../db";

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
        isNull(schema.agentTasks.deletedAt),
        inArray(schema.agentTasks.status, ["discussion", "awaiting_approval"]),
        ne(schema.agentTasks.kind, "chat"),
        or(
          ne(schema.agentTasks.agentId, params.agentId),
          ne(schema.agentTasks.kind, params.kind),
        ),
      ),
    );
}

export async function rollRecurrenceAfterExecutionRun(
  db: Db,
  params: { taskId: string; agentId?: string },
): Promise<Awaited<ReturnType<typeof updateTask>> | null> {
  const [task] = await db
    .select({
      id: schema.tasks.id,
      status: schema.tasks.status,
      dueDate: schema.tasks.dueDate,
      time: schema.tasks.time,
      timezone: schema.tasks.timezone,
      recurrence: schema.tasks.recurrence,
      assigneeId: schema.tasks.assigneeId,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, params.taskId))
    .limit(1);
  if (!task?.recurrence) return null;
  if (params.agentId && task.assigneeId !== params.agentId) return null;
  if (
    !task.dueDate ||
    getTaskReminderTriggerAt(new Date(task.dueDate), task).getTime() >
      Date.now()
  ) {
    return null;
  }
  if (!["inbox", "next", "in_progress"].includes(task.status)) return null;

  return updateTask(db, params.taskId, { status: "done" }, {
    expectedAssigneeId: params.agentId,
  });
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
        isNull(schema.agentTasks.deletedAt),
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

async function evaluateQueueGates(
  db: Db,
  params: {
    task: { id: string; assigneeId: string | null };
    agentId: string;
    triggerCommentId: string | null;
  },
): Promise<QueueAgentTaskResult> {
  const agentFailure = await requireRunnableAgent(db, params.agentId);
  if (agentFailure) return agentFailure;

  if (params.task.assigneeId !== params.agentId && !params.triggerCommentId) {
    return fail(
      "assignee_mismatch",
      "Task can only queue an agent task for its assigned agent.",
    );
  }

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

export function queueAgentTaskForTask(
  db: Db,
  params: Parameters<typeof claimAgentTaskForTask>[1],
): Promise<QueueAgentTaskResult> {
  return db.sqlTransaction(() => claimAgentTaskForTask(db, params));
}

async function claimAgentTaskForTask(
  db: Db,
  params: {
    taskId: string;
    agentId: string;
    triggerCommentId?: string | null;
    resumeFromTaskId?: string | null;

    resumeAgentTaskId?: string | null;

    resumeAgentTaskStartedAt?: string | null;
  },
): Promise<QueueAgentTaskResult> {
  const kind = "task";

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
          .where(
            and(
              eq(schema.agentTasks.id, params.resumeAgentTaskId),
              isNull(schema.agentTasks.deletedAt),
            ),
          )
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
          isNull(schema.agentTasks.deletedAt),
          eq(schema.agentTasks.status, "pending"),
          ne(schema.agentTasks.agentId, task.assigneeId),
        ),
      );
  }

  const now = new Date().toISOString();

  const pendingReset = {
    status: "pending",
    triggerCommentId: params.triggerCommentId ?? null,
    resumeFromTaskId: null,
    startedAt: now,
    completedAt: null,
    error: null,
  } as const;

  if (parkedContinuationId) {
    const agentFailure = await requireRunnableAgent(db, params.agentId);
    if (agentFailure) return agentFailure;

    const conflictingActiveRun = db
      .select({ id: schema.agentTasks.id })
      .from(schema.agentTasks)
      .where(
        and(
          eq(schema.agentTasks.taskId, params.taskId),
          isNull(schema.agentTasks.deletedAt),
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
          isNull(schema.agentTasks.deletedAt),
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
    triggerCommentId: params.triggerCommentId ?? null,
  });
  if (!evaluation.ok) return evaluation;

  await supersedeParkedRunsForTask(db, {
    taskId: params.taskId,
    agentId: params.agentId,
    kind,
  });

  const [existing] = await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.taskId, params.taskId),
        isNull(schema.agentTasks.deletedAt),
        eq(schema.agentTasks.agentId, params.agentId),
        eq(schema.agentTasks.kind, kind),
        or(
          isNull(schema.agentTasks.error),
          notInArray(schema.agentTasks.error, TASK_OWNER_CANCELLATION_REASONS),
        ),
      ),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(1);

  if (existing) {
    const [resumed] = await db
      .update(schema.agentTasks)
      .set(pendingReset)
      .where(
        and(
          eq(schema.agentTasks.id, existing.id),
          isNull(schema.agentTasks.deletedAt),
        ),
      )
      .returning({ id: schema.agentTasks.id });
    if (resumed) return { ok: true, taskId: resumed.id };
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

  return { ok: true, taskId: agentTask.id };
}

export async function abortActiveTasksForTask(
  db: Db,
  params: {
    taskId: string;
    error: string;

    outcome?: "stopped" | "failed";
  },
): Promise<ActiveAgentTaskRow[]> {
  const activeTasks = await listActiveTasksForTask(db, params.taskId);
  if (activeTasks.length === 0) return [];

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
        isNull(schema.agentTasks.deletedAt),
        inArray(schema.agentTasks.status, ACTIVE_TASK_STATUSES),
      ),
    );

  return activeTasks;
}
