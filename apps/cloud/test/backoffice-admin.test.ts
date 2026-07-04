import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import * as control from "../src/db/control/schema";
import { signAccessToken } from "../src/lib/access-token";
import { requireBackofficeAdmin } from "../src/lib/backoffice/admin";
import {
  getBackofficeUserDetail,
  listBackofficeUsers,
} from "../src/lib/backoffice/service";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";

const BILLING_ENV = {
  BILLING_PLAN_QUOTAS_JSON: JSON.stringify({
    free: {
      aiCredits: 0.1,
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

  it("returns the latest session update time separately from user updated time", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const userId = `login-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values({
      id: userId,
      email: `${prefix}@test.local`,
      emailVerified: false,
      name: "Login User",
      image: null,
      createdAt,
      updatedAt: new Date("2026-06-21T00:00:00Z"),
    });
    await db.insert(control.session).values([
      {
        id: crypto.randomUUID(),
        userId,
        token: `older-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-01T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-23T00:00:00Z"),
        updatedAt: new Date("2026-06-22T00:00:00Z"),
      },
      {
        id: crypto.randomUUID(),
        userId,
        token: `newer-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-02T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-22T00:00:00Z"),
        updatedAt: new Date("2026-06-25T00:00:00Z"),
      },
    ]);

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
    expect(item?.user.lastLoginAt).toBe("2026-06-25T00:00:00.000Z");

    const detail = await getBackofficeUserDetail({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      userId,
      now: new Date("2026-06-24T00:00:00Z"),
    });
    expect(detail.user.lastLoginAt).toBe("2026-06-25T00:00:00.000Z");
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
        quotaOverrideJson: null,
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

  it("sorts users by updated timestamp when requested", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const olderId = `older-${crypto.randomUUID()}`;
    const newerId = `newer-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
      {
        id: olderId,
        email: `${prefix}+older@test.local`,
        emailVerified: false,
        name: "Older Update",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-20T01:00:00Z"),
      },
      {
        id: newerId,
        email: `${prefix}+newer@test.local`,
        emailVerified: false,
        name: "Newer Update",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-21T01:00:00Z"),
      },
    ]);

    const response = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "updatedAt",
        limit: 100,
      },
      now: new Date("2026-06-22T00:00:00Z"),
    });

    expect(response.items.map((item) => item.user.id).slice(0, 2)).toEqual([
      newerId,
      olderId,
    ]);
  });

  it("sorts users by latest session update time and keeps never-login users last", async () => {
    const db = drizzle(env.liaoran_control, { schema: control });
    const prefix = crypto.randomUUID();
    const newerLoginId = `newer-login-${crypto.randomUUID()}`;
    const olderLoginId = `older-login-${crypto.randomUUID()}`;
    const neverLoginId = `never-login-${crypto.randomUUID()}`;
    const createdAt = new Date("2026-06-20T00:00:00Z");
    await db.insert(control.user).values([
      {
        id: newerLoginId,
        email: `${prefix}+newer-login@test.local`,
        emailVerified: false,
        name: "Newer Login",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-20T01:00:00Z"),
      },
      {
        id: olderLoginId,
        email: `${prefix}+older-login@test.local`,
        emailVerified: false,
        name: "Older Login",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-25T01:00:00Z"),
      },
      {
        id: neverLoginId,
        email: `${prefix}+never-login@test.local`,
        emailVerified: false,
        name: "Never Login",
        image: null,
        createdAt,
        updatedAt: new Date("2026-06-26T01:00:00Z"),
      },
    ]);
    await db.insert(control.session).values([
      {
        id: crypto.randomUUID(),
        userId: newerLoginId,
        token: `newer-login-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-02T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-24T00:00:00Z"),
        updatedAt: new Date("2026-06-26T00:00:00Z"),
      },
      {
        id: crypto.randomUUID(),
        userId: olderLoginId,
        token: `older-login-${crypto.randomUUID()}`,
        expiresAt: new Date("2026-07-02T00:00:00Z"),
        ipAddress: null,
        userAgent: null,
        createdAt: new Date("2026-06-22T00:00:00Z"),
        updatedAt: new Date("2026-06-25T00:00:00Z"),
      },
    ]);

    const firstPage = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "lastLoginAt",
        limit: 2,
      },
      now: new Date("2026-06-27T00:00:00Z"),
    });

    expect(firstPage.items.map((item) => item.user.id)).toEqual([
      newerLoginId,
      olderLoginId,
    ]);
    expect(firstPage.items.map((item) => item.user.lastLoginAt)).toEqual([
      "2026-06-26T00:00:00.000Z",
      "2026-06-25T00:00:00.000Z",
    ]);
    expect(firstPage.nextCursor).not.toBeNull();

    const secondPage = await listBackofficeUsers({
      controlDb: env.liaoran_control,
      env: BILLING_ENV,
      query: {
        search: prefix,
        sortBy: "lastLoginAt",
        limit: 2,
        cursor: firstPage.nextCursor ?? undefined,
      },
      now: new Date("2026-06-27T00:00:00Z"),
    });

    expect(secondPage.items.map((item) => item.user.id)).toEqual([
      neverLoginId,
    ]);
    expect(secondPage.items[0]?.user.lastLoginAt).toBeNull();
    expect(secondPage.nextCursor).toBeNull();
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
