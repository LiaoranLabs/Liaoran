import type { ControlDatabase } from "../control-db";
import { and, eq } from "drizzle-orm";
import { drizzle } from "../control-db";

import * as control from "../../db/control/schema";
import type { ResolvedUserEntitlement } from "./entitlements";

export interface ControlUsageSnapshotInput {
  controlDb: ControlDatabase;
  entitlement: ResolvedUserEntitlement;
  usage: {
    aiCreditsUsed: number;
    aiInputTokens: number;
    aiOutputTokens: number;
    aiCacheReadTokens: number;
    aiCost: number;
    aiRunCount: number;
    workspaceSnapshotAt: string | null;
  };
  workspaceBytes: number;
  now: Date;
}

function optionalDate(value: string | null): Date | null {
  return value == null ? null : new Date(value);
}

function datesEqual(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

function snapshotsEqual(
  existing: typeof control.userUsageSnapshots.$inferSelect,
  next: typeof control.userUsageSnapshots.$inferInsert,
): boolean {
  return (
    existing.plan === next.plan &&
    existing.aiCreditsUsed === next.aiCreditsUsed &&
    existing.aiInputTokens === next.aiInputTokens &&
    existing.aiOutputTokens === next.aiOutputTokens &&
    existing.aiCacheReadTokens === next.aiCacheReadTokens &&
    existing.aiCost === next.aiCost &&
    existing.aiRunCount === next.aiRunCount &&
    existing.workspaceBytesSnapshot === next.workspaceBytesSnapshot &&
    datesEqual(existing.workspaceSnapshotAt, next.workspaceSnapshotAt ?? null)
  );
}

export async function syncControlUsageSnapshot(
  input: ControlUsageSnapshotInput,
): Promise<{ synced: boolean }> {
  const table = control.userUsageSnapshots;
  const db = drizzle(input.controlDb, { schema: control });
  const now = input.now;
  const values = {
    userId: input.entitlement.userId,
    periodStart: input.entitlement.period.start,
    periodEnd: input.entitlement.period.end,
    plan: input.entitlement.plan,
    aiCreditsUsed: input.usage.aiCreditsUsed,
    aiInputTokens: input.usage.aiInputTokens,
    aiOutputTokens: input.usage.aiOutputTokens,
    aiCacheReadTokens: input.usage.aiCacheReadTokens,
    aiCost: input.usage.aiCost,
    aiRunCount: input.usage.aiRunCount,
    workspaceBytesSnapshot: input.workspaceBytes,
    workspaceSnapshotAt: optionalDate(input.usage.workspaceSnapshotAt),
    syncedAt: now,
    createdAt: now,
    updatedAt: now,
  } satisfies typeof table.$inferInsert;

  const [existing] = await db
    .select()
    .from(table)
    .where(
      and(
        eq(table.userId, values.userId),
        eq(table.periodStart, values.periodStart),
        eq(table.periodEnd, values.periodEnd),
      ),
    )
    .limit(1);

  if (existing && snapshotsEqual(existing, values)) {
    return { synced: false };
  }

  await db
    .insert(table)
    .values(values)
    .onConflictDoUpdate({
      target: [table.userId, table.periodStart, table.periodEnd],
      set: {
        plan: values.plan,
        aiCreditsUsed: values.aiCreditsUsed,
        aiInputTokens: values.aiInputTokens,
        aiOutputTokens: values.aiOutputTokens,
        aiCacheReadTokens: values.aiCacheReadTokens,
        aiCost: values.aiCost,
        aiRunCount: values.aiRunCount,
        workspaceBytesSnapshot: values.workspaceBytesSnapshot,
        workspaceSnapshotAt: values.workspaceSnapshotAt,
        syncedAt: values.syncedAt,
        updatedAt: values.updatedAt,
      },
    });

  return { synced: true };
}
