import {
  type BackofficeAccountStatus,
  type BackofficeUsage,
  type BackofficeUserDetailResponse,
  type BackofficeUserListItem,
  type BackofficeUserListQuery,
  type BackofficeUserListResponse,
  type BackofficeUserSortBy,
  type BillingPlan,
} from "@liaoran/shared";
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PostgresBinding } from "../../db";
import { createGlobalDb } from "../../db";
import { PostgresStore, type SqlRow } from "../../db/postgres";

import * as globalSchema from "../../db/schema/global";
import { setUserEntitlementPlanOverride } from "../billing/entitlements";
import {
  type BillingSubscriptionRow,
  selectBillingSubscriptionSummary,
} from "../billing/subscriptions";
import { mapConcurrent } from "../map-concurrent";
import { BackofficeHttpError } from "./admin";
import { resolveBackofficeEffectiveEntitlement } from "./entitlements";

type UserRow = typeof globalSchema.user.$inferSelect;
type UsageRow = BackofficeUsage & { userId: string };
type UserTimestampSortBy = BackofficeUserSortBy;
type ListCursor = {
  sortValue: Date | null;
  id: string;
};
type UserCandidate = {
  user: UserRow;
  sortValue: Date | null;
};

function iso(value: Date): string {
  return value.toISOString();
}

function sortedDate(user: UserRow, sortBy: UserTimestampSortBy): Date {
  return sortBy === "updatedAt" ? user.updatedAt : user.createdAt;
}

function encodeCursor(
  cursor: ListCursor,
  sortBy: BackofficeUserSortBy,
): string {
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
  } catch {}
  throw new BackofficeHttpError(422, "invalid cursor");
}

function parseDateBound(value: string | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function userSummary(user: UserRow, ownerEmails: Map<string, string | null>) {
  return {
    id: user.id,
    kind: user.kind,
    ownerUserId: user.ownerUserId,
    ownerEmail: ownerEmails.get(user.ownerUserId ?? "") ?? null,
    email: user.email,
    name: user.name,
    image: user.image,
    doId: user.doId ?? null,
    createdAt: iso(user.createdAt),
    updatedAt: iso(user.updatedAt),
    deletion: user.deletionRequestedAt
      ? {
          requestedAt: iso(user.deletionRequestedAt),
          purgeAfter: iso(user.deletionPurgeAfter ?? user.deletionRequestedAt),
          processingAt: user.deletionProcessingAt
            ? iso(user.deletionProcessingAt)
            : null,
          completedAt:
            user.deletionCompletedAt || user.deletedAt
              ? iso(user.deletionCompletedAt ?? user.deletedAt!)
              : null,
        }
      : null,
  };
}

function usageSummary(row: UsageRow | undefined): BackofficeUsage | null {
  if (!row) return null;
  return {
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    aiCreditsUsed: row.aiCreditsUsed,
    aiPurchasedCreditsUsed: row.aiPurchasedCreditsUsed,
    aiInputTokens: row.aiInputTokens,
    aiOutputTokens: row.aiOutputTokens,
    aiCacheReadTokens: row.aiCacheReadTokens,
    aiCost: row.aiCost,
    aiRunCount: row.aiRunCount,
    workspaceBytesSnapshot: row.workspaceBytesSnapshot,
    workspaceSnapshotAt: row.workspaceSnapshotAt,
    updatedAt: row.updatedAt,
  };
}

async function getExistingUser(
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>,
  userId: string,
): Promise<UserRow> {
  const user = await db.query.user.findFirst({
    where: eq(globalSchema.user.id, userId),
  });
  if (!user) throw new BackofficeHttpError(404, "user not found");
  return user;
}

async function ownerEmailsOf(
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>,
  users: readonly UserRow[],
): Promise<Map<string, string | null>> {
  const ownerIds = users.flatMap((user) => user.ownerUserId ?? []);
  if (!ownerIds.length) return new Map();
  const owners = await db
    .select({ id: globalSchema.user.id, email: globalSchema.user.email })
    .from(globalSchema.user)
    .where(inArray(globalSchema.user.id, ownerIds));
  return new Map(owners.map((owner) => [owner.id, owner.email]));
}

const USAGE_FIELDS = `usage.period_start AS "periodStart",
       usage.period_end AS "periodEnd",
       usage.ai_credits_used AS "aiCreditsUsed",
       usage.ai_purchased_credits_used AS "aiPurchasedCreditsUsed",
       usage.ai_input_tokens AS "aiInputTokens",
       usage.ai_output_tokens AS "aiOutputTokens",
       usage.ai_cache_read_tokens AS "aiCacheReadTokens",
       usage.ai_cost AS "aiCost",
       usage.ai_run_count AS "aiRunCount",
       usage.workspace_bytes_snapshot AS "workspaceBytesSnapshot",
       usage.workspace_snapshot_at AS "workspaceSnapshotAt",
       usage.updated_at AS "updatedAt"`;
const USAGE_HISTORY_PERIODS = 24;
const ENTITLEMENT_READ_CONCURRENCY = 6;

function readUsage<Row extends SqlRow>(
  postgres: PostgresBinding,
  query: string,
  users: string | string[],
): Promise<Row[]> {
  const store = new PostgresStore(postgres);
  return store.transaction(async () => {
    // The admin guard authorizes this read; the flag only affects usage SELECTs
    // and expires with this read-only transaction. All queries use liaoran_app.
    await store.sql.exec("SET TRANSACTION READ ONLY");
    await store.sql.exec("SET LOCAL app.backoffice_usage_read = 'on'");
    return store.sql.exec<Row>(query, users);
  });
}

async function latestUsageByUser(
  postgres: PostgresBinding,
  userIds: string[],
): Promise<Map<string, UsageRow>> {
  if (userIds.length === 0) return new Map();
  const rows = await readUsage<UsageRow>(
    postgres,
    `SELECT DISTINCT ON (owner.id)
       owner.id AS "userId",
       ${USAGE_FIELDS}
     FROM "user" AS owner
     JOIN usage_periods AS usage ON usage.tenant_key = owner.id
     LEFT JOIN user_entitlements AS entitlement ON entitlement.user_id = owner.id
     WHERE owner.id = ANY($1::text[])
       AND (entitlement.user_id IS NULL
         OR usage.period_start::timestamptz <= entitlement.current_period_start)
     ORDER BY owner.id, usage.period_start DESC, usage.period_end DESC,
              usage.updated_at DESC`,
    userIds,
  );
  return new Map(rows.map((row) => [row.userId, row]));
}

function usageHistory(
  postgres: PostgresBinding,
  userId: string,
): Promise<BackofficeUsage[]> {
  return readUsage(
    postgres,
    `SELECT ${USAGE_FIELDS}
     FROM usage_periods AS usage
     WHERE usage.tenant_key = $1
     ORDER BY usage.period_start DESC
     LIMIT ${USAGE_HISTORY_PERIODS}`,
    userId,
  );
}

async function subscriptionsByUser(
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>,
  userIds: string[],
): Promise<Map<string, BillingSubscriptionRow[]>> {
  const rowsByUserId = new Map<string, BillingSubscriptionRow[]>();
  if (userIds.length === 0) return rowsByUserId;

  const rows = await db.query.billingSubscriptions.findMany({
    where: inArray(globalSchema.billingSubscriptions.userId, userIds),
    columns: { rawStatusJson: false },
  });
  for (const row of rows) {
    const current = rowsByUserId.get(row.userId);
    if (current) {
      current.push(row);
    } else {
      rowsByUserId.set(row.userId, [row]);
    }
  }

  return rowsByUserId;
}

async function buildListItem(input: {
  postgres: PostgresBinding;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  user: UserRow;
  ownerEmails: Map<string, string | null>;
  usage: UsageRow | null;
  subscriptions: readonly BillingSubscriptionRow[];
  now: Date;
}): Promise<BackofficeUserListItem> {
  const entitlement = await resolveBackofficeEffectiveEntitlement({
    postgres: input.postgres,
    env: input.env,
    userId: input.user.id,
    now: input.now,
    subscriptions: input.subscriptions,
  });

  return {
    user: userSummary(input.user, input.ownerEmails),
    effectivePlan: entitlement.effectivePlan,
    effectiveSource: entitlement.effectiveSource,
    subscription: selectBillingSubscriptionSummary(input.subscriptions, input.now),
    usage: usageSummary(input.usage ?? undefined),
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
  if (query.source && item.effectiveSource !== query.source) return false;
  if (query.usage) {
    const used = (item.usage?.aiRunCount ?? 0) > 0;
    if (used !== (query.usage === "used")) return false;
  }
  return true;
}

function accountStatusCondition(
  status: BackofficeAccountStatus,
): SQL | undefined {
  const { user } = globalSchema;
  if (status === "active") return isNull(user.deletionRequestedAt);
  const completed = or(
    isNotNull(user.deletionCompletedAt),
    isNotNull(user.deletedAt),
  );
  if (status === "deleted") {
    return and(isNotNull(user.deletionRequestedAt), completed);
  }
  return and(
    isNotNull(user.deletionRequestedAt),
    isNull(user.deletionCompletedAt),
    isNull(user.deletedAt),
    status === "deleting"
      ? isNotNull(user.deletionProcessingAt)
      : isNull(user.deletionProcessingAt),
  );
}

function searchCondition(
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>,
  search: string,
): SQL | undefined {
  const { user } = globalSchema;
  const owner = alias(user, "owner");
  const pattern = `%${search}%`;
  return or(
    ilike(user.email, pattern),
    ilike(user.name, pattern),
    ilike(user.id, pattern),
    inArray(
      user.ownerUserId,
      db.select({ id: owner.id }).from(owner).where(ilike(owner.email, pattern)),
    ),
  );
}

type UserListFilter = {
  createdFrom: Date | null;
  createdTo: Date | null;
  search: string | undefined;
  kind: BackofficeUserListQuery["kind"];
  status: BackofficeUserListQuery["status"];
};

function userListCondition(
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>,
  filter: UserListFilter,
): SQL | undefined {
  const { user } = globalSchema;
  return and(
    filter.createdFrom ? gte(user.createdAt, filter.createdFrom) : undefined,
    filter.createdTo ? lte(user.createdAt, filter.createdTo) : undefined,
    filter.search ? searchCondition(db, filter.search) : undefined,
    filter.kind ? eq(user.kind, filter.kind) : undefined,
    filter.status ? accountStatusCondition(filter.status) : undefined,
  );
}

async function countUsers(
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>,
  filter: UserListFilter,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(globalSchema.user)
    .where(userListCondition(db, filter));
  return row?.count ?? 0;
}

async function fetchUsersByUserTimestamp(input: {
  db: ReturnType<typeof createGlobalDb<typeof globalSchema>>;
  scanCursor: ListCursor | null;
  sortBy: UserTimestampSortBy;
  filter: UserListFilter;
  batchSize: number;
}): Promise<UserCandidate[]> {
  const sortColumn =
    input.sortBy === "updatedAt"
      ? globalSchema.user.updatedAt
      : globalSchema.user.createdAt;
  const users = await input.db.query.user.findMany({
    where: and(
      input.scanCursor
        ? input.scanCursor.id && input.scanCursor.sortValue
          ? or(
              lt(sortColumn, input.scanCursor.sortValue),
              and(
                eq(sortColumn, input.scanCursor.sortValue),
                lt(globalSchema.user.id, input.scanCursor.id),
              ),
            )
          : input.scanCursor.sortValue
            ? lt(sortColumn, input.scanCursor.sortValue)
            : undefined
        : undefined,
      userListCondition(input.db, input.filter),
    ),
    orderBy: [desc(sortColumn), desc(globalSchema.user.id)],
    limit: input.batchSize,
  });
  return users.map((user) => ({
    user,
    sortValue: sortedDate(user, input.sortBy),
  }));
}

export async function listBackofficeUsers(input: {
  postgres: PostgresBinding;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  query: BackofficeUserListQuery;
  now?: Date;
}): Promise<BackofficeUserListResponse> {
  const now = input.now ?? new Date();
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const limit = Math.max(1, Math.min(input.query.limit ?? 50, 100));
  let scanCursor = decodeCursor(input.query.cursor);
  const filter: UserListFilter = {
    createdFrom: parseDateBound(input.query.createdFrom),
    createdTo: parseDateBound(input.query.createdTo),
    search: input.query.search?.trim(),
    kind: input.query.kind,
    status: input.query.status,
  };
  const { plan, provider, source, usage } = input.query;
  const filtersBuiltItems = Boolean(plan || provider || source || usage);
  const batchSize = filtersBuiltItems
    ? Math.min(100, Math.max(limit * 2, 50))
    : limit + 1;
  const totalPromise =
    scanCursor || filtersBuiltItems
      ? null
      : countUsers(db, filter).catch(() => null);
  const sortBy = input.query.sortBy ?? "createdAt";

  const items: BackofficeUserListItem[] = [];
  let lastReturnedCursor: ListCursor | null = null;
  let hasMoreRawCandidates = false;

  for (;;) {
    const candidates = await fetchUsersByUserTimestamp({
      db,
      scanCursor,
      sortBy,
      filter,
      batchSize,
    });

    const userIds = candidates.map((candidate) => candidate.user.id);
    const [usageByUserId, subscriptionPreloads, ownerEmails] =
      await Promise.all([
        latestUsageByUser(input.postgres, userIds),
        subscriptionsByUser(db, userIds),
        ownerEmailsOf(
          db,
          candidates.map((candidate) => candidate.user),
        ),
      ]);

    const built = await mapConcurrent(
      candidates,
      ENTITLEMENT_READ_CONCURRENCY,
      (candidate) =>
        buildListItem({
          postgres: input.postgres,
          env: input.env,
          user: candidate.user,
          ownerEmails,
          usage: usageByUserId.get(candidate.user.id) ?? null,
          subscriptions: subscriptionPreloads.get(candidate.user.id) ?? [],
          now,
        }),
    );

    for (const [index, candidate] of candidates.entries()) {
      const item = built[index];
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
    total: await totalPromise,
    nextCursor:
      lastReturnedCursor && hasMoreRawCandidates
        ? encodeCursor(lastReturnedCursor, sortBy)
        : null,
  };
}

export async function getBackofficeUserDetail(input: {
  postgres: PostgresBinding;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  now?: Date;
}): Promise<BackofficeUserDetailResponse> {
  const now = input.now ?? new Date();
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  const user = await getExistingUser(db, input.userId);
  const [ownerEmails, entitlement, usage, periods, payments] =
    await Promise.all([
      ownerEmailsOf(db, [user]),
      resolveBackofficeEffectiveEntitlement({
        postgres: input.postgres,
        env: input.env,
        userId: input.userId,
        now,
      }),
      latestUsageByUser(input.postgres, [input.userId]),
      usageHistory(input.postgres, input.userId),
      db.query.billingSubscriptionPayments.findMany({
        where: eq(globalSchema.billingSubscriptionPayments.userId, input.userId),
        orderBy: desc(globalSchema.billingSubscriptionPayments.periodStart),
      }),
    ]);

  return {
    user: userSummary(user, ownerEmails),
    entitlement,
    usage: usageSummary(usage.get(input.userId)),
    usageHistory: periods,
    subscriptionPayments: payments.map((payment) => ({
      provider: payment.provider,
      transactionId: payment.providerTransactionId,
      productId: payment.providerProductId,
      periodStart: iso(payment.periodStart),
      periodEnd: iso(payment.periodEnd),
      amount: payment.amount,
      currency: payment.currency,
      environment: payment.environment,
      store: payment.store,
      refundedAt: payment.refundedAt ? iso(payment.refundedAt) : null,
    })),
  };
}

export async function setBackofficeUserPlanOverride(input: {
  postgres: PostgresBinding;
  env: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  userId: string;
  plan: BillingPlan;
  now?: Date;
}): Promise<BackofficeUserDetailResponse> {
  const now = input.now ?? new Date();
  const db = createGlobalDb(input.postgres, { schema: globalSchema });
  await getExistingUser(db, input.userId);

  await setUserEntitlementPlanOverride(
    input.postgres,
    input.userId,
    input.plan === "free" ? null : input.plan,
    now,
  );

  return getBackofficeUserDetail({
    postgres: input.postgres,
    env: input.env,
    userId: input.userId,
    now,
  });
}
