import { env } from "cloudflare:test";
import {
  BackofficeUserDetailResponseSchema,
  BackofficeUserListResponseSchema,
  type BackofficeUserListQuery,
} from "@liaoran/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PostgresBinding } from "../src/db";
import { createGlobalDb } from "../src/db";
import { PostgresStore } from "../src/db/postgres";

import * as globalSchema from "../src/db/schema/global";
import { signAccessToken } from "../src/lib/access-token";
import { requireBackofficeAdmin } from "../src/lib/backoffice/admin";
import {
  getBackofficeUserDetail,
  listBackofficeUsers,
  setBackofficeUserPlanOverride,
} from "../src/lib/backoffice/service";
import { resolveUserEntitlement } from "../src/lib/billing/entitlements";

import { provisionUser } from "../src/lib/provision";
import { setSubscriptionPlan } from "./billing-helpers";

const BILLING_ENV = {
  BILLING_PLAN_QUOTAS_JSON: JSON.stringify({
    free: {
      aiCredits: 0.1,
      agentAutoRunsPerDay: 5,
      workspaceBytes: 1000,
      maxFileBytes: 10,
      maxTasks: 1,
      maxProjects: 1,
      skills: false,
      mcpAccess: false,
      codeExecution: false,
      webAccess: false,
      customAgents: false,
      sandbox: false,
    },
    pro: {
      aiCredits: 3,
      agentAutoRunsPerDay: 50,
      workspaceBytes: 3000,
      maxFileBytes: 30,
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      codeExecution: true,
      webAccess: true,
      customAgents: true,
      sandbox: false,
    },
    max: {
      aiCredits: 15,
      agentAutoRunsPerDay: 500,
      workspaceBytes: 15000,
      maxFileBytes: 150,
      maxTasks: null,
      maxProjects: null,
      skills: true,
      mcpAccess: true,
      codeExecution: true,
      webAccess: true,
      customAgents: true,
      sandbox: true,
    },
  }),
} as unknown as Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;

async function provision(email: string) {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email,
    name: email.split("@")[0],
  });
  return { userId };
}

afterEach(() => vi.restoreAllMocks());

function countingPostgres(postgres: PostgresBinding): {
  postgres: PostgresBinding;
  queries: string[];
} {
  const queries: string[] = [];
  const trace = PostgresStore.prototype.trace;
  vi.spyOn(PostgresStore.prototype, "trace").mockImplementation(function (
    this: PostgresStore,
    sql,
    params,
    execute,
  ) {
    queries.push(sql);
    return trace.call(this, sql, params, execute);
  });
  return { postgres, queries };
}

describe("backoffice admin guard", () => {
  it("accepts an allowlisted canonical email when auth used an access JWT", async () => {
    const { userId } = await provision("Admin@Test.Local");
    const token = await signAccessToken(env, {
      userId,
      sessionId: "s1",
    });
    const admin = await requireBackofficeAdmin(
      { ...env, BACKOFFICE_ADMIN_EMAILS: "admin@test.local" } as Env,
      new Headers({ Cookie: `liaoran_access=${token}` }),
    );

    expect(admin.email).toBe("Admin@Test.Local");
    expect(admin.userId).toBe(userId);
  });

  it("rejects an authenticated user outside the allowlist", async () => {
    const { userId } = await provision("user@test.local");
    const token = await signAccessToken(env, {
      userId,
      sessionId: "s2",
    });

    await expect(
      requireBackofficeAdmin(
        { ...env, BACKOFFICE_ADMIN_EMAILS: "admin@test.local" } as Env,
        new Headers({ Cookie: `liaoran_access=${token}` }),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("backoffice user list", () => {
  it("rejects malformed cursors with a 422 error", async () => {
    await expect(
      listBackofficeUsers({
        postgres: env.HYPERDRIVE,
        env: BILLING_ENV,
        query: {
          cursor: "not-base64!",
          limit: 1,
        },
        now: new Date("2026-06-04T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("rejects legacy numeric cursors outside the Date range", async () => {
    await expect(
      listBackofficeUsers({
        postgres: env.HYPERDRIVE,
        env: BILLING_ENV,
        query: {
          cursor: btoa("999999999999999999999999"),
          limit: 1,
        },
        now: new Date("2026-06-04T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("applies created date bounds before returning users", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const beforeId = crypto.randomUUID();
    const insideId = crypto.randomUUID();
    const afterId = crypto.randomUUID();
    await db.insert(globalSchema.user).values([
      {
        id: beforeId,
        email: `${beforeId}@test.local`,
        emailVerified: false,
        name: "Before",
        image: null,
        createdAt: new Date("2026-05-31T23:59:59Z"),
        updatedAt: new Date("2026-05-31T23:59:59Z"),
      },
      {
        id: insideId,
        email: `${insideId}@test.local`,
        emailVerified: false,
        name: "Inside",
        image: null,
        createdAt: new Date("2026-06-15T00:00:00Z"),
        updatedAt: new Date("2026-06-15T00:00:00Z"),
      },
      {
        id: afterId,
        email: `${afterId}@test.local`,
        emailVerified: false,
        name: "After",
        image: null,
        createdAt: new Date("2026-07-01T00:00:01Z"),
        updatedAt: new Date("2026-07-01T00:00:01Z"),
      },
    ]);

    const response = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        createdFrom: "2026-06-01T00:00:00Z",
        createdTo: "2026-07-01T00:00:00Z",
        limit: 100,
      },
      now: new Date("2026-07-02T00:00:00Z"),
    });

    const ids = response.items.map((item) => item.user.id);
    expect(ids).toContain(insideId);
    expect(ids).not.toContain(beforeId);
    expect(ids).not.toContain(afterId);
  });

  it("searches users by email, name, and id", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const prefix = crypto.randomUUID();
    const nameMatchId = `name-${crypto.randomUUID()}`;
    const idMatchId = `id-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(globalSchema.user).values([
      {
        id: nameMatchId,
        email: `${prefix}+plain@test.local`,
        emailVerified: false,
        name: `Support ${prefix} Lookup`,
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: idMatchId,
        email: `${prefix}+id@test.local`,
        emailVerified: false,
        name: "Unrelated Name",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
    ]);

    const nameResponse = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        search: `Support ${prefix}`,
        limit: 100,
      },
      now: new Date("2026-06-21T00:00:00Z"),
    });

    const idResponse = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        search: idMatchId.slice(0, 16),
        limit: 100,
      },
      now: new Date("2026-06-21T00:00:00Z"),
    });

    expect(nameResponse.items.map((item) => item.user.id)).toContain(
      nameMatchId,
    );
    expect(idResponse.items.map((item) => item.user.id)).toContain(idMatchId);
  });

  it("filters by account type and status and finds teams by owner email", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const prefix = crypto.randomUUID();
    const ownerId = `owner-${prefix}`;
    const teamId = `team-${prefix}`;
    const pendingId = `pending-${prefix}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    const person = {
      emailVerified: false,
      image: null,
      createdAt,
      updatedAt: createdAt,
    };
    await db.insert(globalSchema.user).values([
      { ...person, id: ownerId, email: `${prefix}@test.local`, name: "Owner" },
      {
        ...person,
        id: pendingId,
        email: `${prefix}+pending@test.local`,
        name: "Pending",
        deletionRequestedAt: createdAt,
        deletionPurgeAfter: new Date("2026-07-20T00:00:00Z"),
      },
    ]);
    await db.insert(globalSchema.user).values({
      ...person,
      id: teamId,
      kind: "organization",
      email: null,
      ownerUserId: ownerId,
      name: "Team",
    });

    const list = async (query: Partial<BackofficeUserListQuery>) =>
      (
        await listBackofficeUsers({
          postgres: env.HYPERDRIVE,
          env: BILLING_ENV,
          query: { search: prefix, limit: 100, ...query },
          now: new Date("2026-06-21T00:00:00Z"),
        })
      ).items
        .map((item) => item.user.id)
        .sort();

    expect(await list({})).toEqual([ownerId, pendingId, teamId].sort());
    const total = async (query: Partial<BackofficeUserListQuery>) =>
      (
        await listBackofficeUsers({
          postgres: env.HYPERDRIVE,
          env: BILLING_ENV,
          query: { search: prefix, limit: 1, ...query },
        })
      ).total;
    expect(await total({})).toBe(3);
    expect(await total({ kind: "organization" })).toBe(1);
    expect(await total({ usage: "unused" })).toBeNull();
    expect(await list({ kind: "organization" })).toEqual([teamId]);
    expect(await list({ status: "pending" })).toEqual([pendingId]);
    expect(await list({ status: "active", kind: "person" })).toEqual([ownerId]);
    expect(await list({ status: "deleted" })).toEqual([]);
    expect(await list({ usage: "used" })).toEqual([]);
    expect(await list({ source: "subscription", usage: "unused" })).toHaveLength(
      3,
    );
  });

  it("does not expose a derived last login time", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const prefix = crypto.randomUUID();
    const userId = `updated-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(globalSchema.user).values({
      id: userId,
      email: `${prefix}@test.local`,
      emailVerified: false,
      name: "Updated User",
      image: null,
      createdAt,
      updatedAt: new Date("2026-06-25T00:00:00Z"),
    });

    const response = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 100,
      },
      now: new Date("2026-06-24T00:00:00Z"),
    });
    const item = response.items.find((item) => item.user.id === userId);
    expect(item?.user.updatedAt).toBe("2026-06-25T00:00:00.000Z");
    expect(item?.user).not.toHaveProperty("lastLoginAt");

    const detail = await getBackofficeUserDetail({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      userId,
      now: new Date("2026-06-24T00:00:00Z"),
    });
    expect(detail.user.updatedAt).toBe("2026-06-25T00:00:00.000Z");
    expect(detail.user).not.toHaveProperty("lastLoginAt");
  });

  it("batches billing and usage reads for a listed page of users", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const prefix = crypto.randomUUID();
    const now = new Date("2026-06-26T00:00:00Z");
    const periodStart = new Date("2026-06-01T00:00:00Z");
    const periodEnd = new Date("2026-07-01T00:00:00Z");
    const userIds = [
      `batch-a-${crypto.randomUUID()}`,
      `batch-b-${crypto.randomUUID()}`,
      `batch-c-${crypto.randomUUID()}`,
    ];

    await db.insert(globalSchema.user).values(
      userIds.map((userId, index) => ({
        id: userId,
        // Usage must not depend on DO routing metadata being present.
        doId: index === 0 ? null : env.UserData.idFromName(userId).toString(),
        email: `${prefix}+${index}@test.local`,
        emailVerified: false,
        name: `Batch User ${index}`,
        image: null,
        createdAt: new Date(`2026-06-2${index}T00:00:00Z`),
        updatedAt: new Date(`2026-06-2${index}T00:00:00Z`),
      })),
    );
    await db.insert(globalSchema.userEntitlements).values(
      userIds.map((userId, index) => ({
        userId,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        overrideJson: null,
        createdAt: now,
        updatedAt: now,
      })),
    );
    await db.insert(globalSchema.billingSubscriptions).values({
      id: `stripe:sub-${userIds[0]}`,
      userId: userIds[0],
      provider: "stripe",
      providerCustomerId: null,
      providerSubscriptionId: `sub-${userIds[0]}`,
      providerProductId: "prod_pro",
      plan: "pro",
      status: "active",
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      environment: "test",
      rawStatusJson: null,
      createdAt: now,
      updatedAt: now,
    });
    for (const [index, userId] of userIds.entries()) {
      const store = new PostgresStore(env.HYPERDRIVE, userId);
      await store.sql.exec(
        "INSERT INTO usage_periods (id, period_start, period_end, ai_credits_used, ai_run_count, workspace_bytes_snapshot, workspace_snapshot_at, updated_at, ai_cost) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)",
        crypto.randomUUID(),
        periodStart.toISOString(),
        periodEnd.toISOString(),
        index + 1,
        index,
        100 + index,
        now.toISOString(),
        0.07946663266240003 * (index + 1),
      );
      // A late settlement in an older period must not hide the latest period.
      await store.sql.exec(
        "INSERT INTO usage_periods (id, period_start, period_end, ai_credits_used, updated_at) VALUES ($1, $2, $3, $4, $5)",
        crypto.randomUUID(),
        "2026-05-01T00:00:00.000Z",
        periodStart.toISOString(),
        99,
        "2026-06-27T00:00:00.000Z",
      );
    }

    const counted = countingPostgres(env.HYPERDRIVE);
    const response = await listBackofficeUsers({
      postgres: counted.postgres,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 100,
      },
      now,
    });

    expect(response.items).toHaveLength(3);
    expect(BackofficeUserListResponseSchema.parse(response)).toEqual(response);
    for (const [index, userId] of userIds.entries()) {
      const usage = response.items.find(
        (item) => item.user.id === userId,
      )?.usage;
      expect(usage).toMatchObject({
        periodStart: periodStart.toISOString(),
        aiCreditsUsed: index + 1,
        aiRunCount: index,
        aiCost: 0.07946663266240003 * (index + 1),
        workspaceBytesSnapshot: 100 + index,
        updatedAt: now.toISOString(),
      });
    }
    expect(response.items.map((item) => item.user.id).sort()).toEqual(
      [...userIds].sort(),
    );
    expect(
      counted.queries.filter((query) =>
        query.includes('"billing_subscriptions"'),
      ),
    ).toHaveLength(1);
    expect(
      counted.queries.filter((query) => query.includes("JOIN usage_periods")),
    ).toHaveLength(1);

    for (const item of response.items) {
      const detail = await getBackofficeUserDetail({
        postgres: env.HYPERDRIVE,
        env: BILLING_ENV,
        userId: item.user.id,
        now,
      });
      expect(detail.usage).toEqual(item.usage);
      expect(BackofficeUserDetailResponseSchema.parse(detail)).toEqual(detail);
    }
  });

  it("uses updated timestamp as the last access ordering field", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const prefix = crypto.randomUUID();
    const newerId = `newer-updated-${crypto.randomUUID()}`;
    const olderId = `older-updated-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(globalSchema.user).values([
      {
        id: newerId,
        email: `${prefix}+newer-updated@test.local`,
        emailVerified: false,
        name: "Newer Updated",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-26T00:00:00Z"),
      },
      {
        id: olderId,
        email: `${prefix}+older-updated@test.local`,
        emailVerified: false,
        name: "Older Updated",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-25T00:00:00Z"),
      },
    ]);

    const firstPage = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "updatedAt",
        limit: 2,
      },
      now: new Date("2026-06-27T00:00:00Z"),
    });

    expect(firstPage.items.map((item) => item.user.id)).toEqual([
      newerId,
      olderId,
    ]);
    expect(firstPage.items.map((item) => item.user.updatedAt)).toEqual([
      "2026-06-26T00:00:00.000Z",
      "2026-06-25T00:00:00.000Z",
    ]);
    expect(firstPage.nextCursor).toBeNull();
  });

  it("lets backoffice set a user's baseline plan for testing", async () => {
    const { userId } = await provision(
      `plan-${crypto.randomUUID()}@test.local`,
    );
    const now = new Date("2026-06-28T00:00:00Z");

    const response = await setBackofficeUserPlanOverride({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      userId,
      plan: "max",
      now,
    });

    expect(response.entitlement.effectivePlan).toBe("max");
    expect(response.entitlement.baselinePlan).toBe("max");
    expect(response.entitlement.planOverride).toBe("max");
    expect(response.entitlement.effectiveSource).toBe("baseline_override");
    expect(response.entitlement.quotas.aiCredits).toBe(15);
    expect(response.entitlement.quotas.workspaceBytes).toBe(15000);
  });

  it("keeps an admin plan grant across provider webhook recomputes", async () => {
    const { userId } = await provision(
      `grant-survives-${crypto.randomUUID()}@test.local`,
    );
    const now = new Date("2026-06-28T00:00:00Z");

    await setBackofficeUserPlanOverride({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      userId,
      plan: "max",
      now,
    });

    // A lower-plan subscription event lands afterwards (e.g. a renewal).
    await setSubscriptionPlan(userId, "pro");

    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      userId,
      now,
    );
    expect(entitlement.plan).toBe("max");
    expect(entitlement.planOverride).toBe("max");
  });

  it("does not demote an active paid subscriber below their subscription", async () => {
    const { userId } = await provision(
      `no-demote-${crypto.randomUUID()}@test.local`,
    );
    const now = new Date("2026-06-28T00:00:00Z");

    await setSubscriptionPlan(userId, "pro");

    const response = await setBackofficeUserPlanOverride({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      userId,
      plan: "free",
      now,
    });

    expect(response.entitlement.effectivePlan).toBe("pro");
    expect(response.entitlement.planOverride).toBeNull();
    expect(response.entitlement.effectiveSource).toBe("subscription");
  });

  it("preserves the quota override when setting a plan grant", async () => {
    const { userId } = await provision(
      `keep-quota-${crypto.randomUUID()}@test.local`,
    );
    const now = new Date("2026-06-28T00:00:00Z");
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db
      .update(globalSchema.userEntitlements)
      .set({ overrideJson: JSON.stringify({ aiCredits: 42 }) })
      .where(eq(globalSchema.userEntitlements.userId, userId));

    const response = await setBackofficeUserPlanOverride({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      userId,
      plan: "max",
      now,
    });

    expect(response.entitlement.quotaOverride).toEqual({ aiCredits: 42 });
    expect(response.entitlement.quotas.aiCredits).toBe(42);
    expect(response.entitlement.planOverride).toBe("max");

    // Clearing the grant must also leave the quota keys untouched.
    const cleared = await setBackofficeUserPlanOverride({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      userId,
      plan: "free",
      now,
    });
    expect(cleared.entitlement.planOverride).toBeNull();
    expect(cleared.entitlement.quotaOverride).toEqual({ aiCredits: 42 });

    const row = await db.query.userEntitlements.findFirst({
      where: eq(globalSchema.userEntitlements.userId, userId),
    });
    expect(row?.overrideJson).toBe(JSON.stringify({ aiCredits: 42 }));
  });

  it("uses a stable cursor when users share the same created timestamp", async () => {
    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const prefix = crypto.randomUUID();
    const newestId = `c-${crypto.randomUUID()}`;
    const middleId = `b-${crypto.randomUUID()}`;
    const oldestId = `a-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-03T00:00:00Z");
    await db.insert(globalSchema.user).values([
      {
        id: newestId,
        email: `${prefix}+newest@test.local`,
        emailVerified: false,
        name: "Newest",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: middleId,
        email: `${prefix}+middle@test.local`,
        emailVerified: false,
        name: "Middle",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: oldestId,
        email: `${prefix}+oldest@test.local`,
        emailVerified: false,
        name: "Oldest",
        image: null,
        createdAt,
        updatedAt: createdAt,
      },
    ]);

    const firstPage = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 1,
      },
      now: new Date("2026-06-04T00:00:00Z"),
    });

    expect(firstPage.items.map((item) => item.user.id)).toEqual([newestId]);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = await listBackofficeUsers({
      postgres: env.HYPERDRIVE,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 1,
        cursor: firstPage.nextCursor ?? undefined,
      },
      now: new Date("2026-06-04T00:00:00Z"),
    });

    expect(secondPage.items.map((item) => item.user.id)).toEqual([middleId]);
    expect(secondPage.items.map((item) => item.user.id)).not.toContain(
      oldestId,
    );
  });
});
