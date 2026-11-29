import {
  BillingPlanSchema,
  DAY_MS,
  organizationPlanQuota,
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
  isRecentlyLapsedSubscription,
  parseSubscriptionPlan,
  selectActivePaidSubscription,
} from "./subscription-state";

type AccountKind = (typeof globalSchema.user.$inferSelect)["kind"];

export interface ResolvedUserEntitlement {
  userId: string;
  kind: AccountKind;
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

type CreditPeriod = ResolvedUserEntitlement["period"];

const AVERAGE_MONTH_MS = 30.4375 * DAY_MS;

function addMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

export function addOneMonth(date: Date): Date {
  return addMonths(date, 1);
}

function nextMonthlyPeriod(period: CreditPeriod, now: Date): CreditPeriod {
  let { start, end } = period;
  while (end.getTime() <= now.getTime()) {
    start = end;
    end = addOneMonth(end);
  }
  return { start, end };
}

function planCreditPeriod(
  plan: Pick<
    BillingSubscriptionAccess,
    "currentPeriodStart" | "currentPeriodEnd" | "lifetime"
  >,
  now: Date,
): CreditPeriod {
  const start = plan.currentPeriodStart;
  const months = plan.lifetime
    ? Infinity
    : Math.max(
        1,
        Math.round(
          (plan.currentPeriodEnd.getTime() - start.getTime()) /
            AVERAGE_MONTH_MS,
        ),
      );
  let month = 0;
  while (month + 1 < months && addMonths(start, month + 1) <= now) month += 1;
  return {
    start: addMonths(start, month),
    end:
      month + 1 < months ? addMonths(start, month + 1) : plan.currentPeriodEnd,
  };
}

function creditPeriod(
  row: Pick<UserEntitlementRow, "currentPeriodStart" | "currentPeriodEnd">,
  subscriptions: readonly BillingSubscriptionAccess[],
  now: Date,
): CreditPeriod {
  const current = { start: row.currentPeriodStart, end: row.currentPeriodEnd };
  if (now < current.start) return current;
  const paid = selectActivePaidSubscription(subscriptions, now);
  if (!paid) {
    return subscriptions.some((subscription) =>
      isRecentlyLapsedSubscription(subscription, now),
    )
      ? current
      : nextMonthlyPeriod(current, now);
  }
  if (paid.status === "grace") {
    return { start: current.start, end: paid.currentPeriodEnd };
  }
  const plan = planCreditPeriod(paid, now);
  return plan.start <= now ? plan : current;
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
  kind: AccountKind,
  currentPeriodEnd = row.currentPeriodEnd,
): ResolvedUserEntitlement {
  return {
    userId: row.userId,
    kind,
    ...resolveEntitlementPlan(row, subscriptionPlan),
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd,
    stripeCustomerId: row.stripeCustomerId,
    period: {
      start: row.currentPeriodStart,
      end: row.currentPeriodEnd,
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

function isStoredPeriod(row: UserEntitlementRow, period: CreditPeriod): boolean {
  return period.start.getTime() === row.currentPeriodStart.getTime();
}

async function saveEntitlementPeriod(
  postgres: GlobalDatabase,
  row: UserEntitlementRow,
  period: CreditPeriod,
  now: Date,
): Promise<UserEntitlementRow | undefined> {
  const db = createGlobalDb(postgres, { schema: globalSchema });
  const [updated] = await db
    .update(globalSchema.userEntitlements)
    .set({
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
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
  return updated;
}

export async function advanceExpiredEntitlementPeriodForTest(
  postgres: PostgresBinding,
  row: UserEntitlementRow,
  now: Date,
): Promise<EntitlementPeriodAdvanceStatus> {
  const period = creditPeriod(row, [], now);
  if (isStoredPeriod(row, period)) return "current";
  return (await saveEntitlementPeriod(postgres, row, period, now))
    ? "advanced"
    : "stale";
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

interface EntitlementState {
  kind: AccountKind | undefined;
  row: UserEntitlementRow | undefined;
  subscriptions: readonly BillingSubscriptionAccess[];
}

async function readEntitlementState(
  postgres: GlobalDatabase,
  userId: string,
  subscriptions?: readonly BillingSubscriptionAccess[],
): Promise<EntitlementState> {
  const { user, userEntitlements, billingSubscriptions } = globalSchema;
  const db = createGlobalDb(postgres);
  const account = { kind: user.kind, row: userEntitlements };
  const entitlementJoin = eq(userEntitlements.userId, user.id);
  const userFilter = eq(user.id, userId);
  if (subscriptions) {
    const [entry] = await db
      .select(account)
      .from(user)
      .leftJoin(userEntitlements, entitlementJoin)
      .where(userFilter);
    return {
      kind: entry?.kind,
      row: entry?.row ?? undefined,
      subscriptions,
    };
  }

  const rows = await db
    .select({
      ...account,
      subscription: {
        plan: billingSubscriptions.plan,
        status: billingSubscriptions.status,
        currentPeriodStart: billingSubscriptions.currentPeriodStart,
        currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
        lifetime: billingSubscriptions.lifetime,
      },
    })
    .from(user)
    .leftJoin(userEntitlements, entitlementJoin)
    .leftJoin(billingSubscriptions, eq(billingSubscriptions.userId, user.id))
    .where(userFilter);
  return {
    kind: rows[0]?.kind,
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
    let state = await readEntitlementState(store, userId, options.subscriptions);
    const subscriptionPlan = activeSubscriptionPlan(state.subscriptions, now);
    let stored = !options.subscriptions;
    for (;;) {
      const { kind } = state;
      let { row } = state;
      if (!row) {
        await createDefaultFreeEntitlement(store, userId, now);
        row = await readEntitlementRow(store, userId);
      }

      if (!row || !kind) {
        throw new BillingConfigError(
          `Billing entitlement is unavailable for user ${userId}`,
        );
      }

      const period = creditPeriod(row, state.subscriptions, now);
      if (isStoredPeriod(row, period)) {
        return normalizeEntitlement(row, subscriptionPlan, kind, period.end);
      }
      const moved =
        stored && (await saveEntitlementPeriod(store, row, period, now));
      if (moved) return normalizeEntitlement(moved, subscriptionPlan, kind);

      state = await readEntitlementState(store, userId);
      stored = true;
    }
  });
}

export function resolvePlanQuota(
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">,
  entitlement: Pick<ResolvedUserEntitlement, "kind" | "plan" | "quotaOverride">,
): BillingPlanQuota {
  const quota = readPlanQuotas(env)[entitlement.plan];
  const baseQuota =
    entitlement.kind === "organization"
      ? organizationPlanQuota(entitlement.plan, quota)
      : quota;
  return mergePlanQuotaOverride(baseQuota, entitlement.quotaOverride);
}
