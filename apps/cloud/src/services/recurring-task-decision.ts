import {
  nextRecurrenceOccurrenceAfter,
  getTaskReminderTriggerAt,
  recurringSchedulePatch,
  TaskRecurrenceSchema,
} from "@liaoran/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { runEntityWrite, runTenantTransaction, type TenantDb } from "../db";
import * as schema from "../db/schema/tenant";
import { readAiConfiguration } from "../lib/ai-config";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import {
  DecisionAnswerSchema,
  readDecisionSkipThreshold,
  shouldSkipRecurringTask,
} from "../lib/decision";
import { log } from "../lib/log";
import { isWorkLoopTask } from "../lib/task-automation-mode";
import { peekAgentChanges } from "../sync/agent-cursor";
import { runAiDecision } from "./ai-decision";
import { readRecurringTaskContext } from "./recurring-task-context";

async function withoutAssistantInstructions<T extends Record<string, unknown>>(
  task: T,
): Promise<T> {
  return (await isWorkLoopTask(task)) ? { ...task, description: null } : task;
}

/** Returns true only after an unchanged recurring task has safely advanced. */
export async function skipRecurringTask(input: {
  env: Env;
  db: TenantDb;
  taskId: string;
  agentId: string;
  triggerAt: string;
  now: Date;
}): Promise<boolean> {
  const { env, db, taskId, agentId, triggerAt, now } = input;
  if (!readAiConfiguration(env).decision) return false;
  const skipThreshold = readDecisionSkipThreshold(env);
  // Normal must also be affordable/priced because every uncertain decision falls back to it.
  await assertCanStartAi(env, db.userId, db, now);
  const bypass = (reason: string): null => {
    log.info("ai-decision", "recurring task decision bypassed", {
      taskId,
      agentId,
      triggerAt,
      reason,
    });
    return null;
  };
  const snapshot = await runTenantTransaction(db, async (store) => {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, taskId), isNull(schema.tasks.deletedAt)));
    if (
      !task ||
      task.assigneeId !== agentId ||
      !task.dueDate ||
      !task.recurrence ||
      ["done", "archived", "blocked", "someday"].includes(task.status) ||
      getTaskReminderTriggerAt(new Date(task.dueDate), task).toISOString() !==
        triggerAt
    )
      return bypass("ineligible_task");
    const [active] = await store.exec(
      "SELECT id FROM agent_tasks WHERE task_id = $1 AND status IN ('pending', 'running') LIMIT 1",
      taskId,
    );
    if (active) return bypass("active_run");
    const [completed] = await store.exec<{
      completedAt: string;
      summary: string | null;
    }>(
      `SELECT completed_at AS "completedAt", summary FROM agent_tasks WHERE task_id = $1 AND status = 'completed' AND completed_at IS NOT NULL AND deleted_at IS NULL ORDER BY completed_at DESC, id DESC LIMIT 1`,
      taskId,
    );
    let nextDue: Date | null;
    let recurrence;
    try {
      recurrence = TaskRecurrenceSchema.parse(JSON.parse(task.recurrence));
      nextDue = nextRecurrenceOccurrenceAfter(
        recurrence,
        new Date(task.dueDate),
        now,
        task,
      );
    } catch {
      return bypass("invalid_recurrence");
    }
    const nextSchedule = nextDue
      ? recurringSchedulePatch({ ...task, recurrence }, nextDue)
      : null;
    const nextOccurrenceAt = nextSchedule
      ? getTaskReminderTriggerAt(
          nextSchedule.dueDate,
          nextSchedule,
        ).toISOString()
      : null;
    const commentsSince = completed?.completedAt ?? task.createdAt;
    const limitations: string[] = [];
    const workspaceTasks = await store.exec<
      { id: string; dueDate: string | null } & Record<string, unknown>
    >(
      `SELECT id, title, description, status, priority, project_id AS "projectId", due_date AS "dueDate", start_date AS "startDate", assignee_id AS "assigneeId", blocker_reason AS "blockerReason", checklist, updated_at AS "updatedAt" FROM tasks WHERE deleted_at IS NULL AND status NOT IN ('done','archived') AND id <> $1 ORDER BY id`,
      taskId,
    );
    const tasks = await Promise.all(
      workspaceTasks.map(withoutAssistantInstructions),
    );
    const comments = await store.exec(
      `SELECT id, task_id AS "taskId", user_id AS "userId", text, updated_at AS "updatedAt" FROM comments WHERE updated_at >= $1 AND task_id <> $2 ORDER BY id`,
      commentsSince,
      taskId,
    );
    const { checklist, blockedBy, blocks, ...taskContext } =
      await readRecurringTaskContext(store, task, limitations);
    // Change history is optional, including on the first scheduled execution.
    // Capture the version separately so skips still require an unchanged snapshot.
    const [syncState] = await store.exec<{ generation: string; head: number }>(
      "SELECT generation, head_position AS head FROM sync_tenant_state",
    );
    if (!syncState) limitations.push("sync_state_unavailable");
    const peeked = syncState
      ? await peekAgentChanges(store, agentId, taskId, syncState)
      : null;
    const changes = peeked && {
      ...peeked,
      tasks: await Promise.all(
        peeked.tasks.map(async (row) => ({
          ...row,
          document: await withoutAssistantInstructions(row.document),
        })),
      ),
    };
    const dueBeforeNextOccurrence =
      tasks
        .filter((candidate) => {
          if (!candidate.dueDate) return false;
          if (candidate.status === "someday" || candidate.status === "reference")
            return false;
          const dueAt = Date.parse(candidate.dueDate);
          if (!Number.isFinite(dueAt)) {
            limitations.push("invalid_task_due_date");
            return true;
          }
          return dueAt <= Date.parse(nextOccurrenceAt ?? triggerAt);
        })
        .map((candidate) => candidate.id);
    const context = {
      incomplete: limitations.length > 0,
      limitations,
    };
    const state = {
      triggerAt,
      evaluatedAt: now.toISOString(),
      nextOccurrenceAt,
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        energyLevel: task.energyLevel,
        projectId: task.projectId,
        sectionId: task.sectionId,
        parentTaskId: task.parentTaskId,
        assigneeId: task.assigneeId,
        blockerReason: task.blockerReason,
        blockedBy,
        blocks,
        dueDate: task.dueDate,
        startDate: task.startDate,
        reviewAt: task.reviewAt,
        time: task.time,
        timezone: task.timezone,
        recurrence,
        checklist,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      },
      ...taskContext,
      lastCompletedRun: completed
        ? { completedAt: completed.completedAt, summary: completed.summary }
        : null,
      context,
      tasks,
      comments,
      changes,
      dueBeforeNextOccurrence,
    };
    return {
      task,
      state,
      nextSchedule,
      syncState,
      forceRunReason: !syncState
        ? "sync_state_unavailable"
        : limitations.length > 0
          ? "incomplete_context"
          : nextSchedule
            ? null
            : "no_next_occurrence",
    };
  });
  if (!snapshot) return false;
  const decision = await runAiDecision({
    env,
    db,
    taskId,
    triggerAt,
    state: snapshot.state,
  });
  const answer = DecisionAnswerSchema.safeParse(decision.answer);
  if (decision.status !== "completed" || !answer.success) return false;
  const shouldSkip = shouldSkipRecurringTask(answer.data, skipThreshold);
  log.info("ai-decision", "recurring task probability gate evaluated", {
    id: decision.id,
    taskId,
    choice: answer.data.choice,
    skipProbability: answer.data.probabilities.skip,
    skipThreshold,
    shouldSkip,
  });
  if (!shouldSkip) return false;
  const { nextSchedule, syncState } = snapshot;
  if (snapshot.forceRunReason || !nextSchedule || !syncState) {
    await db
      .update(schema.aiDecisions)
      .set({ action: "run", reason: snapshot.forceRunReason })
      .where(eq(schema.aiDecisions.id, decision.id));
    log.info("ai-decision", "recurring task skip declined", {
      id: decision.id,
      taskId,
      reason: snapshot.forceRunReason,
    });
    return false;
  }
  // The version predicate and schedule write execute under the same tenant lock.
  // Publishing goes through the ordinary entity pipeline so all clients/schedulers see it.
  const advanced = await runEntityWrite(db, {
    entity: "tasks",
    afterWrite: async (rows) => {
      await db
        .update(schema.aiDecisions)
        .set({
          action: rows.length ? "skip" : "run",
          reason: rows.length ? null : "state_changed",
        })
        .where(eq(schema.aiDecisions.id, decision.id));
    },
    statement: (writer) =>
      writer
        .update(schema.tasks)
        .set({
          ...nextSchedule,
          dueDate: nextSchedule.dueDate.toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(
          and(
            eq(schema.tasks.id, taskId),
            eq(schema.tasks.assigneeId, agentId),
            eq(schema.tasks.dueDate, snapshot.task.dueDate!),
            eq(schema.tasks.updatedAt, snapshot.task.updatedAt),
            isNull(schema.tasks.deletedAt),
            sql`EXISTS (SELECT 1 FROM sync_tenant_state WHERE generation = ${syncState.generation} AND head_position = ${syncState.head})`,
            sql`NOT EXISTS (SELECT 1 FROM agent_tasks WHERE task_id = ${taskId} AND status IN ('pending', 'running'))`,
          ),
        )
        .returning({ id: schema.tasks.id }),
  }).catch(async (error) => {
    // COMMIT or publication may fail after the transaction committed. The ledger
    // is authoritative; never turn an already-applied skip into a second run.
    const [settled] = await db
      .select()
      .from(schema.aiDecisions)
      .where(eq(schema.aiDecisions.id, decision.id));
    if (settled?.action !== "skip") throw error;
    log.warn("ai-decision", "skip committed but acknowledgement failed", {
      id: decision.id,
    });
    return [{ id: taskId }];
  });
  const skipped = advanced.length > 0;
  log.info("ai-decision", "recurring task decision applied", {
    id: decision.id,
    taskId,
    action: skipped ? "skip" : "run",
    reason: skipped ? null : "state_changed",
  });
  return skipped;
}
