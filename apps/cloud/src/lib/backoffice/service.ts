import {
  type BillingSubscriptionSummary,
  type BillingPlan,
  type BackofficeUsageSnapshot,
  type BackofficeUserDetailResponse,
  type BackofficeUserListItem,
  type BackofficeUserListQuery,
  type BackofficeUserListResponse,
  type BackofficeUserSortBy,
} from "@liaoran/shared";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  like,
  lt,
  lte,
  or,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as control from "../../db/control/schema";
import { setUserEntitlementPlanOverride } from "../billing/entitlements";
import {
  type BillingSubscriptionRow,
  selectActivePaidSubscriptionSummaries,
  selectBillingSubscriptionSummary,
} from "../billing/subscriptions";
import { BackofficeHttpError } from "./admin";
import { resolveBackofficeEffectiveEntitlement } from "./entitlements";

type UserRow = typeof control.user.$inferSelect;
type UsageRow = typeof control.userUsageSnapshots.$inferSelect;
type UserTimestampSortBy = BackofficeUserSortBy;
type ListCursor = {
  sortValue: Date | null;
  id: string;
};
type UserCandidate = {
  user: UserRow;
  sortValue: Date | null;
};
type SubscriptionPreloads = {
  activeByUserId: Map<string, BillingSubscriptionSummary[]>;
  selectedByUserId: Map<string, BillingSubscriptionSummary>;
};

function iso(value: Date): string {
  return value.toISOString();
}

function sortedDate(user: UserRow, sortBy: UserTimestampSortBy): Date {
  return sortBy === "updatedAt" ? user.updatedAt : user.createdAt;
}

function encodeCursor(cursor: ListCursor, sortBy: BackofficeUserSortBy): string {
  return btoa(
    JSON.stringify({
      sortBy,
      sortValue: cursor.sortValue ? cursor.sortValue.getTime() : null,
      id: cursor.id,
    }),
  );
}

function decodeCursor(value: string | undefined): ListCursor | null {
  if (!value) return null;
  let raw: string;
  try {
    raw = atob(value);
  } catch {
    throw new BackofficeHttpError(422, "invalid cursor");
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed === "object" && parsed !== null) {
      const rawSortValue =
        "sortValue" in parsed ? parsed.sortValue : parsed.createdAt;
      if (rawSortValue === null && typeof parsed.id === "string") {
        return { sortValue: null, id: parsed.id };
      }
      const sortValue =
        typeof rawSortValue === "number" ? new Date(rawSortValue) : null;
      if (
        sortValue &&
        Number.isFinite(sortValue.getTime()) &&
        typeof parsed.id === "string"
      ) {
        return { sortValue, id: parsed.id };
      }
    }
  } catch {
    // fall through to the invalid-cursor error
  }
  throw new BackofficeHttpError(422, "invalid cursor");
}

function parseDateBound(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function userSummary(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    image: user.image,
    doId: user.doId ?? null,
    createdAt: iso(user.createdAt),
    updatedAt: iso(user.updatedAt),
  };
}

function usageSnapshot(
  row: UsageRow | undefined,
): BackofficeUsageSnapshot | null {
  if (!row) return null;
  return {
    periodStart: iso(row.periodStart),
    periodEnd: iso(row.periodEnd),
    plan:
      row.plan === "free" || row.plan === "pro" || row.plan === "max"
        ? row.plan
        : null,
    aiCreditsUsed: row.aiCreditsUsed,
    aiInputTokens: row.aiInputTokens,
    aiOutputTokens: row.aiOutputTokens,
    aiCacheReadTokens: row.aiCacheReadTokens,
    aiCost: row.aiCost,
    aiRunCount: row.aiRunCount,
    workspaceBytesSnapshot: row.workspaceBytesSnapshot,
    workspaceSnapshotAt: row.workspaceSnapshotAt?.toISOString() ?? null,
    syncedAt: row.syncedAt.toISOString(),
  };
}

async function getExistingUser(
  db: ReturnType<typeof drizzle<typeof control>>,
  userId: string,
): Promise<UserRow> {
  const user = await db.query.user.findFirst({
    where: eq(control.user.id, userId),
  });
  if (!user) throw new BackofficeHttpError(404, "user not found");
  return user;
}

async function latestUsage(
  db: ReturnType<typeof drizzle<typeof control>>,
  userId: string,
): Promise<UsageRow | undefined> {
  return db.query.userUsageSnapshots.findFirst({
    where: eq(control.userUsageSnapshots.userId, userId),
    orderBy: [desc(control.userUsageSnapshots.syncedAt)],
  });
}

async function latestUsageByUser(
  db: ReturnType<typeof drizzle<typeof control>>,
  userIds: string[],
): Promise<Map<string, UsageRow>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.query.userUsageSnapshots.findMany({
    where: inArray(control.userUsageSnapshots.userId, userIds),
    orderBy: [desc(control.userUsageSnapshots.syncedAt)],
  });
  const latest = new Map<string, UsageRow>();
  for (const row of rows) {
    if (!latest.has(row.userId)) {
      latest.set(row.userId, row);
    }
  }
  return latest;
}

async function subscriptionPreloadsByUser(
  db: ReturnType<typeof drizzle<typeof control>>,
  userIds: string[],
): Promise<SubscriptionPreloads> {
  const activeByUserId = new Map<string, BillingSubscriptionSummary[]>();
  const selectedByUserId = new Map<string, BillingSubscriptionSummary>();
  if (userIds.length === 0) {
    return { activeByUserId, selectedByUserId };
  }

  const rows = await db.query.billingSubscriptions.findMany({
    where: inArray(control.billingSubscriptions.userId, userIds),
  });
  const rowsByUserId = new Map<string, BillingSubscriptionRow[]>();
  for (const row of rows) {
    const current = rowsByUserId.get(row.userId);
    if (current) {
      current.push(row);
    } else {
      rowsByUserId.set(row.userId, [row]);
    }
  }

  for (const [userId, userRows] of rowsByUserId) {
    const selected = selectBillingSubscriptionSummary(userRows);
    if (selected) selectedByUserId.set(userId, selected);
    activeByUserId.set(userId, selectActivePaidSubscriptionSummaries(userRows));
  }

  return { activeByUserId, selectedByUserId };
}

async function buildListItem(input: {
  controlDb: D1Database;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  user: UserRow;
  usage: UsageRow | null;
  subscription: BillingSubscriptionSummary | null;
  activeSubscriptions: BillingSubscriptionSummary[];
  now: Date;
}): Promise<BackofficeUserListItem> {
  const entitlement = await resolveBackofficeEffectiveEntitlement({
    controlDb: input.controlDb,
    env: input.env,
    userId: input.user.id,
    now: input.now,
    activeSubscriptions: input.activeSubscriptions,
  });

  return {
    user: userSummary(input.user),
    effectivePlan: entitlement.effectivePlan,
    effectiveSource: entitlement.effectiveSource,
    subscription: input.subscription,
    usage: usageSnapshot(input.usage ?? undefined),
    updatedAt: iso(input.user.updatedAt),
  };
}

function matchesListFilters(
  item: BackofficeUserListItem,
  query: BackofficeUserListQuery,
): boolean {
  if (query.plan && item.effectivePlan !== query.plan) return false;
  if (query.provider) {
    if (query.provider === "none") {
      if (item.subscription) return false;
    } else if (item.subscription?.provider !== query.provider) {
      return false;
    }
  }
  return true;
}

async function fetchUsersByUserTimestamp(input: {
  db: ReturnType<typeof drizzle<typeof control>>;
  scanCursor: ListCursor | null;
  sortBy: UserTimestampSortBy;
  createdFrom: Date | null;
  createdTo: Date | null;
  search: string | undefined;
  batchSize: number;
}): Promise<UserCandidate[]> {
  const sortColumn =
    input.sortBy === "updatedAt" ? control.user.updatedAt : control.user.createdAt;
  const users = await input.db.query.user.findMany({
    where: and(
      input.scanCursor
        ? input.scanCursor.id && input.scanCursor.sortValue
          ? or(
              lt(sortColumn, input.scanCursor.sortValue),
              and(
                eq(sortColumn, input.scanCursor.sortValue),
                lt(control.user.id, input.scanCursor.id),
              ),
            )
          : input.scanCursor.sortValue
            ? lt(sortColumn, input.scanCursor.sortValue)
            : undefined
        : undefined,
      input.createdFrom ? gte(control.user.createdAt, input.createdFrom) : undefined,
      input.createdTo ? lte(control.user.createdAt, input.createdTo) : undefined,
      input.search
        ? or(
            like(control.user.email, `%${input.search}%`),
            like(control.user.name, `%${input.search}%`),
            like(control.user.id, `%${input.search}%`),
          )
        : undefined,
    ),
    orderBy: [desc(sortColumn), desc(control.user.id)],
    limit: input.batchSize,
  });
  return users.map((user) => ({
    user,
    sortValue: sortedDate(user, input.sortBy),
  }));
}

export async function listBackofficeUsers(input: {
  controlDb: D1Database;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  query: BackofficeUserListQuery;
  now?: Date;
}): Promise<BackofficeUserListResponse> {
  const now = input.now ?? new Date();
  const db = drizzle(input.controlDb, { schema: control });
  const limit = Math.max(1, Math.min(input.query.limit ?? 50, 100));
  let scanCursor = decodeCursor(input.query.cursor);
  const createdFrom = parseDateBound(input.query.createdFrom);
  const createdTo = parseDateBound(input.query.createdTo);
  const search = input.query.search?.trim();
  const sortBy = input.query.sortBy ?? "createdAt";
  const batchSize = Math.min(100, Math.max(limit * 2, 50));

  const items: BackofficeUserListItem[] = [];
  let lastReturnedCursor: ListCursor | null = null;
  let hasMoreRawCandidates = false;

  for (;;) {
    const candidates = await fetchUsersByUserTimestamp({
      db,
      scanCursor,
      sortBy,
      createdFrom,
      createdTo,
      search,
      batchSize,
    });

    const userIds = candidates.map((candidate) => candidate.user.id);
    const [usageByUserId, subscriptionPreloads] = await Promise.all([
      latestUsageByUser(db, userIds),
      subscriptionPreloadsByUser(db, userIds),
    ]);

    for (const [index, candidate] of candidates.entries()) {
      const itemInput = {
        controlDb: input.controlDb,
        env: input.env,
        user: candidate.user,
        usage: usageByUserId.get(candidate.user.id) ?? null,
        subscription:
          subscriptionPreloads.selectedByUserId.get(candidate.user.id) ?? null,
        activeSubscriptions:
          subscriptionPreloads.activeByUserId.get(candidate.user.id) ?? [],
        now,
      };
      const item = await buildListItem(itemInput);
      if (matchesListFilters(item, input.query)) {
        items.push(item);
        lastReturnedCursor = {
          sortValue: candidate.sortValue,
          id: candidate.user.id,
        };
        hasMoreRawCandidates =
          candidates.length > index + 1 || candidates.length === batchSize;
      }
      if (items.length >= limit) break;
    }
    if (items.length >= limit) break;
    if (candidates.length < batchSize) {
      hasMoreRawCandidates = false;
      break;
    }

    const lastScannedRow = candidates[candidates.length - 1];
    scanCursor = {
      sortValue: lastScannedRow.sortValue,
      id: lastScannedRow.user.id,
    };
  }

  return {
    items,
    nextCursor:
      lastReturnedCursor && hasMoreRawCandidates
        ? encodeCursor(lastReturnedCursor, sortBy)
        : null,
  };
}

export async function getBackofficeUserDetail(input: {
  controlDb: D1Database;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  now?: Date;
}): Promise<BackofficeUserDetailResponse> {
  const now = input.now ?? new Date();
  const db = drizzle(input.controlDb, { schema: control });
  const user = await getExistingUser(db, input.userId);
  const [entitlement, usage] = await Promise.all([
    resolveBackofficeEffectiveEntitlement({
      controlDb: input.controlDb,
      env: input.env,
      userId: input.userId,
      now,
    }),
    latestUsage(db, input.userId),
  ]);

  return {
    user: userSummary(user),
    entitlement,
    usage: usageSnapshot(usage),
  };
}

export async function setBackofficeUserPlanOverride(input: {
  controlDb: D1Database;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  plan: BillingPlan;
  now?: Date;
}): Promise<BackofficeUserDetailResponse> {
  const now = input.now ?? new Date();
  const db = drizzle(input.controlDb, { schema: control });
  await getExistingUser(db, input.userId);
  // "free" clears the grant: the override is a floor on the effective
  // plan, so it can never demote below an active paid subscription.
  await setUserEntitlementPlanOverride(
    input.controlDb,
    input.userId,
    input.plan === "free" ? null : input.plan,
    now,
  );

  return getBackofficeUserDetail({
    controlDb: input.controlDb,
    env: input.env,
    userId: input.userId,
    now,
  });
}
