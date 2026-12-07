import { and, eq, sql } from "drizzle-orm";

import { getTenantDb, type DatabaseEnv, type TenantDb } from "../../db";
import * as schema from "../../db/schema/tenant";
import { debitPurchasedCredits, readPurchasedCreditBalance } from "./credits";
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

function validateAiUsagePeriodDelta(delta: AiUsagePeriodDelta): void {
  assertNonNegativeFinite(delta.credits, "credits");
  assertNonNegativeInteger(delta.inputTokens, "inputTokens");
  assertNonNegativeInteger(delta.outputTokens, "outputTokens");
  assertNonNegativeInteger(delta.cacheReadTokens, "cacheReadTokens");
  assertNonNegativeFinite(delta.cost, "cost");
  assertNonNegativeInteger(delta.runCount, "runCount");
}

export async function getOrCreateCurrentUsagePeriod(
  db: TenantDb,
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

export async function incrementAiUsagePeriod(
  db: TenantDb,
  period: UsagePeriod,
  delta: AiUsagePeriodDelta,
  allowance: number,
): Promise<void> {
  validateAiUsagePeriodDelta(delta);
  assertNonNegativeFinite(allowance, "allowance");
  await db.sqlTransaction(async () => {
    const current = await getOrCreateCurrentUsagePeriod(db, period);
    const planUsed = current.aiCreditsUsed - current.aiPurchasedCreditsUsed;
    const overage = Math.max(
      0,
      delta.credits - Math.max(0, allowance - planUsed),
    );
    const purchased =
      overage > 0
        ? Number(
            Math.min(
              overage,
              (await readPurchasedCreditBalance(db)).remaining,
            ).toFixed(6),
          )
        : 0;
    await debitPurchasedCredits(db, purchased);
    await db
      .update(schema.usagePeriods)
      .set({
        aiCreditsUsed: sql`${schema.usagePeriods.aiCreditsUsed} + ${delta.credits}`,
        aiPurchasedCreditsUsed: sql`${schema.usagePeriods.aiPurchasedCreditsUsed} + ${purchased}`,
        aiInputTokens: sql`${schema.usagePeriods.aiInputTokens} + ${delta.inputTokens}`,
        aiOutputTokens: sql`${schema.usagePeriods.aiOutputTokens} + ${delta.outputTokens}`,
        aiCacheReadTokens: sql`${schema.usagePeriods.aiCacheReadTokens} + ${delta.cacheReadTokens}`,
        aiCost: sql`${schema.usagePeriods.aiCost} + ${delta.cost}`,
        aiRunCount: sql`${schema.usagePeriods.aiRunCount} + ${delta.runCount}`,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.usagePeriods.id, current.id));
  });
}

export async function refreshWorkspaceUsageSnapshot(
  db: TenantDb,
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
        schema.usagePeriods.tenantKey,
        schema.usagePeriods.periodStart,
        schema.usagePeriods.periodEnd,
      ],
      set: {
        workspaceBytesSnapshot: bytes,
        workspaceSnapshotAt: timestamp,
        updatedAt: timestamp,
      },
      setWhere: sql`${schema.usagePeriods.workspaceSnapshotAt} IS NULL OR ${schema.usagePeriods.workspaceSnapshotAt} <= ${timestamp}`,
    });
}

export async function refreshWorkspaceUsageSnapshotForUser(input: {
  env: DatabaseEnv;
  userId: string;
  workspace: { getWorkspaceInfo(): Promise<{ totalBytes: number }> };
  now?: Date;
}): Promise<void> {
  const now = input.now ?? new Date();
  const [entitlement, db, info] = await Promise.all([
    resolveUserEntitlement(input.env.HYPERDRIVE, input.userId, now),
    getTenantDb(input.userId, input.env),
    input.workspace.getWorkspaceInfo(),
  ]);

  await refreshWorkspaceUsageSnapshot(
    db,
    entitlement.period,
    info.totalBytes,
    now,
  );
}
