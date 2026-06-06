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
import { resolveUserEntitlement } from "./entitlements";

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
}
