import { recordAiUsage } from "../src/lib/billing/ai-usage";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createGlobalDb } from "../src/db";
import { getBackofficeUserDetail } from "../src/lib/backoffice/service";

import { BillingUsageResponseSchema } from "@liaoran/shared";
import * as globalSchema from "../src/db/schema/global";
import * as userSchema from "../src/db/schema/tenant";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { BillingConfigError, readPlanQuotas } from "../src/lib/billing/config";
import {
  advanceExpiredEntitlementPeriodForTest,
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../src/lib/billing/entitlements";
import {
  getOrCreateCurrentUsagePeriod,
  incrementAiUsagePeriod,
  refreshWorkspaceUsageSnapshot,
  refreshWorkspaceUsageSnapshotForUser,
} from "../src/lib/billing/usage-periods";

import { getTenantDb, type TenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { billingRouter } from "../src/routes/billing";
import { readPurchasedCreditBalance } from "../src/lib/billing/credits";
import { seedPurchasedCredits } from "./billing-helpers";

async function createControlUser(userId: string): Promise<void> {
  const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  const now = new Date("2026-06-01T00:00:00.000Z");

  await db.insert(globalSchema.user).values({
    id: userId,
    email: `${userId}@test.local`,
    emailVerified: false,
    name: `Test ${userId.slice(0, 8)}`,
    image: null,
    createdAt: now,
    updatedAt: now,
  });
}

async function createUsageDb(): Promise<TenantDb> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getTenantDb(userId, userData);
}

async function createUsageRouteFixture(): Promise<{
  userId: string;
  db: TenantDb;
  token: string;
}> {
  const userId = crypto.randomUUID();
  const userData = env;
  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  const token = await signAccessToken(env, {
    userId,
    sessionId: "billing-usage-test",
  });

  return {
    userId,
    db: await getTenantDb(userId, userData),
    token,
  };
}

function getBillingUsage(token: string, routeEnv: Env = env) {
  return billingRouter.request(
    "https://example.test/usage",
    {
      headers: {
        Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
      },
    },
    routeEnv,
  );
}

function fakeUserWorkspaceNamespace(totalBytes: number): Env["UserWorkspace"] {
  const namespace = {
    idFromName: (name: string) => name,
    get: () => ({
      __unsafe_ensureInitialized: async () => {},
      getWorkspaceInfo: async () => ({ totalBytes }),
    }),
    jurisdiction: () => namespace,
  };
  return namespace as unknown as Env["UserWorkspace"];
}

async function readBackofficeUsage(userId: string) {
  const detail = await getBackofficeUserDetail({
    postgres: env.HYPERDRIVE,
    env,
    userId,
  });
  return detail.usage;
}

function missingEntitlementsPostgres() {
  return {
    get connectionString(): string {
      throw new Error('relation "user_entitlements" does not exist');
    },
  };
}

async function recordTaskUsage(
  db: TenantDb,
  values: typeof userSchema.agentTasks.$inferInsert,
) {
  const [task] = await db
    .insert(userSchema.agentTasks)
    .values({
      ...values,
      totalCost: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
    })
    .returning();
  await recordAiUsage({
    env,
    db,
    agentTaskId: task.id,
    usage: {
      inputTokens: values.totalInputTokens ?? 0,
      outputTokens: values.totalOutputTokens ?? 0,
      cacheReadTokens: values.totalCacheReadTokens ?? 0,
      cost: values.totalCost ?? 0,
    },
  });
}

describe("billing usage periods", () => {
  it("creates a Free entitlement for newly provisioned users", async () => {
    const userId = crypto.randomUUID();
    const userData = env;

    await provisionUser(userData, {
      userId,
      email: `${userId}@test.local`,
      name: `Test ${userId.slice(0, 8)}`,
    });

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const row = await db.query.userEntitlements.findFirst({
      where: eq(globalSchema.userEntitlements.userId, userId),
    });

    expect(row).toBeDefined();
    expect(row?.plan).toBe("free");
    expect(row?.overrideJson).toBeNull();
    expect(row?.currentPeriodStart).toBeInstanceOf(Date);
    expect(row?.currentPeriodEnd).toBeInstanceOf(Date);
    expect(row?.currentPeriodEnd.getTime()).toBeGreaterThan(
      row?.currentPeriodStart.getTime() ?? 0,
    );
  });

  it("resolves missing entitlements to Free", async () => {
    const userId = crypto.randomUUID();
    const now = new Date("2026-06-15T12:00:00.000Z");
    await createControlUser(userId);

    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      userId,
      now,
    );

    expect(entitlement).toEqual({
      userId,
      plan: "free",
      planOverride: null,
      currentPeriodStart: now,
      currentPeriodEnd: new Date("2026-07-15T12:00:00.000Z"),
      quotaOverride: null,
      period: {
        start: now,
        end: new Date("2026-07-15T12:00:00.000Z"),
      },
    });

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    const row = await db.query.userEntitlements.findFirst({
      where: eq(globalSchema.userEntitlements.userId, userId),
    });
    expect(row?.plan).toBe("free");
  });

  it("advances expired entitlement periods by whole months", async () => {
    const userId = crypto.randomUUID();
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db.insert(globalSchema.userEntitlements).values({
      userId,
      plan: "pro",
      currentPeriodStart: createdAt,
      currentPeriodEnd: new Date("2026-02-01T00:00:00.000Z"),
      overrideJson: null,
      createdAt,
      updatedAt: createdAt,
    });

    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      userId,
      new Date("2026-04-15T00:00:00.000Z"),
    );

    expect(entitlement.currentPeriodStart).toEqual(
      new Date("2026-04-01T00:00:00.000Z"),
    );
    expect(entitlement.currentPeriodEnd).toEqual(
      new Date("2026-05-01T00:00:00.000Z"),
    );

    const row = await db.query.userEntitlements.findFirst({
      where: eq(globalSchema.userEntitlements.userId, userId),
    });
    expect(row?.currentPeriodStart).toEqual(entitlement.currentPeriodStart);
    expect(row?.currentPeriodEnd).toEqual(entitlement.currentPeriodEnd);
  });

  it("advances clipped UTC month-end periods from the previous end", async () => {
    const userId = crypto.randomUUID();
    const createdAt = new Date("2026-01-31T00:00:00.000Z");
    const now = new Date("2026-03-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db.insert(globalSchema.userEntitlements).values({
      userId,
      plan: "free",
      currentPeriodStart: createdAt,
      currentPeriodEnd: new Date("2026-02-28T00:00:00.000Z"),
      overrideJson: null,
      createdAt,
      updatedAt: createdAt,
    });

    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      userId,
      now,
    );

    expect(entitlement.currentPeriodStart).toEqual(
      new Date("2026-02-28T00:00:00.000Z"),
    );
    expect(entitlement.currentPeriodEnd).toEqual(
      new Date("2026-03-28T00:00:00.000Z"),
    );
    expect(entitlement.currentPeriodStart.getTime()).toBeLessThanOrEqual(
      now.getTime(),
    );
    expect(entitlement.currentPeriodEnd.getTime()).toBeGreaterThan(
      now.getTime(),
    );
  });

  it("does not overwrite entitlement periods from stale snapshots", async () => {
    const userId = crypto.randomUUID();
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const concurrentStart = new Date("2026-03-01T00:00:00.000Z");
    const concurrentEnd = new Date("2026-04-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db.insert(globalSchema.userEntitlements).values({
      userId,
      plan: "free",
      currentPeriodStart: createdAt,
      currentPeriodEnd: new Date("2026-02-01T00:00:00.000Z"),
      overrideJson: null,
      createdAt,
      updatedAt: createdAt,
    });
    const staleRow = await db.query.userEntitlements.findFirst({
      where: eq(globalSchema.userEntitlements.userId, userId),
    });
    expect(staleRow).toBeDefined();

    await db
      .update(globalSchema.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: concurrentStart,
        currentPeriodEnd: concurrentEnd,
        updatedAt: new Date("2026-03-01T00:00:00.000Z"),
      })
      .where(eq(globalSchema.userEntitlements.userId, userId));

    const result = await advanceExpiredEntitlementPeriodForTest(
      env.HYPERDRIVE,
      staleRow!,
      new Date("2026-03-15T00:00:00.000Z"),
    );

    expect(result).toBe("stale");
    const row = await db.query.userEntitlements.findFirst({
      where: eq(globalSchema.userEntitlements.userId, userId),
    });
    expect(row?.plan).toBe("pro");
    expect(row?.currentPeriodStart).toEqual(concurrentStart);
    expect(row?.currentPeriodEnd).toEqual(concurrentEnd);
  });

  it("applies entitlement quota overrides over default plan quotas", async () => {
    const userId = crypto.randomUUID();
    const now = new Date("2026-06-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db.insert(globalSchema.userEntitlements).values({
      userId,
      plan: "pro",
      currentPeriodStart: now,
      currentPeriodEnd: new Date("2026-07-01T00:00:00.000Z"),
      overrideJson: JSON.stringify({ aiCredits: 4.5 }),
      createdAt: now,
      updatedAt: now,
    });

    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      userId,
      now,
    );
    const quota = resolvePlanQuota(env, entitlement);

    expect(quota).toEqual({
      ...readPlanQuotas(env).pro,
      aiCredits: 4.5,
    });
  });

  it("fails clearly for invalid entitlement quota overrides", async () => {
    const userId = crypto.randomUUID();
    const now = new Date("2026-06-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
    await db.insert(globalSchema.userEntitlements).values({
      userId,
      plan: "free",
      currentPeriodStart: now,
      currentPeriodEnd: new Date("2026-07-01T00:00:00.000Z"),
      overrideJson: "{",
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      resolveUserEntitlement(env.HYPERDRIVE, userId, now),
    ).rejects.toThrow(BillingConfigError);
    await expect(
      resolveUserEntitlement(env.HYPERDRIVE, userId, now),
    ).rejects.toThrow(/override .* invalid JSON/i);
  });

  it("creates the current per-user usage period", async () => {
    const db = await createUsageDb();
    const period = {
      start: new Date("2026-06-01T00:00:00.000Z"),
      end: new Date("2026-07-01T00:00:00.000Z"),
    };

    const row = await getOrCreateCurrentUsagePeriod(db, period);

    expect(row.periodStart).toBe(period.start.toISOString());
    expect(row.periodEnd).toBe(period.end.toISOString());
    expect(row.aiCreditsUsed).toBe(0);
    expect(row.aiInputTokens).toBe(0);
    expect(row.aiOutputTokens).toBe(0);
    expect(row.aiCacheReadTokens).toBe(0);
    expect(row.aiCost).toBe(0);
    expect(row.aiRunCount).toBe(0);
    expect(row.workspaceBytesSnapshot).toBe(0);
    expect(row.workspaceSnapshotAt).toBeNull();
  });

  it("fetches the current usage period idempotently", async () => {
    const db = await createUsageDb();
    const period = {
      start: new Date("2026-06-01T00:00:00.000Z"),
      end: new Date("2026-07-01T00:00:00.000Z"),
    };

    const first = await getOrCreateCurrentUsagePeriod(db, period);
    const second = await getOrCreateCurrentUsagePeriod(db, period);

    const rows = await db.select().from(userSchema.usagePeriods);
    expect(second.id).toBe(first.id);
    expect(rows).toHaveLength(1);
  });

  it("increments AI usage summary fields for the current period", async () => {
    const db = await createUsageDb();
    const period = {
      start: new Date("2026-06-01T00:00:00.000Z"),
      end: new Date("2026-07-01T00:00:00.000Z"),
    };

    await incrementAiUsagePeriod(
      db,
      period,
      {
        credits: 0.003,
        inputTokens: 100,
        outputTokens: 40,
        cacheReadTokens: 7,
        cost: 0.0123,
        runCount: 1,
      },
      Number.MAX_SAFE_INTEGER,
    );
    await incrementAiUsagePeriod(
      db,
      period,
      {
        credits: 0.005,
        inputTokens: 20,
        outputTokens: 9,
        cacheReadTokens: 11,
        cost: 0.004,
        runCount: 2,
      },
      Number.MAX_SAFE_INTEGER,
    );

    const [row] = await db.select().from(userSchema.usagePeriods);
    expect(row).toMatchObject({
      aiCreditsUsed: 0.008,
      aiInputTokens: 120,
      aiOutputTokens: 49,
      aiCacheReadTokens: 18,
      aiRunCount: 3,
    });
    expect(row?.aiCost).toBeCloseTo(0.0163);
  });

  it("rejects invalid AI usage deltas", async () => {
    const db = await createUsageDb();
    const period = {
      start: new Date("2026-06-01T00:00:00.000Z"),
      end: new Date("2026-07-01T00:00:00.000Z"),
    };

    await expect(
      incrementAiUsagePeriod(
        db,
        period,
        {
          credits: 1,
          inputTokens: Number.NaN,
          outputTokens: 0,
          cacheReadTokens: 0,
          cost: 0,
          runCount: 1,
        },
        Number.MAX_SAFE_INTEGER,
      ),
    ).rejects.toThrow(/inputTokens/);
    await expect(
      incrementAiUsagePeriod(
        db,
        period,
        {
          credits: -1,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cost: 0,
          runCount: 1,
        },
        Number.MAX_SAFE_INTEGER,
      ),
    ).rejects.toThrow(/credits/);
  });

  it("upserts the workspace usage snapshot without changing AI usage", async () => {
    const db = await createUsageDb();
    const period = {
      start: new Date("2026-06-01T00:00:00.000Z"),
      end: new Date("2026-07-01T00:00:00.000Z"),
    };

    await refreshWorkspaceUsageSnapshot(
      db,
      period,
      12_345,
      new Date("2026-06-05T12:30:00.000Z"),
    );
    await incrementAiUsagePeriod(
      db,
      period,
      {
        credits: 2,
        inputTokens: 10,
        outputTokens: 3,
        cacheReadTokens: 1,
        cost: 0.001,
        runCount: 1,
      },
      Number.MAX_SAFE_INTEGER,
    );
    await refreshWorkspaceUsageSnapshot(
      db,
      period,
      54_321,
      new Date("2026-06-06T09:00:00.000Z"),
    );

    const rows = await db.select().from(userSchema.usagePeriods);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      aiCreditsUsed: 2,
      aiInputTokens: 10,
      aiOutputTokens: 3,
      aiCacheReadTokens: 1,
      aiRunCount: 1,
      workspaceBytesSnapshot: 54_321,
      workspaceSnapshotAt: "2026-06-06T09:00:00.000Z",
    });
    expect(rows[0]?.aiCost).toBeCloseTo(0.001);
  });

  it("returns usage already charged by the provider response", async () => {
    const fixture = await createUsageRouteFixture();
    await recordTaskUsage(fixture.db, {
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0.0023,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    expect(body.entitlement.userId).toBe(fixture.userId);
    expect(body.entitlement.plan).toBe("free");
    expect(body.usage).toMatchObject({
      aiCreditsUsed: 0.0023,
      aiInputTokens: 1_200,
      aiOutputTokens: 300,
      aiCacheReadTokens: 20,
      aiCost: 0.0023,
      aiRunCount: 1,
      workspaceBytes: 0,
    });
    expect(body.usage.workspaceSnapshotAt).toEqual(expect.any(String));
    expect(body.overLimit.aiCredits).toBe(false);
    expect(body.overLimit.workspaceBytes).toBe(false);

    const [agentTask] = await fixture.db.select().from(userSchema.agentTasks);
    expect(agentTask).toMatchObject({
      creditsCharged: 0.0023,
    });
  });

  it("reads the same recorded usage in billing and backoffice idempotently", async () => {
    const fixture = await createUsageRouteFixture();
    await recordTaskUsage(fixture.db, {
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0.00152,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(2_048),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    const snapshot = await readBackofficeUsage(fixture.userId);
    expect(snapshot).toMatchObject({
      periodStart: new Date(body.entitlement.currentPeriodStart).toISOString(),
      periodEnd: new Date(body.entitlement.currentPeriodEnd).toISOString(),
      aiCreditsUsed: 0.00152,
      aiInputTokens: 1_200,
      aiOutputTokens: 300,
      aiCacheReadTokens: 20,
      aiRunCount: 1,
      workspaceBytesSnapshot: 2_048,
    });
    expect(snapshot?.aiCost).toBeCloseTo(0.00152);

    const secondResponse = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(2_048),
    });
    expect(secondResponse.status).toBe(200);
    expect(
      await fixture.db.select().from(userSchema.usagePeriods),
    ).toHaveLength(1);
  });

  it("shows usage changes in backoffice without a synchronization delay", async () => {
    const fixture = await createUsageRouteFixture();
    await recordTaskUsage(fixture.db, {
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0.00152,
    });

    const firstResponse = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(2_048),
    });
    expect(firstResponse.status).toBe(200);
    let snapshot = await readBackofficeUsage(fixture.userId);
    expect(snapshot).toMatchObject({
      aiCreditsUsed: 0.00152,
      aiInputTokens: 1_200,
      aiRunCount: 1,
      workspaceBytesSnapshot: 2_048,
    });

    await recordTaskUsage(fixture.db, {
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0.00152,
    });

    const secondResponse = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(4_096),
    });
    expect(secondResponse.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await secondResponse.json());
    expect(body.usage).toMatchObject({
      aiCreditsUsed: 0.00304,
      aiInputTokens: 2_400,
      aiRunCount: 2,
      workspaceBytes: 4_096,
    });

    snapshot = await readBackofficeUsage(fixture.userId);
    expect(snapshot).toMatchObject({
      aiCreditsUsed: 0.00304,
      aiInputTokens: 2_400,
      aiRunCount: 2,
      workspaceBytesSnapshot: 4_096,
    });
    expect(
      await fixture.db.select().from(userSchema.usagePeriods),
    ).toHaveLength(1);
  });

  it("reads workspace usage updates directly in backoffice", async () => {
    const fixture = await createUsageRouteFixture();

    await refreshWorkspaceUsageSnapshotForUser({
      env,
      userId: fixture.userId,
      workspace: { getWorkspaceInfo: async () => ({ totalBytes: 4_096 }) },
      now: new Date("2026-06-06T12:00:00.000Z"),
    });

    const snapshot = await readBackofficeUsage(fixture.userId);
    expect(snapshot).toMatchObject({
      aiCreditsUsed: 0,
      aiInputTokens: 0,
      aiOutputTokens: 0,
      aiCacheReadTokens: 0,
      aiRunCount: 0,
      workspaceBytesSnapshot: 4_096,
    });
    expect(snapshot?.aiCost).toBeCloseTo(0);
  });

  it("reads immediate charges from an older open agent chat", async () => {
    const fixture = await createUsageRouteFixture();
    await recordTaskUsage(fixture.db, {
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "chat",
      status: "discussion",
      createdAt: "2026-05-01T00:00:00.000Z",
      completedAt: null,
      usageUpdatedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0.00152,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    expect(body.usage).toMatchObject({
      aiCreditsUsed: 0.00152,
      aiInputTokens: 1_200,
      aiOutputTokens: 300,
      aiCacheReadTokens: 20,
      aiRunCount: 1,
    });
  });

  it("does not charge credit dollars for current zero-total usage activity", async () => {
    const fixture = await createUsageRouteFixture();
    await recordTaskUsage(fixture.db, {
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "chat",
      status: "discussion",
      createdAt: "2026-05-01T00:00:00.000Z",
      completedAt: null,
      usageUpdatedAt: new Date().toISOString(),
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCost: 0,
      creditsCharged: 0,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    expect(body.usage).toMatchObject({
      aiCreditsUsed: 0,
      aiInputTokens: 0,
      aiOutputTokens: 0,
      aiCacheReadTokens: 0,
      aiRunCount: 0,
    });

    const [agentTask] = await fixture.db.select().from(userSchema.agentTasks);
    expect(agentTask?.creditsCharged).toBe(0);
  });

  it("does not charge raw task totals when reading billing usage", async () => {
    const fixture = await createUsageRouteFixture();
    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      fixture.userId,
      new Date(),
    );
    await incrementAiUsagePeriod(
      fixture.db,
      entitlement.period,
      {
        credits: 0,
        inputTokens: 10,
        outputTokens: 0,
        cacheReadTokens: 0,
        cost: 0.00001,
        runCount: 0,
      },
      Number.MAX_SAFE_INTEGER,
    );
    await fixture.db.insert(userSchema.agentTasks).values({
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      usageUpdatedAt: new Date().toISOString(),
      totalInputTokens: 10,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCost: 0.00001,
      creditsCharged: 0,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    const [unchangedTask] = await fixture.db
      .select()
      .from(userSchema.agentTasks);
    expect(unchangedTask.creditsCharged).toBe(0);
    expect(body.usage).toMatchObject({
      aiCreditsUsed: 0,
      aiInputTokens: 10,
      aiOutputTokens: 0,
      aiCacheReadTokens: 0,
      aiRunCount: 0,
    });
  });

  it("returns a typed billing error instead of unlimited usage when config is invalid", async () => {
    const fixture = await createUsageRouteFixture();
    const response = await getBillingUsage(fixture.token, {
      ...env,
      BILLING_PLAN_QUOTAS_JSON: "{",
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "billing_config_invalid",
      billingUrl: "/settings/billing",
    });
  });

  it("returns a typed billing error when the entitlement table is unavailable", async () => {
    const fixture = await createUsageRouteFixture();
    const response = await getBillingUsage(fixture.token, {
      ...env,
      HYPERDRIVE: missingEntitlementsPostgres(),
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "billing_entitlement_unavailable",
      billingUrl: "/settings/billing",
    });
  });
});

describe("purchased credit consumption", () => {
  const period = {
    start: new Date("2026-06-01T00:00:00.000Z"),
    end: new Date("2026-07-01T00:00:00.000Z"),
  };
  const charge = (credits: number) => ({
    credits,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cost: credits,
    runCount: 1,
  });
  const purchasedUsed = async (db: TenantDb) =>
    (await db.select().from(userSchema.usagePeriods))[0].aiPurchasedCreditsUsed;

  it("uses the plan allowance first and only the overage from the purchased balance", async () => {
    const db = await createUsageDb();
    await seedPurchasedCredits(db.userId, 5);
    await incrementAiUsagePeriod(db, period, charge(0.6), 1);
    expect(await purchasedUsed(db)).toBe(0);
    await incrementAiUsagePeriod(db, period, charge(0.6), 1);
    expect(await purchasedUsed(db)).toBeCloseTo(0.2, 10);
    await incrementAiUsagePeriod(db, period, charge(1), 1);
    expect(await purchasedUsed(db)).toBeCloseTo(1.2, 10);
    expect((await readPurchasedCreditBalance(db)).remaining).toBeCloseTo(
      3.8,
      10,
    );
  });

  it("caps the purchased debit at the balance and forgives the rest", async () => {
    const db = await createUsageDb();
    await seedPurchasedCredits(db.userId, 1);
    await incrementAiUsagePeriod(db, period, charge(4), 1);
    expect(await purchasedUsed(db)).toBe(1);
    expect(await readPurchasedCreditBalance(db)).toEqual({
      granted: 1,
      used: 1,
      remaining: 0,
      debt: 0,
    });
  });

  it("never debits purchased credits without a purchase", async () => {
    const db = await createUsageDb();
    await incrementAiUsagePeriod(db, period, charge(3), 1);
    expect(await purchasedUsed(db)).toBe(0);
  });

  it("keeps purchased credits across renewals and uses a newly increased plan allowance first", async () => {
    const db = await createUsageDb();
    await seedPurchasedCredits(db.userId, 5);
    await incrementAiUsagePeriod(db, period, charge(2), 1);
    await incrementAiUsagePeriod(db, period, charge(0.5), 2);
    expect((await readPurchasedCreditBalance(db)).remaining).toBe(4);
    const next = { start: period.end, end: new Date("2026-08-01") };
    await incrementAiUsagePeriod(db, next, charge(1), 1);
    expect((await readPurchasedCreditBalance(db)).remaining).toBe(4);
    await incrementAiUsagePeriod(db, next, charge(0.25), 1);
    expect((await readPurchasedCreditBalance(db)).remaining).toBe(3.75);
  });

  it("serializes concurrent charges without spending the plan allowance twice", async () => {
    const db = await createUsageDb();
    await seedPurchasedCredits(db.userId, 5);
    await Promise.all([
      incrementAiUsagePeriod(db, period, charge(1.5), 1),
      incrementAiUsagePeriod(db, period, charge(1.5), 1),
    ]);
    expect(await readPurchasedCreditBalance(db)).toMatchObject({
      remaining: 3,
      used: 2,
    });
    expect(await purchasedUsed(db)).toBe(2);
    expect(
      (await db.select().from(userSchema.creditTransactions)).filter(
        (row) => row.kind === "usage",
      ),
    ).toHaveLength(2);
  });

  it("rolls back the wallet, ledger and period together when settlement fails", async () => {
    const db = await createUsageDb();
    await seedPurchasedCredits(db.userId, 5);
    await expect(
      db.sqlTransaction(async () => {
        await incrementAiUsagePeriod(db, period, charge(2), 1);
        throw new Error("receipt write failed");
      }),
    ).rejects.toThrow("receipt write failed");
    expect(await readPurchasedCreditBalance(db)).toMatchObject({
      remaining: 5,
      used: 0,
    });
    expect(await db.select().from(userSchema.usagePeriods)).toHaveLength(0);
    expect(await db.select().from(userSchema.creditTransactions)).toHaveLength(
      1,
    );
  });
});
