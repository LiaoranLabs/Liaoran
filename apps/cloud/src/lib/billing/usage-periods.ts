import { and, eq, sql } from "drizzle-orm";

import * as schema from "../../db/user/schema";
import {
  getD1Manager,
  type D1ManagerEnv,
} from "../d1-manager";
import {
  getUserDb,
  type UserDb,
} from "../user-db";
import { log } from "../log";
import { syncControlUsageSnapshot } from "./control-usage-snapshots";
import {
  resolveUserEntitlement,
  type ResolvedUserEntitlement,
} from "./entitlements";

export interface UsagePeriod {
  start: Date;
  end: Date;
}

export interface AiUsagePeriodDelta {
  credits: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cost: number;
  runCount: number;
}

type UsagePeriodRow = typeof schema.usagePeriods.$inferSelect;

export interface SyncCurrentUsageSnapshotToControlInput {
  env: Pick<Env, "liaoran_control">;
  db: UserDb;
  entitlement: ResolvedUserEntitlement;
  workspaceBytes?: number;
  now?: Date;
  minIntervalMs?: number;
}

export interface BestEffortSyncCurrentUsageSnapshotInput
  extends SyncCurrentUsageSnapshotToControlInput {
  trigger: string;
}

export const CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS = 10 * 60 * 1000;

interface SignedAiUsagePeriodDelta {
  credits: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cost: number;
  runCount: number;
}

function normalizePeriod(period: UsagePeriod): {
  start: string;
  end: string;
} {
  return {
    start: period.start.toISOString(),
    end: period.end.toISOString(),
  };
}

function assertNonNegativeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer`);
  }
}

function assertNonNegativeFinite(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative finite number`);
  }
}

function assertSignedInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${field} must be a finite safe integer`);
  }
}

function assertSignedFinite(value: number, field: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${field} must be a finite number`);
  }
}

function validateAiUsagePeriodDelta(delta: AiUsagePeriodDelta): void {
  assertNonNegativeInteger(delta.credits, "credits");
  assertNonNegativeInteger(delta.inputTokens, "inputTokens");
  assertNonNegativeInteger(delta.outputTokens, "outputTokens");
  assertNonNegativeInteger(delta.cacheReadTokens, "cacheReadTokens");
  assertNonNegativeFinite(delta.cost, "cost");
  assertNonNegativeInteger(delta.runCount, "runCount");
}

function validateSignedAiUsagePeriodDelta(
  delta: SignedAiUsagePeriodDelta,
): void {
  assertSignedInteger(delta.credits, "credits");
  assertSignedInteger(delta.inputTokens, "inputTokens");
  assertSignedInteger(delta.outputTokens, "outputTokens");
  assertSignedInteger(delta.cacheReadTokens, "cacheReadTokens");
  assertSignedFinite(delta.cost, "cost");
  assertSignedInteger(delta.runCount, "runCount");
}

function timestampMs(value: string | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function shouldSkipControlSnapshotSync(input: {
  now: Date;
  usage: UsagePeriodRow;
  minIntervalMs: number;
}): boolean {
  if (input.minIntervalMs <= 0) return false;
  const lastSyncedAt = timestampMs(input.usage.controlSnapshotSyncedAt);
  if (lastSyncedAt == null) return false;
  return input.now.getTime() - lastSyncedAt < input.minIntervalMs;
}

async function markControlSnapshotSynced(
  db: UserDb,
  period: UsagePeriod,
  now: Date,
): Promise<void> {
  const { start, end } = normalizePeriod(period);
  await db
    .update(schema.usagePeriods)
    .set({
      controlSnapshotSyncedAt: now.toISOString(),
    })
    .where(
      and(
        eq(schema.usagePeriods.periodStart, start),
        eq(schema.usagePeriods.periodEnd, end),
      ),
    );
}

export async function getOrCreateCurrentUsagePeriod(
  db: UserDb,
  period: UsagePeriod,
): Promise<UsagePeriodRow> {
  const { start, end } = normalizePeriod(period);
  const [existing] = await db
    .select()
    .from(schema.usagePeriods)
    .where(
      and(
        eq(schema.usagePeriods.periodStart, start),
        eq(schema.usagePeriods.periodEnd, end),
      ),
    )
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(schema.usagePeriods)
    .values({
      periodStart: start,
      periodEnd: end,
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [row] = await db
    .select()
    .from(schema.usagePeriods)
    .where(
      and(
        eq(schema.usagePeriods.periodStart, start),
        eq(schema.usagePeriods.periodEnd, end),
      ),
    )
    .limit(1);
  if (row) return row;

  throw new Error("Usage period was not created");
}

async function adjustAiUsagePeriod(
  db: UserDb,
  period: UsagePeriod,
  delta: SignedAiUsagePeriodDelta,
): Promise<void> {
  validateSignedAiUsagePeriodDelta(delta);
  const { start, end } = normalizePeriod(period);
  await getOrCreateCurrentUsagePeriod(db, period);

  await db
    .update(schema.usagePeriods)
    .set({
      aiCreditsUsed: sql`${schema.usagePeriods.aiCreditsUsed} + ${delta.credits}`,
      aiInputTokens: sql`${schema.usagePeriods.aiInputTokens} + ${delta.inputTokens}`,
      aiOutputTokens: sql`${schema.usagePeriods.aiOutputTokens} + ${delta.outputTokens}`,
      aiCacheReadTokens: sql`${schema.usagePeriods.aiCacheReadTokens} + ${delta.cacheReadTokens}`,
      aiCost: sql`${schema.usagePeriods.aiCost} + ${delta.cost}`,
      aiRunCount: sql`${schema.usagePeriods.aiRunCount} + ${delta.runCount}`,
      updatedAt: new Date().toISOString(),
    })
    .where(
      and(
        eq(schema.usagePeriods.periodStart, start),
        eq(schema.usagePeriods.periodEnd, end),
      ),
    );
}

export async function incrementAiUsagePeriod(
  db: UserDb,
  period: UsagePeriod,
  delta: AiUsagePeriodDelta,
): Promise<void> {
  validateAiUsagePeriodDelta(delta);
  await adjustAiUsagePeriod(db, period, delta);
}

export async function reverseAiUsagePeriodSettlementDelta(
  db: UserDb,
  period: UsagePeriod,
  delta: AiUsagePeriodDelta,
): Promise<void> {
  validateAiUsagePeriodDelta(delta);
  await adjustAiUsagePeriod(db, period, {
    credits: -delta.credits,
    inputTokens: -delta.inputTokens,
    outputTokens: -delta.outputTokens,
    cacheReadTokens: -delta.cacheReadTokens,
    cost: -delta.cost,
    runCount: -delta.runCount,
  });
}

export async function refreshWorkspaceUsageSnapshot(
  db: UserDb,
  period: UsagePeriod,
  bytes: number,
  now: Date,
): Promise<void> {
  assertNonNegativeInteger(bytes, "bytes");
  const { start, end } = normalizePeriod(period);
  const timestamp = now.toISOString();

  await db
    .insert(schema.usagePeriods)
    .values({
      periodStart: start,
      periodEnd: end,
      workspaceBytesSnapshot: bytes,
      workspaceSnapshotAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoUpdate({
      target: [
        schema.usagePeriods.periodStart,
        schema.usagePeriods.periodEnd,
      ],
      set: {
        workspaceBytesSnapshot: bytes,
        workspaceSnapshotAt: timestamp,
        updatedAt: timestamp,
      },
    });
}

export async function syncCurrentUsageSnapshotToControl(
  input: SyncCurrentUsageSnapshotToControlInput,
): Promise<{ synced: boolean }> {
  const now = input.now ?? new Date();
  const minIntervalMs = input.minIntervalMs ?? 0;
  const usage = await getOrCreateCurrentUsagePeriod(
    input.db,
    input.entitlement.period,
  );

  if (shouldSkipControlSnapshotSync({ now, usage, minIntervalMs })) {
    return { synced: false };
  }

  const result = await syncControlUsageSnapshot({
    controlDb: input.env.liaoran_control,
    entitlement: input.entitlement,
    usage,
    workspaceBytes: input.workspaceBytes ?? usage.workspaceBytesSnapshot,
    now,
  });
  await markControlSnapshotSynced(input.db, input.entitlement.period, now);
  return result;
}

export async function syncCurrentUsageSnapshotToControlBestEffort(
  input: BestEffortSyncCurrentUsageSnapshotInput,
): Promise<void> {
  try {
    await syncCurrentUsageSnapshotToControl(input);
  } catch (error) {
    log.warn("billing", "control usage snapshot sync failed", {
      userId: input.entitlement.userId,
      periodStart: input.entitlement.period.start.toISOString(),
      periodEnd: input.entitlement.period.end.toISOString(),
      trigger: input.trigger,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function refreshWorkspaceUsageSnapshotForUser(input: {
  env: Pick<Env, "liaoran_control"> & D1ManagerEnv;
  userId: string;
  workspace: { getWorkspaceInfo(): Promise<{ totalBytes: number }> };
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  const [entitlement, db, info] = await Promise.all([
    resolveUserEntitlement(input.env.liaoran_control, input.userId, now),
    getUserDb(
      input.userId,
      input.env.liaoran_control,
      getD1Manager(input.env),
    ),
    input.workspace.getWorkspaceInfo(),
  ]);

  await refreshWorkspaceUsageSnapshot(
    db,
    entitlement.period,
    info.totalBytes,
    now,
  );
  await syncCurrentUsageSnapshotToControlBestEffort({
    env: input.env,
    db,
    entitlement,
    workspaceBytes: info.totalBytes,
    now,
    minIntervalMs: CONTROL_USAGE_SNAPSHOT_MIN_INTERVAL_MS,
    trigger: "workspace_snapshot_refresh",
  });
}
