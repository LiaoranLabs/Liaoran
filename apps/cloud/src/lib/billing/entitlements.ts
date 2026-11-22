import {
  BillingPlanSchema,
  PLAN_RANK,
  type BillingPlan,
  type BillingPlanQuota,
} from "@liaoran/shared";
import { and, eq } from "drizzle-orm";
import type { GlobalDatabase, PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";
import { PostgresStore } from "../../db/postgres";

import * as globalSchema from "../../db/schema/global";
import {
  BillingConfigError,
  mergePlanQuotaOverride,
  readPlanQuotas,
} from "./config";
import {
  type BillingSubscriptionAccess,
  parseSubscriptionPlan,
  selectActivePaidSubscription,
} from "./subscription-state";

export interface ResolvedUserEntitlement {
  userId: string;
  plan: BillingPlan;
  planOverride: BillingPlan | null;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  quotaOverride: Partial<BillingPlanQuota> | null;
  stripeCustomerId: string | null;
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

function resolveEntitlementPlan(
  row: Pick<UserEntitlementRow, "userId" | "overrideJson">,
  subscriptionPlan: BillingPlan,
): Pick<ResolvedUserEntitlement, "plan" | "planOverride" | "quotaOverride"> {
  const override = parseEntitlementOverride(row);
  const plan =
    override.plan && PLAN_RANK[override.plan] > PLAN_RANK[subscriptionPlan]
      ? override.plan
      : subscriptionPlan;

  return {
    plan,
    planOverride: override.plan,
    quotaOverride: override.quota,
  };
}

function normalizeEntitlement(
  row: UserEntitlementRow,
  subscriptionPlan: BillingPlan,
): ResolvedUserEntitlement {
  const currentPeriodStart = row.currentPeriodStart;
  const currentPeriodEnd = row.currentPeriodEnd;
  return {
    userId: row.userId,
    ...resolveEntitlementPlan(row, subscriptionPlan),
    currentPeriodStart,
    currentPeriodEnd,
    stripeCustomerId: row.stripeCustomerId,
    period: {
      start: currentPeriodStart,
      end: currentPeriodEnd,
    },
  };
}

async function readEntitlementRow(
  postgres: GlobalDatabase,
  userId: string,
): Promise<UserEntitlementRow | undefined> {
  const db = createGlobalDb(postgres, { schema: globalSchema });
  return db.query.userEntitlements.findFirst({
    where: eq(globalSchema.userEntitlements.userId, userId),
  });
}

async function advanceExpiredEntitlementPeriod(
  postgres: GlobalDatabase,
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
  postgres: GlobalDatabase,
  userId: string,
  now = new Date(),
): Promise<void> {
  const db = createGlobalDb(postgres, { schema: globalSchema });
  const end = addOneMonth(now);

  await db
    .insert(globalSchema.userEntitlements)
    .values({
      userId,
      currentPeriodStart: now,
      currentPeriodEnd: end,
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

async function readEntitlementState(
  postgres: GlobalDatabase,
  userId: string,
): Promise<{
  row: UserEntitlementRow | undefined;
  subscriptions: BillingSubscriptionAccess[];
}> {
  const { user, userEntitlements, billingSubscriptions } = globalSchema;
  const rows = await createGlobalDb(postgres)
    .select({
      row: userEntitlements,
      subscription: {
        plan: billingSubscriptions.plan,
        status: billingSubscriptions.status,
        currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
        lifetime: billingSubscriptions.lifetime,
      },
    })
    .from(user)
    .leftJoin(userEntitlements, eq(userEntitlements.userId, user.id))
    .leftJoin(billingSubscriptions, eq(billingSubscriptions.userId, user.id))
    .where(eq(user.id, userId));
  return {
    row: rows[0]?.row ?? undefined,
    subscriptions: rows.flatMap((entry) => entry.subscription ?? []),
  };
}

function activeSubscriptionPlan(
  subscriptions: readonly BillingSubscriptionAccess[],
  now: Date,
): BillingPlan {
  return parseSubscriptionPlan(
    selectActivePaidSubscription(subscriptions, now)?.plan ?? "free",
  );
}

export async function resolveUserPlan(
  store: PostgresStore,
  userId: string,
): Promise<BillingPlan> {
  const { row, subscriptions } = await readEntitlementState(store, userId);
  return resolveEntitlementPlan(
    row ?? { userId, overrideJson: null },
    activeSubscriptionPlan(subscriptions, new Date()),
  ).plan;
}

export function resolveUserEntitlement(
  postgres: PostgresBinding,
  userId: string,
  now = new Date(),
  options: { subscriptions?: readonly BillingSubscriptionAccess[] } = {},
): Promise<ResolvedUserEntitlement> {
  const store = new PostgresStore(postgres);
  return store.transaction(async () => {
    const state = options.subscriptions
      ? {
          row: await readEntitlementRow(store, userId),
          subscriptions: options.subscriptions,
        }
      : await readEntitlementState(store, userId);
    const subscriptionPlan = activeSubscriptionPlan(state.subscriptions, now);
    let row = state.row;
    for (;;) {
      if (!row) {
        await createDefaultFreeEntitlement(store, userId, now);
        row = await readEntitlementRow(store, userId);
      }

      if (!row) {
        throw new BillingConfigError(
          `Billing entitlement is unavailable for user ${userId}`,
        );
      }

      const advanceResult = await advanceExpiredEntitlementPeriod(
        store,
        row,
        now,
      );

      if (advanceResult.status !== "stale") {
        return normalizeEntitlement(advanceResult.row ?? row, subscriptionPlan);
      }

      row = await readEntitlementRow(store, userId);
    }
  });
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
