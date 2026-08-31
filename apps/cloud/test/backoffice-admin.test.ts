import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import * as control from "../src/db/control/schema";
import { signAccessToken } from "../src/lib/access-token";
import { requireBackofficeAdmin } from "../src/lib/backoffice/admin";
import {
  getBackofficeUserDetail,
  listBackofficeUsers,
  setBackofficeUserPlanOverride,
} from "../src/lib/backoffice/service";
import { resolveUserEntitlement } from "../src/lib/billing/entitlements";
import {
  recomputeUserEntitlementFromBillingSubscriptions,
  upsertBillingSubscription,
} from "../src/lib/billing/subscriptions";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";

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
  const userData = getUserDataManager(env);
  await provisionUser(env.liaoran_control, userData, {
    userId,
    email,
    name: email.split("@")[0],
  });
  return { userId };
}

function countingD1(controlDb: D1Database): {
  controlDb: D1Database;
  queries: string[];
} {
  const queries: string[] = [];
  const proxy = new Proxy(controlDb, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => {
          queries.push(query);
          return target.prepare(query);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as D1Database;
  return { controlDb: proxy, queries };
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
        controlDb: env.liaoran_control,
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
        controlDb: env.liaoran_control,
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
    const db = drizzle(env.liaoran_control, { schema: control });
    const beforeId = crypto.randomUUID();
    const insideId = crypto.randomUUID();
    const afterId = crypto.randomUUID();
    await db.insert(control.user).values([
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
      controlDb: env.liaoran_control,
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
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const nameMatchId = `name-${crypto.randomUUID()}`;
    const idMatchId = `id-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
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
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: `Support ${prefix}`,
        limit: 100,
      },
      now: new Date("2026-06-21T00:00:00Z"),
    });

    const idResponse = await listBackofficeUsers({
      controlDb: env.liaoran_control,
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

  it("does not expose a derived last login time", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const userId = `updated-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values({
      id: userId,
      email: `${prefix}@test.local`,
      emailVerified: false,
      name: "Updated User",
      image: null,
      createdAt,
      updatedAt: new Date("2026-06-25T00:00:00Z"),
    });

    const response = await listBackofficeUsers({
      controlDb: env.liaoran_control,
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
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      userId,
      now: new Date("2026-06-24T00:00:00Z"),
    });
    expect(detail.user.updatedAt).toBe("2026-06-25T00:00:00.000Z");
    expect(detail.user).not.toHaveProperty("lastLoginAt");
  });

  it("batches billing and usage reads for a listed page of users", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const now = new Date("2026-06-26T00:00:00Z");
    const periodStart = new Date("2026-06-01T00:00:00Z");
    const periodEnd = new Date("2026-07-01T00:00:00Z");
    const userIds = [
      `batch-a-${crypto.randomUUID()}`,
      `batch-b-${crypto.randomUUID()}`,
      `batch-c-${crypto.randomUUID()}`,
    ];

    await db.insert(control.user).values(
      userIds.map((userId, index) => ({
        id: userId,
        email: `${prefix}+${index}@test.local`,
        emailVerified: false,
        name: `Batch User ${index}`,
        image: null,
        createdAt: new Date(`2026-06-2${index}T00:00:00Z`),
        updatedAt: new Date(`2026-06-2${index}T00:00:00Z`),
      })),
    );
    await db.insert(control.userEntitlements).values(
      userIds.map((userId, index) => ({
        userId,
        plan: index === 0 ? "pro" : "free",
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        overrideJson: null,
        createdAt: now,
        updatedAt: now,
      })),
    );
    await db.insert(control.billingSubscriptions).values({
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
    await db.insert(control.userUsageSnapshots).values(
      userIds.map((userId, index) => ({
        userId,
        periodStart,
        periodEnd,
        plan: index === 0 ? "pro" : "free",
        aiCreditsUsed: index + 1,
        aiInputTokens: 0,
        aiOutputTokens: 0,
        aiCacheReadTokens: 0,
        aiCost: 0,
        aiRunCount: index,
        workspaceBytesSnapshot: 100 + index,
        workspaceSnapshotAt: now,
        syncedAt: new Date(`2026-06-26T00:0${index}:00Z`),
        createdAt: now,
        updatedAt: now,
      })),
    );

    const counted = countingD1(env.liaoran_control);
    const response = await listBackofficeUsers({
      controlDb: counted.controlDb,
      env: BILLING_ENV,
      query: {
        search: prefix,
        limit: 100,
      },
      now,
    });

    expect(response.items).toHaveLength(3);
    expect(response.items.map((item) => item.user.id).sort()).toEqual(
      [...userIds].sort(),
    );
    expect(
      counted.queries.filter((query) =>
        query.includes('"billing_subscriptions"'),
      ),
    ).toHaveLength(1);
    expect(
      counted.queries.filter((query) =>
        query.includes('"user_usage_snapshots"'),
      ),
    ).toHaveLength(1);
  });

  it("uses updated timestamp as the last access ordering field", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const newerId = `newer-updated-${crypto.randomUUID()}`;
    const olderId = `older-updated-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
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
      controlDb: env.liaoran_control,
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
      controlDb: env.liaoran_control,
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
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      userId,
      plan: "max",
      now,
    });

    // A lower-plan subscription event lands afterwards (e.g. a renewal).
    await upsertBillingSubscription({
      controlDb: env.liaoran_control,
      provider: "stripe",
      userId,
      providerCustomerId: "cus_grant",
      providerSubscriptionId: `sub-${userId}`,
      providerProductId: "prod_pro",
      plan: "pro",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: new Date("2026-07-28T00:00:00Z"),
      environment: "test",
      now,
    });
    await recomputeUserEntitlementFromBillingSubscriptions({
      controlDb: env.liaoran_control,
      userId,
      now,
    });

    const entitlement = await resolveUserEntitlement(
      env.liaoran_control,
      userId,
      now,
    );
    expect(entitlement.plan).toBe("max");
    expect(entitlement.planOverride).toBe("max");

    // The stored plan column stays subscription-derived; the grant is
    // applied at read time.
    const db = drizzle(env.liaoran_control, { schema: control });
    const row = await db.query.userEntitlements.findFirst({
      where: eq(control.userEntitlements.userId, userId),
    });
    expect(row?.plan).toBe("pro");
  });

  it("does not demote an active paid subscriber below their subscription", async () => {
    const { userId } = await provision(
      `no-demote-${crypto.randomUUID()}@test.local`,
    );
    const now = new Date("2026-06-28T00:00:00Z");

    await upsertBillingSubscription({
      controlDb: env.liaoran_control,
      provider: "stripe",
      userId,
      providerCustomerId: "cus_paid",
      providerSubscriptionId: `sub-${userId}`,
      providerProductId: "prod_pro",
      plan: "pro",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: new Date("2026-07-28T00:00:00Z"),
      environment: "test",
      now,
    });
    await recomputeUserEntitlementFromBillingSubscriptions({
      controlDb: env.liaoran_control,
      userId,
      now,
    });

    const response = await setBackofficeUserPlanOverride({
      controlDb: env.liaoran_control,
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
    const db = drizzle(env.liaoran_control, { schema: control });
    await db
      .update(control.userEntitlements)
      .set({ overrideJson: JSON.stringify({ aiCredits: 42 }) })
      .where(eq(control.userEntitlements.userId, userId));

    const response = await setBackofficeUserPlanOverride({
      controlDb: env.liaoran_control,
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
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      userId,
      plan: "free",
      now,
    });
    expect(cleared.entitlement.planOverride).toBeNull();
    expect(cleared.entitlement.quotaOverride).toEqual({ aiCredits: 42 });

    const row = await db.query.userEntitlements.findFirst({
      where: eq(control.userEntitlements.userId, userId),
    });
    expect(row?.overrideJson).toBe(JSON.stringify({ aiCredits: 42 }));
  });

  it("uses a stable cursor when users share the same created timestamp", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const newestId = `c-${crypto.randomUUID()}`;
    const middleId = `b-${crypto.randomUUID()}`;
    const oldestId = `a-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-03T00:00:00Z");
    await db.insert(control.user).values([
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
      controlDb: env.liaoran_control,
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
      controlDb: env.liaoran_control,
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
