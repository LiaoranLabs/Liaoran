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
import { getAgent } from "./agent";
import * as taskService from "./task";
import { commitAgentSyncCursor } from "./task-changes";

import type { NormalizedAiUsage } from "../lib/billing/ai-usage";
import { runEntityWrite, type UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

// ── Task lifecycle ───────────────────────────────────────

// ── Context loading ──────────────────────────────────────

// ── Task status transitions ──────────────────────────────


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
      kind: params.kind ?? "task",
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
 * Park a run in discussion. Chats use it between turns; task runs use
 * it while a question in the source task's comments awaits a reply.
 */
export async function markAgentTaskDiscussing(
  db: Db,
  id: string,
  usage?: NormalizedAiUsage,
  options: {
    error?: string | null;
    summary?: string;
    expectedStatus?: "running";
  } = {},
) {
  const [updated] = await db
    .update(schema.agentTasks)
    .set({
      status: "discussion",
      ...(options.error !== undefined ? { error: options.error } : {}),
      ...(options.summary !== undefined ? { summary: options.summary } : {}),
      ...(usage ? usageIncrementSet(usage, 1) : {}),
    })
    .where(whereAgentTask(id, options.expectedStatus))
    .returning();
  return updated ?? null;
}

/** id filter, optionally CAS-guarded on the row's current status. */
function whereAgentTask(id: string, expectedStatus?: "pending" | "running") {
  return expectedStatus
    ? and(
        eq(schema.agentTasks.id, id),
        eq(schema.agentTasks.status, expectedStatus),
      )
    : eq(schema.agentTasks.id, id);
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
      status: schema.agentTasks.status,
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
  if (!updated) return null;
  // previousStatus lets callers detect the pending→running transition
  // (the first turn firing) — beforeTurn logs its latency for the
  // stuck-"pending" observability.
  return { ...updated, previousStatus: row.status };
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
        eq(schema.agentTasks.kind, "chat"),
        isNull(schema.agentTasks.completedAt),
      ),
    )
    .orderBy(desc(schema.agentTasks.createdAt))
    .limit(1);
  return row ?? null;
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
  options: {
    stampParentForReview?: boolean;
    expectedStatus?: "running";
  } = {},
): Promise<boolean> {
  const completedAt = sqliteNow();
  const usage = usageFromCompleteResult(result);
  const updated = await db
    .update(schema.agentTasks)
    .set({
      status: "completed",
      completedAt,
      ...(result?.summary !== undefined ? { summary: result.summary } : {}),
      logs: result?.logs == null ? null : JSON.stringify(result.logs),
      ...(usage ? usageIncrementSet(usage, 1) : {}),
    })
    .where(whereAgentTask(id, options.expectedStatus))
    .returning({ id: schema.agentTasks.id });
  if (updated.length === 0) return false;
  await updateAgentTaskTerminalSideEffects(db, id, {
    status: "completed",
    completedAt,
    stampParentForReview: options.stampParentForReview ?? true,
  });
  return true;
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
 * wiped the per-task DO (routes/agents.ts run-deletion does the
 * wipe inline) — this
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

/**
 * Terminalize a run ONLY if it is still queued — the dispatch-failure
 * reclaim. The status guard covers the lost-RPC-response race: if the
 * agent DO actually started and only the reply went missing, the row
 * is already "running" and must be left alone. Returns whether a row
 * was reclaimed.
 */
export function failAgentTaskIfPending(
  db: Db,
  id: string,
  error: string,
): Promise<boolean> {
  return failAgentTaskIfStatus(db, id, error, "pending");
}

/** Fail a live run without reviving a row concurrently stopped or settled. */
export function failAgentTaskIfRunning(
  db: Db,
  id: string,
  error: string,
): Promise<boolean> {
  return failAgentTaskIfStatus(db, id, error, "running");
}

async function failAgentTaskIfStatus(
  db: Db,
  id: string,
  error: string,
  expectedStatus: "pending" | "running",
): Promise<boolean> {
  const completedAt = sqliteNow();
  const updated = await db
    .update(schema.agentTasks)
    .set({ status: "failed", error, completedAt })
    .where(whereAgentTask(id, expectedStatus))
    .returning({ id: schema.agentTasks.id });
  if (updated.length === 0) return false;
  await updateAgentTaskTerminalSideEffects(db, id, {
    status: "failed",
    error,
    completedAt,
  });
  return true;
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
    stampParentForReview?: boolean;
  },
): Promise<void> {
  const [run] = await db
    .select({
      taskId: schema.agentTasks.taskId,
      agentId: schema.agentTasks.agentId,
    })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.id, agentTaskId))
    .limit(1);

  // Terminal transitions normally stamp the parent task with the run
  // as its latest activity. A recurring task assistant can opt out on
  // SUCCESS so a no-op check stays quiet; explicit agent writes
  // and comments already stamp the task they changed, while failed and
  // stopped runs keep the default visible behavior.
  // Resolved from agent_tasks first so the synced task UPDATE remains
  // portable to client-local SQLite (the user sync oplog cannot replay
  // SQL that references server-only agent_tasks).
  if (run?.taskId && payload.stampParentForReview !== false) {
    try {
      await taskService.stampTaskForAgentReview(
        db,
        run.taskId,
        agentTaskId,
        payload.completedAt,
      );
    } catch (error) {
      log.warn("agent-task", "stamp parent task for review failed", {
        agentTaskId,
        status: payload.status,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // task_changes cursor: only a SUCCESSFUL run may promote its pending
  // read mark — failed/stopped runs re-deliver the same window next
  // time. Best-effort inside commitAgentSyncCursor.
  if (payload.status === "completed") {
    await commitAgentSyncCursor(db, { agentTaskId, agentId: run?.agentId });
  }
}

/**
 * Park a run in "discussion" for a CLEANLY SETTLED turn — a chat turn
 * that finished, or a task run that ended its turn by asking the user
 * a question. This is the per-turn sibling of completeAgentTask's
 * terminal side effects: a settled turn also promotes the run's
 * task_changes cursor (chats almost never complete — only on explicit
 * end-chat — so without this a chat would report reset forever).
 * Other discussion flips (billing blocks, route state fixes) are NOT
 * settlements and should keep calling markAgentTaskDiscussing.
 */
export async function settleAgentTaskTurn(
  db: Db,
  id: string,
  usage?: NormalizedAiUsage,
  options: { summary?: string } = {},
) {
  const updated = await markAgentTaskDiscussing(db, id, usage, {
    ...options,
    expectedStatus: "running",
  });
  if (!updated) return null;
  await commitAgentSyncCursor(db, {
    agentTaskId: id,
    agentId: updated?.agentId,
  });
  return updated;
}

// Runs parked in "discussion" are waiting on the USER — pin them ahead
// of everything else, newest first within each group. Shared by every
// list consumer (task run history, /agents/tasks, active-pill map).
const DISCUSSION_FIRST_ORDER = [
  sql`CASE WHEN ${schema.agentTasks.status} = 'discussion' THEN 0 ELSE 1 END`,
  desc(schema.agentTasks.createdAt),
] as const;
