import {
  BillingPlanSchema,
  type BillingPlan,
  type BillingPlanQuota,
} from "@liaoran/shared";
import { and, eq } from "drizzle-orm";
import type { PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";

import * as globalSchema from "../../db/schema/global";
import {
  BillingConfigError,
  mergePlanQuotaOverride,
  readPlanQuotas,
} from "./config";

export interface ResolvedUserEntitlement {
  userId: string;
  plan: BillingPlan;
  planOverride: BillingPlan | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  quotaOverride: Partial<BillingPlanQuota> | null;
  period: {
    start: Date;
    end: Date;
  };
}

const ZERO_QUOTA: BillingPlanQuota = {
  aiCredits: 0,
  workspaceBytes: 0,
  maxFileBytes: 0,
  agentAutoRunsPerDay: 0,
};

export const PLAN_RANK: Record<BillingPlan, number> = {
  free: 0,
  pro: 1,
  max: 2,
};

export type UserEntitlementRow =
  typeof globalSchema.userEntitlements.$inferSelect;

type EntitlementPeriodAdvanceStatus = "current" | "advanced" | "stale";

interface EntitlementPeriodAdvanceResult {
  status: EntitlementPeriodAdvanceStatus;
  row?: UserEntitlementRow;
}

export function addOneMonth(date: Date): Date {
  const targetMonth = date.getUTCMonth() + 1;
  const targetYear = date.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedTargetMonth = targetMonth % 12;
  const targetMonthLastDay = new Date(
    Date.UTC(targetYear, normalizedTargetMonth + 1, 0),
  ).getUTCDate();
  const targetDay = Math.min(date.getUTCDate(), targetMonthLastDay);

  return new Date(
    Date.UTC(
      targetYear,
      normalizedTargetMonth,
      targetDay,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

function resolveActivePeriod(
  currentPeriodStart: Date,
  currentPeriodEnd: Date,
  now: Date,
): {
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  advanced: boolean;
} {
  let nextStart = currentPeriodStart;
  let nextEnd = currentPeriodEnd;
  let advanced = false;

  while (nextEnd.getTime() <= now.getTime()) {
    nextStart = nextEnd;
    nextEnd = addOneMonth(nextEnd);
    advanced = true;
  }

  return {
    currentPeriodStart: nextStart,
    currentPeriodEnd: nextEnd,
    advanced,
  };
}

function parseBillingPlan(row: Pick<UserEntitlementRow, "userId" | "plan">): BillingPlan {
  const result = BillingPlanSchema.safeParse(row.plan);
  if (!result.success) {
    throw new BillingConfigError(
      `Billing entitlement plan is invalid for user ${row.userId}`,
      { cause: result.error },
    );
  }
  return result.data;
}

export interface EntitlementOverride {
  plan: BillingPlan | null;
  quota: Partial<BillingPlanQuota> | null;
}

export function parseEntitlementOverride(
  row: Pick<UserEntitlementRow, "userId" | "overrideJson">,
): EntitlementOverride {
  if (row.overrideJson == null) {
    return { plan: null, quota: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(row.overrideJson);
  } catch (error) {
    throw new BillingConfigError(
      `Billing entitlement override for user ${row.userId} contains invalid JSON`,
      { cause: error },
    );
  }

  if (parsed == null) {
    return { plan: null, quota: null };
  }
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new BillingConfigError(
      `Billing entitlement override for user ${row.userId} is not an object`,
    );
  }

  const { plan: rawPlan, ...quota } = parsed as Record<string, unknown>;
  let plan: BillingPlan | null = null;
  if (rawPlan != null) {
    const result = BillingPlanSchema.safeParse(rawPlan);
    if (!result.success) {
      throw new BillingConfigError(
        `Billing entitlement plan override is invalid for user ${row.userId}`,
        { cause: result.error },
      );
    }
    plan = result.data;
  }

  if (Object.keys(quota).length === 0) {
    return { plan, quota: null };
  }
  mergePlanQuotaOverride(ZERO_QUOTA, quota);
  return { plan, quota: quota as Partial<BillingPlanQuota> };
}

function serializeEntitlementOverride(
  override: EntitlementOverride,
): string | null {
  const value = {
    ...(override.plan ? { plan: override.plan } : {}),
    ...(override.quota ?? {}),
  };
  return Object.keys(value).length > 0 ? JSON.stringify(value) : null;
}

export function resolveEntitlementPlan(
  row: Pick<UserEntitlementRow, "userId" | "plan" | "overrideJson">,
): Pick<ResolvedUserEntitlement, "plan" | "planOverride" | "quotaOverride"> {
  const override = parseEntitlementOverride(row);
  const basePlan = parseBillingPlan(row);
  const plan =
    override.plan && PLAN_RANK[override.plan] > PLAN_RANK[basePlan]
      ? override.plan
      : basePlan;

  return {
    plan,
    planOverride: override.plan,
    quotaOverride: override.quota,
  };
}

function normalizeEntitlement(
  row: UserEntitlementRow,
): ResolvedUserEntitlement {
  const currentPeriodStart = row.currentPeriodStart;
  const currentPeriodEnd = row.currentPeriodEnd;
  return {
    userId: row.userId,
    ...resolveEntitlementPlan(row),
    currentPeriodStart,
    currentPeriodEnd,
    period: {
      start: currentPeriodStart,
      end: currentPeriodEnd,
    },
  };
}

async function readEntitlementRow(
  postgres: PostgresBinding,
  userId: string,
): Promise<UserEntitlementRow | undefined> {
  const db = createGlobalDb(postgres, { schema: globalSchema });
  return db.query.userEntitlements.findFirst({
    where: eq(globalSchema.userEntitlements.userId, userId),
  });
}

async function advanceExpiredEntitlementPeriod(
  postgres: PostgresBinding,
  row: UserEntitlementRow,
  now: Date,
): Promise<EntitlementPeriodAdvanceResult> {
  const activePeriod = resolveActivePeriod(
    row.currentPeriodStart,
    row.currentPeriodEnd,
    now,
  );
  if (!activePeriod.advanced) {
    return { status: "current", row };
  }

  const db = createGlobalDb(postgres, { schema: globalSchema });
  const [updated] = await db
    .update(globalSchema.userEntitlements)
    .set({
      currentPeriodStart: activePeriod.currentPeriodStart,
      currentPeriodEnd: activePeriod.currentPeriodEnd,
      updatedAt: now,
    })
    .where(
      and(
        eq(globalSchema.userEntitlements.userId, row.userId),
        eq(
          globalSchema.userEntitlements.currentPeriodStart,
          row.currentPeriodStart,
        ),
        eq(
          globalSchema.userEntitlements.currentPeriodEnd,
          row.currentPeriodEnd,
        ),
      ),
    )
    .returning();

  if (!updated) {
    return { status: "stale" };
  }

  return { status: "advanced", row: updated };
}

export async function advanceExpiredEntitlementPeriodForTest(
  postgres: PostgresBinding,
  row: UserEntitlementRow,
  now: Date,
): Promise<EntitlementPeriodAdvanceStatus> {
  return (await advanceExpiredEntitlementPeriod(postgres, row, now)).status;
}

export async function createDefaultFreeEntitlement(
  postgres: PostgresBinding,
  userId: string,
  now = new Date(),
): Promise<void> {
  const db = createGlobalDb(postgres, { schema: globalSchema });
  const end = addOneMonth(now);

  await db
    .insert(globalSchema.userEntitlements)
    .values({
      userId,
      plan: "free",
      currentPeriodStart: now,
      currentPeriodEnd: end,
      overrideJson: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
}

export async function setUserEntitlementPlanOverride(
  postgres: PostgresBinding,
  userId: string,
  planOverride: BillingPlan | null,
  now = new Date(),
): Promise<void> {
  const db = createGlobalDb(postgres, { schema: globalSchema });
  const end = addOneMonth(now);
  const existing = await readEntitlementRow(postgres, userId);
  const overrideJson = serializeEntitlementOverride({
    plan: planOverride,
    quota: existing ? parseEntitlementOverride(existing).quota : null,
  });

  await db
    .insert(globalSchema.userEntitlements)
    .values({
      userId,
      plan: "free",
      currentPeriodStart: now,
      currentPeriodEnd: end,
      overrideJson,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: globalSchema.userEntitlements.userId,
      set: {
        overrideJson,
        updatedAt: now,
      },
    });
}

export async function resolveUserEntitlement(
  postgres: PostgresBinding,
  userId: string,
  now = new Date(),
): Promise<ResolvedUserEntitlement> {
  for (;;) {
    let row = await readEntitlementRow(postgres, userId);

    if (!row) {
      await createDefaultFreeEntitlement(postgres, userId, now);
      row = await readEntitlementRow(postgres, userId);
    }

    if (!row) {
      throw new BillingConfigError(
        `Billing entitlement is unavailable for user ${userId}`,
      );
    }

    const entitlement = normalizeEntitlement(row);
    const advanceResult = await advanceExpiredEntitlementPeriod(
      postgres,
      row,
      now,
    );

    if (advanceResult.status === "stale") {
      continue;
    }

    return advanceResult.status === "advanced" && advanceResult.row
      ? normalizeEntitlement(advanceResult.row)
      : entitlement;
  }
}

export function resolvePlanQuota(
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
  entitlement: Pick<ResolvedUserEntitlement, "plan" | "quotaOverride">,
): BillingPlanQuota {
  const quotas = readPlanQuotas(env);
  return mergePlanQuotaOverride(
    quotas[entitlement.plan],
    entitlement.quotaOverride,
  );
}
