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
import { JevAnswerSchema, shouldSkipPatrol } from "../lib/jev";
import { log } from "../lib/log";
import { workLoopTaskId } from "../lib/task-automation-mode";
import { peekAgentChanges } from "../sync/agent-cursor";
import { runAiDecision } from "./ai-decision";

/** Returns true only after an unchanged built-in patrol has safely advanced. */
export async function skipBuiltinPatrol(input: {
  env: Env;
  db: TenantDb;
  taskId: string;
  agentId: string;
  triggerAt: string;
  now: Date;
}): Promise<boolean> {
  const { env, db, taskId, agentId, triggerAt, now } = input;
  if (taskId !== (await workLoopTaskId(agentId))) return false;
  if (!readAiConfiguration(env).decision) return false;
  // Normal must also be affordable/priced because every uncertain decision falls back to it.
  await assertCanStartAi(env, db.userId, db, now);
  const bypass = (reason: string, details?: Record<string, unknown>): null => {
    log.info("ai-decision", "patrol decision bypassed", {
      taskId,
      agentId,
      triggerAt,
      reason,
      ...details,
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
    const [completed] = await store.exec<{ completedAt: string }>(
      `SELECT completed_at AS "completedAt" FROM agent_tasks WHERE task_id = $1 AND status = 'completed' AND completed_at IS NOT NULL ORDER BY completed_at DESC LIMIT 1`,
      taskId,
    );
    if (!completed) return bypass("no_completed_patrol");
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
    if (!nextDue) return bypass("no_next_occurrence");
    // Check size before fetching potentially large task/comment text into Worker memory.
    const [bounds] = await store.exec<{ count: number; bytes: number }>(
      `SELECT count(*)::int AS count, coalesce(sum(octet_length(to_jsonb(t)::text)), 0)::int AS bytes FROM (SELECT * FROM tasks WHERE deleted_at IS NULL AND status NOT IN ('done','archived') AND id <> $1 LIMIT 201) t`,
      taskId,
    );
    const [commentBounds] = await store.exec<{
      count: number;
      bytes: number;
    }>(
      `SELECT count(*)::int AS count, coalesce(sum(octet_length(text)), 0)::int AS bytes FROM (SELECT text FROM comments WHERE updated_at >= $1 LIMIT 201) c`,
      completed.completedAt,
    );
    if (
      bounds.count > 200 ||
      bounds.bytes > 16 * 1024 ||
      commentBounds.count > 200 ||
      commentBounds.bytes > 16 * 1024
    )
      return bypass("state_bounds_exceeded", {
        tasks: bounds,
        comments: commentBounds,
      });
    const tasks = await store.exec<
      { dueDate: string | null } & Record<string, unknown>
    >(
      `SELECT id, title, description, status, priority, due_date AS "dueDate", start_date AS "startDate", assignee_id AS "assigneeId", blocker_reason AS "blockerReason", checklist FROM tasks WHERE deleted_at IS NULL AND status NOT IN ('done','archived') AND id <> $1 ORDER BY id`,
      taskId,
    );
    if (
      tasks.some(
        (candidate) =>
          candidate.dueDate &&
          (!Number.isFinite(Date.parse(candidate.dueDate)) ||
            Date.parse(candidate.dueDate) <= nextDue.getTime()),
      )
    )
      return bypass("due_backlog");
    const changes = await peekAgentChanges(store, agentId, taskId);
    if (!changes) return bypass("sync_history_unavailable");
    const comments = await store.exec(
      `SELECT id, task_id AS "taskId", user_id AS "userId", text, updated_at AS "updatedAt" FROM comments WHERE updated_at >= $1 ORDER BY id`,
      completed.completedAt,
    );
    const state = {
      triggerAt,
      nextPatrolAt: getTaskReminderTriggerAt(
        nextDue,
        recurringSchedulePatch({ ...task, recurrence }, nextDue),
      ).toISOString(),
      instructions: task.description,
      tasks,
      comments,
      changes,
    };
    const stateBytes = new TextEncoder().encode(
      JSON.stringify(state),
    ).byteLength;
    if (stateBytes > 16 * 1024)
      return bypass("state_too_large", { stateBytes, maxBytes: 16 * 1024 });
    return {
      task,
      recurrence,
      state,
      nextDue,
      generation: changes.generation,
      head: changes.head,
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
  const answer = JevAnswerSchema.safeParse(decision.answer);
  if (
    decision.status !== "completed" ||
    !answer.success ||
    !shouldSkipPatrol(answer.data)
  )
    return false;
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
          ...recurringSchedulePatch(
            { ...snapshot.task, recurrence: snapshot.recurrence },
            snapshot.nextDue,
          ),
          dueDate: snapshot.nextDue.toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(
          and(
            eq(schema.tasks.id, taskId),
            eq(schema.tasks.assigneeId, agentId),
            eq(schema.tasks.dueDate, snapshot.task.dueDate!),
            eq(schema.tasks.updatedAt, snapshot.task.updatedAt),
            isNull(schema.tasks.deletedAt),
            sql`EXISTS (SELECT 1 FROM sync_tenant_state WHERE generation = ${snapshot.generation} AND head_position = ${snapshot.head})`,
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
  log.info("ai-decision", "patrol decision applied", {
    id: decision.id,
    taskId,
    action: skipped ? "skip" : "run",
    reason: skipped ? null : "state_changed",
  });
  return skipped;
}
