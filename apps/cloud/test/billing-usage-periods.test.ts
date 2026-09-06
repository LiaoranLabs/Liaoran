import { controlStore } from "./postgres-helpers";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "../src/lib/control-db";
import { describe, expect, it } from "vitest";

import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import { BillingUsageResponseSchema } from "@liaoran/shared";
import * as control from "../src/db/control/schema";
import * as userSchema from "../src/db/user/schema";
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
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import { billingRouter } from "../src/routes/billing";

async function createControlUser(userId: string): Promise<void> {
  const db = drizzle(env.HYPERDRIVE, { schema: control });
  const now = new Date("2026-06-01T00:00:00.000Z");

  await db.insert(control.user).values({
    id: userId,
    email: `${userId}@test.local`,
    emailVerified: false,
    name: `Test ${userId.slice(0, 8)}`,
    image: null,
    createdAt: now,
    updatedAt: now,
  });
}

async function createUsageDb(): Promise<UserDb> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.HYPERDRIVE, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });
  return getUserDb(userId, userData);
}

async function createUsageRouteFixture(): Promise<{
  userId: string;
  db: UserDb;
  token: string;
}> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);
  await provisionUser(env.HYPERDRIVE, userData, {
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
    db: await getUserDb(userId, userData),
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
      setName: async () => {},
      getWorkspaceInfo: async () => ({ totalBytes }),
    }),
    jurisdiction: () => namespace,
  };
  return namespace as unknown as Env["UserWorkspace"];
}

async function readControlUsageSnapshot(userId: string) {
  const row = (
    await controlStore().sql.exec<{
      user_id: string;
      period_start: string;
      period_end: string;
      plan: string;
      ai_credits_used: number;
      ai_input_tokens: number;
      ai_output_tokens: number;
      ai_cache_read_tokens: number;
      ai_cost: number;
      ai_run_count: number;
      workspace_bytes_snapshot: number;
    }>(
      `
      SELECT
        user_id,
        period_start,
        period_end,
        plan,
        ai_credits_used,
        ai_input_tokens,
        ai_output_tokens,
        ai_cache_read_tokens,
        ai_cost,
        ai_run_count,
        workspace_bytes_snapshot
      FROM user_usage_snapshots
      WHERE user_id = $1
      `,
      userId,
    )
  )[0];
  return (
    row && {
      ...row,
      period_start: new Date(row.period_start).getTime(),
      period_end: new Date(row.period_end).getTime(),
    }
  );
}

async function countControlUsageSnapshots(userId: string) {
  const row = (
    await controlStore().sql.exec<{ count: number }>(
      "SELECT COUNT(*) AS count FROM user_usage_snapshots WHERE user_id = $1",
      userId,
    )
  )[0];
  return row?.count ?? 0;
}

function missingEntitlementsControlDb() {
  return {
    get connectionString(): string {
      throw new Error('relation "user_entitlements" does not exist');
    },
  };
}

describe("billing usage periods", () => {
  it("creates a Free entitlement for newly provisioned users", async () => {
    const userId = crypto.randomUUID();
    const userData = getUserDataManager(env);

    await provisionUser(env.HYPERDRIVE, userData, {
      userId,
      email: `${userId}@test.local`,
      name: `Test ${userId.slice(0, 8)}`,
    });

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    const row = await db.query.userEntitlements.findFirst({
      where: eq(control.userEntitlements.userId, userId),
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

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    const row = await db.query.userEntitlements.findFirst({
      where: eq(control.userEntitlements.userId, userId),
    });
    expect(row?.plan).toBe("free");
  });

  it("advances expired entitlement periods by whole months", async () => {
    const userId = crypto.randomUUID();
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    await db.insert(control.userEntitlements).values({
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
      where: eq(control.userEntitlements.userId, userId),
    });
    expect(row?.currentPeriodStart).toEqual(entitlement.currentPeriodStart);
    expect(row?.currentPeriodEnd).toEqual(entitlement.currentPeriodEnd);
  });

  it("advances clipped UTC month-end periods from the previous end", async () => {
    const userId = crypto.randomUUID();
    const createdAt = new Date("2026-01-31T00:00:00.000Z");
    const now = new Date("2026-03-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    await db.insert(control.userEntitlements).values({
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

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    await db.insert(control.userEntitlements).values({
      userId,
      plan: "free",
      currentPeriodStart: createdAt,
      currentPeriodEnd: new Date("2026-02-01T00:00:00.000Z"),
      overrideJson: null,
      createdAt,
      updatedAt: createdAt,
    });
    const staleRow = await db.query.userEntitlements.findFirst({
      where: eq(control.userEntitlements.userId, userId),
    });
    expect(staleRow).toBeDefined();

    await db
      .update(control.userEntitlements)
      .set({
        plan: "pro",
        currentPeriodStart: concurrentStart,
        currentPeriodEnd: concurrentEnd,
        updatedAt: new Date("2026-03-01T00:00:00.000Z"),
      })
      .where(eq(control.userEntitlements.userId, userId));

    const result = await advanceExpiredEntitlementPeriodForTest(
      env.HYPERDRIVE,
      staleRow!,
      new Date("2026-03-15T00:00:00.000Z"),
    );

    expect(result).toBe("stale");
    const row = await db.query.userEntitlements.findFirst({
      where: eq(control.userEntitlements.userId, userId),
    });
    expect(row?.plan).toBe("pro");
    expect(row?.currentPeriodStart).toEqual(concurrentStart);
    expect(row?.currentPeriodEnd).toEqual(concurrentEnd);
  });

  it("applies entitlement quota overrides over default plan quotas", async () => {
    const userId = crypto.randomUUID();
    const now = new Date("2026-06-01T00:00:00.000Z");
    await createControlUser(userId);

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    await db.insert(control.userEntitlements).values({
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

    const db = drizzle(env.HYPERDRIVE, { schema: control });
    await db.insert(control.userEntitlements).values({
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

    await incrementAiUsagePeriod(db, period, {
      credits: 0.003,
      inputTokens: 100,
      outputTokens: 40,
      cacheReadTokens: 7,
      cost: 0.0123,
      runCount: 1,
    });
    await incrementAiUsagePeriod(db, period, {
      credits: 0.005,
      inputTokens: 20,
      outputTokens: 9,
      cacheReadTokens: 11,
      cost: 0.004,
      runCount: 2,
    });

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
      incrementAiUsagePeriod(db, period, {
        credits: 1,
        inputTokens: Number.NaN,
        outputTokens: 0,
        cacheReadTokens: 0,
        cost: 0,
        runCount: 1,
      }),
    ).rejects.toThrow(/inputTokens/);
    await expect(
      incrementAiUsagePeriod(db, period, {
        credits: -1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cost: 0,
        runCount: 1,
      }),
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
    await incrementAiUsagePeriod(db, period, {
      credits: 2,
      inputTokens: 10,
      outputTokens: 3,
      cacheReadTokens: 1,
      cost: 0.001,
      runCount: 1,
    });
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

  it("returns billing usage after settling current agent task usage", async () => {
    const fixture = await createUsageRouteFixture();
    await fixture.db.insert(userSchema.agentTasks).values({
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
      settledInputTokens: 1_200,
      settledOutputTokens: 300,
      settledCacheReadTokens: 20,
      settledCost: 0.0023,
    });
  });

  it("syncs the current usage snapshot to control DB idempotently", async () => {
    const fixture = await createUsageRouteFixture();
    await fixture.db.insert(userSchema.agentTasks).values({
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(2_048),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    const snapshot = await readControlUsageSnapshot(fixture.userId);
    expect(snapshot).toMatchObject({
      user_id: fixture.userId,
      period_start: new Date(body.entitlement.currentPeriodStart).getTime(),
      period_end: new Date(body.entitlement.currentPeriodEnd).getTime(),
      plan: "free",
      ai_credits_used: 0.00152,
      ai_input_tokens: 1_200,
      ai_output_tokens: 300,
      ai_cache_read_tokens: 20,
      ai_run_count: 1,
      workspace_bytes_snapshot: 2_048,
    });
    expect(snapshot?.ai_cost).toBeCloseTo(0);

    const secondResponse = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(2_048),
    });
    expect(secondResponse.status).toBe(200);
    expect(await countControlUsageSnapshots(fixture.userId)).toBe(1);
  });

  it("does not force control snapshot refreshes from the billing usage page", async () => {
    const fixture = await createUsageRouteFixture();
    await fixture.db.insert(userSchema.agentTasks).values({
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0,
    });

    const firstResponse = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(2_048),
    });
    expect(firstResponse.status).toBe(200);
    let snapshot = await readControlUsageSnapshot(fixture.userId);
    expect(snapshot).toMatchObject({
      ai_credits_used: 0.00152,
      ai_input_tokens: 1_200,
      ai_run_count: 1,
      workspace_bytes_snapshot: 2_048,
    });

    await fixture.db.insert(userSchema.agentTasks).values({
      id: crypto.randomUUID(),
      agentId: crypto.randomUUID(),
      taskId: null,
      kind: "task",
      status: "completed",
      completedAt: new Date().toISOString(),
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      totalCost: 0,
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

    snapshot = await readControlUsageSnapshot(fixture.userId);
    expect(snapshot).toMatchObject({
      ai_credits_used: 0.00152,
      ai_input_tokens: 1_200,
      ai_run_count: 1,
      workspace_bytes_snapshot: 2_048,
    });
    expect(await countControlUsageSnapshots(fixture.userId)).toBe(1);
  });

  it("mirrors workspace usage refreshes to the control usage snapshot", async () => {
    const fixture = await createUsageRouteFixture();

    await refreshWorkspaceUsageSnapshotForUser({
      env,
      userId: fixture.userId,
      workspace: { getWorkspaceInfo: async () => ({ totalBytes: 4_096 }) },
      now: new Date("2026-06-06T12:00:00.000Z"),
    });

    const snapshot = await readControlUsageSnapshot(fixture.userId);
    expect(snapshot).toMatchObject({
      user_id: fixture.userId,
      plan: "free",
      ai_credits_used: 0,
      ai_input_tokens: 0,
      ai_output_tokens: 0,
      ai_cache_read_tokens: 0,
      ai_run_count: 0,
      workspace_bytes_snapshot: 4_096,
    });
    expect(snapshot?.ai_cost).toBeCloseTo(0);
  });

  it("settles current usage from an older open agent chat", async () => {
    const fixture = await createUsageRouteFixture();
    await fixture.db.insert(userSchema.agentTasks).values({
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
      totalCost: 0,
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
    await fixture.db.insert(userSchema.agentTasks).values({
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

  it("catches up stale credits even when token totals are already settled", async () => {
    const fixture = await createUsageRouteFixture();
    const entitlement = await resolveUserEntitlement(
      env.HYPERDRIVE,
      fixture.userId,
      new Date(),
    );
    await incrementAiUsagePeriod(fixture.db, entitlement.period, {
      credits: 0,
      inputTokens: 10,
      outputTokens: 0,
      cacheReadTokens: 0,
      cost: 0,
      runCount: 0,
    });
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
      totalCost: 0,
      settledInputTokens: 10,
      settledOutputTokens: 0,
      settledCacheReadTokens: 0,
      settledCost: 0,
      creditsCharged: 0,
    });

    const response = await getBillingUsage(fixture.token, {
      ...env,
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });
    expect(response.status).toBe(200);
    const body = BillingUsageResponseSchema.parse(await response.json());

    expect(body.usage).toMatchObject({
      aiCreditsUsed: 0.00001,
      aiInputTokens: 10,
      aiOutputTokens: 0,
      aiCacheReadTokens: 0,
      aiRunCount: 1,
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
      HYPERDRIVE: missingEntitlementsControlDb(),
      UserWorkspace: fakeUserWorkspaceNamespace(0),
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "billing_entitlement_unavailable",
      billingUrl: "/settings/billing",
    });
  });
});
