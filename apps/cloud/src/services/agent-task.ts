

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


function whereAgentTask(id: string, expectedStatus?: "pending" | "running") {
  return expectedStatus
    ? and(
        eq(schema.agentTasks.id, id),
        eq(schema.agentTasks.status, expectedStatus),
      )
    : eq(schema.agentTasks.id, id);
}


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



  return { ...updated, previousStatus: row.status };
}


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


export async function deleteAgentTask(db: Db, id: string): Promise<boolean> {
  const result = await db
    .delete(schema.agentTasks)
    .where(eq(schema.agentTasks.id, id))
    .returning({ id: schema.agentTasks.id });
  return result.length > 0;
}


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


export function failAgentTaskIfPending(
  db: Db,
  id: string,
  error: string,
): Promise<boolean> {
  return failAgentTaskIfStatus(db, id, error, "pending");
}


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




  if (payload.status === "completed") {
    await commitAgentSyncCursor(db, { agentTaskId, agentId: run?.agentId });
  }
}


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




const DISCUSSION_FIRST_ORDER = [
  sql`CASE WHEN ${schema.agentTasks.status} = 'discussion' THEN 0 ELSE 1 END`,
  desc(schema.agentTasks.createdAt),
] as const;
