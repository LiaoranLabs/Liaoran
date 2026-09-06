import { controlStore } from "./postgres-helpers";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: vi.fn(),
  };
});

import type { StepContext } from "@cloudflare/think";
import { generateText } from "ai";
import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "../src/lib/control-db";

import * as control from "../src/db/control/schema";
import * as userSchema from "../src/db/user/schema";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import {
  addNormalizedAiUsage,
  assertCanStartAi,
  normalizeGenerateObjectUsage,
  normalizeGenerateTextUsage,
  normalizeStepUsage,
  settleAgentTaskUsage,
  persistStepUsage,
} from "../src/lib/billing/ai-usage";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../src/lib/billing/errors";
import * as usagePeriodService from "../src/lib/billing/usage-periods";
import { getUserDataManager } from "../src/lib/user-data-manager";
import { provisionUser } from "../src/lib/provision";
import { getUserDb, type UserDb } from "../src/lib/user-db";
import { persistBlockedAiTurn } from "../src/agent/billing-block";
import { aiRouter } from "../src/routes/ai";
import * as agentTaskService from "../src/services/agent-task";
import * as taskService from "../src/services/task";

const PERIOD_START = new Date("2026-06-01T00:00:00.000Z");
const PERIOD_END = new Date("2026-07-01T00:00:00.000Z");
const NOW = new Date("2026-06-06T12:00:00.000Z");
const LATER = new Date("2026-06-06T12:00:01.000Z");

async function createBillingFixture(
  options: {
    quotaOverride?: Partial<{
      aiCredits: number;
      workspaceBytes: number;
      maxFileBytes: number;
    }> | null;
  } = {},
): Promise<{ userId: string; db: UserDb }> {
  const userId = crypto.randomUUID();
  const userData = getUserDataManager(env);

  await provisionUser(env.HYPERDRIVE, userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const controlDb = drizzle(env.HYPERDRIVE, { schema: control });
  await controlDb
    .update(control.userEntitlements)
    .set({
      plan: "free",
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      overrideJson:
        options.quotaOverride === undefined
          ? null
          : JSON.stringify(options.quotaOverride),
      updatedAt: NOW,
    })
    .where(eq(control.userEntitlements.userId, userId));

  return {
    userId,
    db: await getUserDb(userId, userData),
  };
}

async function createAuthedRouteFixture(
  options: Parameters<typeof createBillingFixture>[0] = {},
) {
  const fixture = await createBillingFixture(options);
  const token = await signAccessToken(env, {
    userId: fixture.userId,
    sessionId: "billing-route-test",
  });

  return { ...fixture, token };
}

function postTestModel(token: string, routeEnv: Env = env) {
  const testProvider = {
    provider: "ollama",
    model: "llama-test",
    baseUrl: "http://localhost:11434",
  };
  return aiRouter.request(
    "https://example.test/test-model",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
      },
    },
    {
      ...routeEnv,
      AI_PROVIDER: JSON.stringify(testProvider),
    },
  );
}

async function createAgentTask(
  db: UserDb,
  values: Partial<typeof userSchema.agentTasks.$inferInsert> = {},
): Promise<string> {
  const agentTaskId = crypto.randomUUID();

  await db.insert(userSchema.agentTasks).values({
    id: agentTaskId,
    agentId: crypto.randomUUID(),
    taskId: null,
    kind: "task",
    status: "completed",
    completedAt: NOW.toISOString(),
    totalInputTokens: 1_200,
    totalOutputTokens: 300,
    totalCacheReadTokens: 20,
    totalCost: 0.0023,
    ...values,
  });

  return agentTaskId;
}

async function readOnlyUsagePeriod(db: UserDb) {
  const rows = await db.select().from(userSchema.usagePeriods);
  expect(rows).toHaveLength(1);
  return rows[0]!;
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

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("billing AI usage", () => {
  it("normalizes step usage from token fields, metadata, and model id", () => {
    const result = normalizeStepUsage({
      usage: {
        inputTokens: 123,
        outputTokens: 45,
        inputTokenDetails: { cacheReadTokens: undefined },
      },
      providerMetadata: {
        anthropic: { cacheReadInputTokens: 17 },
        cloudflare: { cost: 0.0034 },
      },
      response: { modelId: "claude-4-sonnet" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 123,
      outputTokens: 45,
      cacheReadTokens: 17,
      cost: 0.0034,
      turnCount: 0,
      modelId: "claude-4-sonnet",
    });
  });

  it("reads the OpenRouter usage-accounting cost from provider metadata", () => {
    // The exact shape @openrouter/ai-sdk-provider returns when the
    // model is created with `usage: { include: true }` — the actual
    // charge both ai_cost and ai_credits_used derive from.
    const result = normalizeStepUsage({
      usage: {
        inputTokens: 1000,
        outputTokens: 200,
        inputTokenDetails: { cacheReadTokens: 300 },
      },
      providerMetadata: {
        openrouter: {
          usage: {
            promptTokens: 1000,
            completionTokens: 200,
            totalTokens: 1200,
            cost: 0.01234,
            costDetails: { upstreamInferenceCost: 0.011 },
          },
        },
      },
      response: { modelId: "anthropic/claude-sonnet-4.5" },
    } as unknown as StepContext);

    expect(result.cost).toBe(0.01234);
    expect(result.cacheReadTokens).toBe(300);
  });

  it("prefers explicit cache-read token details over anthropic fallback", () => {
    const result = normalizeStepUsage({
      usage: {
        inputTokens: 50,
        outputTokens: 10,
        inputTokenDetails: { cacheReadTokens: 8 },
      },
      providerMetadata: {
        anthropic: { cacheReadInputTokens: 99 },
      },
      response: { modelId: "claude-4-sonnet" },
    } as unknown as StepContext);

    expect(result.cacheReadTokens).toBe(8);
  });

  it("falls back to legacy cached input tokens for cache-read usage", () => {
    const result = normalizeStepUsage({
      usage: {
        inputTokens: 50,
        outputTokens: 10,
        cachedInputTokens: 12,
      },
      providerMetadata: {
        cloudflare: { cost: 0.002 },
      },
      response: { modelId: "legacy-cache-model" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 50,
      outputTokens: 10,
      cacheReadTokens: 12,
      cost: 0.002,
      turnCount: 0,
      modelId: "legacy-cache-model",
    });
  });

  it("normalizes malformed usage fields to zero before persistence", () => {
    const result = normalizeStepUsage({
      usage: {
        inputTokens: -1,
        outputTokens: Number.POSITIVE_INFINITY,
        cachedInputTokens: Number.NaN,
      },
      providerMetadata: {
        cloudflare: { cost: "-0.5" },
      },
      response: { modelId: "" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cost: 0,
      turnCount: 0,
      modelId: null,
    });
  });

  it("sums normalized usage and keeps the latest real model id", () => {
    const base = addNormalizedAiUsage(
      {
        inputTokens: 10,
        outputTokens: 4,
        cacheReadTokens: 1,
        cost: 0.001,
        turnCount: 0,
        modelId: "old-model",
      },
      {
        inputTokens: 5,
        outputTokens: 6,
        cacheReadTokens: 2,
        cost: 0.002,
        turnCount: 0,
        modelId: null,
      },
    );

    const result = addNormalizedAiUsage(base, {
      inputTokens: 3,
      outputTokens: 7,
      cacheReadTokens: 0,
      cost: 0.003,
      turnCount: 1,
      modelId: "new-model",
    });

    expect(result).toEqual({
      inputTokens: 18,
      outputTokens: 17,
      cacheReadTokens: 3,
      cost: 0.006,
      turnCount: 1,
      modelId: "new-model",
    });
  });

  it("normalizes generateObject usage when present", () => {
    const result = normalizeGenerateObjectUsage({
      usage: {
        inputTokens: 30,
        outputTokens: 12,
        inputTokenDetails: { cacheReadTokens: 6 },
      },
      providerMetadata: {
        cfAiGateway: { cost: "0.0015" },
      },
      response: { modelId: "memory-model" },
    });

    expect(result).toEqual({
      inputTokens: 30,
      outputTokens: 12,
      cacheReadTokens: 6,
      cost: 0.0015,
      turnCount: 0,
      modelId: "memory-model",
    });
  });

  it("normalizes generateText usage from totalUsage when present", () => {
    const result = normalizeGenerateTextUsage({
      totalUsage: {
        inputTokens: 90,
        outputTokens: 11,
        inputTokenDetails: { cacheReadTokens: 9 },
      },
      providerMetadata: {
        cloudflare: { aiGatewayCost: "0.0009" },
      },
      response: { modelId: "provider-test-model" },
    });

    expect(result).toEqual({
      inputTokens: 90,
      outputTokens: 11,
      cacheReadTokens: 9,
      cost: 0.0009,
      turnCount: 0,
      modelId: "provider-test-model",
    });
  });

  it("records actual cost from raw provider usage when metadata is absent", () => {
    const result = normalizeGenerateTextUsage({
      usage: {
        inputTokens: 12,
        outputTokens: 5,
        raw: {
          billing: {
            actual_cost_usd: "0.0042",
          },
        },
      },
      response: { modelId: "raw-cost-model" },
    });

    expect(result).toEqual({
      inputTokens: 12,
      outputTokens: 5,
      cacheReadTokens: 0,
      cost: 0.0042,
      turnCount: 0,
      modelId: "raw-cost-model",
    });
  });

  it("maps exhausted AI credits to a billing settings response", () => {
    const result = billingLimitErrorToHttpResponse(
      new BillingLimitError(
        "ai_credits_exhausted",
        "AI credit quota exhausted for the current billing period",
      ),
    );

    expect(result).toEqual({
      status: 402,
      body: {
        error: "This period's AI budget is exhausted.",
        code: "ai_credits_exhausted",
        billingUrl: "/settings/billing",
      },
    });
  });

  it("maps oversized workspace files to a payload too large response", () => {
    const result = billingLimitErrorToHttpResponse(
      new BillingLimitError(
        "workspace_file_too_large",
        "Workspace file size quota exceeded",
      ),
    );

    expect(result).toEqual({
      status: 413,
      body: {
        error: "This file is larger than your plan allows.",
        code: "workspace_file_too_large",
        billingUrl: "/settings/billing",
      },
    });
  });

  it("maps workspace capacity limits to a billing settings response", () => {
    const result = billingLimitErrorToHttpResponse(
      new BillingLimitError(
        "workspace_capacity_exceeded",
        "Workspace storage quota exceeded",
      ),
    );

    expect(result).toEqual({
      status: 402,
      body: {
        error: "This workspace has reached its storage limit.",
        code: "workspace_capacity_exceeded",
        billingUrl: "/settings/billing",
      },
    });
  });

  it("maps billing configuration failures to a server error response", () => {
    const result = billingLimitErrorToHttpResponse(
      new BillingLimitError(
        "billing_config_invalid",
        "Billing quota configuration is invalid",
      ),
    );

    expect(result).toEqual({
      status: 500,
      body: {
        error: "Billing quota configuration is invalid",
        code: "billing_config_invalid",
        billingUrl: "/settings/billing",
      },
    });
  });

  it("maps an unavailable entitlement store to a server error response", () => {
    const result = billingLimitErrorToHttpResponse(
      new BillingLimitError(
        "billing_entitlement_unavailable",
        "Billing entitlement is unavailable",
      ),
    );

    expect(result).toEqual({
      status: 500,
      body: {
        error: "Billing entitlement is unavailable",
        code: "billing_entitlement_unavailable",
        billingUrl: "/settings/billing",
      },
    });
  });

  it("blocks /api/ai/test-model at the route before creating provider-test ledger work", async () => {
    const { db, token } = await createAuthedRouteFixture({
      quotaOverride: { aiCredits: 0 },
    });

    const response = await postTestModel(token);

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({
      error: "This period's AI budget is exhausted.",
      code: "ai_credits_exhausted",
      billingUrl: "/settings/billing",
    });
    expect(generateText).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.agentId, "system"));
    expect(rows).toHaveLength(0);
  });

  it("maps invalid /api/ai/test-model billing config to a route-level server error", async () => {
    const { db, token } = await createAuthedRouteFixture();

    const response = await postTestModel(token, {
      ...env,
      BILLING_PLAN_QUOTAS_JSON: "{",
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Billing quota configuration is invalid",
      code: "billing_config_invalid",
      billingUrl: "/settings/billing",
    });
    expect(generateText).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.agentId, "system"));
    expect(rows).toHaveLength(0);
  });

  it("blocks /api/ai/test-model before model calls when credit rules config is invalid", async () => {
    const { db, token } = await createAuthedRouteFixture();

    const response = await postTestModel(token, {
      ...env,
      AI_CREDIT_RULES_JSON: "{",
    });

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Billing credit rules configuration is invalid",
      code: "billing_config_invalid",
      billingUrl: "/settings/billing",
    });
    expect(generateText).not.toHaveBeenCalled();
    const rows = await db
      .select()
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.agentId, "system"));
    expect(rows).toHaveLength(0);
  });

  it("records and settles /api/ai/test-model usage in a system provider-test ledger row", async () => {
    const { db, token } = await createAuthedRouteFixture({
      quotaOverride: { aiCredits: 10 },
    });
    vi.mocked(generateText).mockResolvedValueOnce({
      text: " pong ",
      totalUsage: {
        inputTokens: 1_200,
        outputTokens: 300,
        inputTokenDetails: { cacheReadTokens: 20 },
      },
      providerMetadata: {
        cloudflare: { aiGatewayCost: "0.003" },
      },
      response: { modelId: "provider-test-model" },
    } as never);

    const response = await postTestModel(token);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      response: "pong",
    });
    expect(generateText).toHaveBeenCalledTimes(1);
    const rows = await db
      .select()
      .from(userSchema.agentTasks)
      .where(eq(userSchema.agentTasks.agentId, "system"));
    expect(rows).toHaveLength(1);
    const task = rows[0]!;
    expect(task).toMatchObject({
      kind: "provider-test",
      status: "completed",
      taskId: null,
      summary: "pong",
      totalInputTokens: 1_200,
      totalOutputTokens: 300,
      totalCacheReadTokens: 20,
      creditsCharged: 0.003,
      settledInputTokens: 1_200,
      settledOutputTokens: 300,
      settledCacheReadTokens: 20,
      modelId: "provider-test-model",
    });
    expect(task.totalCost).toBeCloseTo(0.003);
    expect(task.settledCost).toBeCloseTo(0.003);
    expect(task.usageSettledAt).toEqual(expect.any(String));

    const usage = await readOnlyUsagePeriod(db);
    expect(usage).toMatchObject({
      aiCreditsUsed: 0.003,
      aiInputTokens: 1_200,
      aiOutputTokens: 300,
      aiCacheReadTokens: 20,
      aiRunCount: 1,
    });
    expect(usage.aiCost).toBeCloseTo(0.003);
  });

  it("allows AI starts while the current period is under quota", async () => {
    const { userId, db } = await createBillingFixture({
      quotaOverride: { aiCredits: 2 },
    });
    await usagePeriodService.incrementAiUsagePeriod(
      db,
      { start: PERIOD_START, end: PERIOD_END },
      {
        credits: 1,
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cost: 0.001,
        runCount: 1,
      },
    );

    const result = await assertCanStartAi(env, userId, db, NOW);

    expect(result.quota.aiCredits).toBe(2);
    expect(result.usage.aiCreditsUsed).toBe(1);
  });

  it("blocks AI starts when the current period is at quota", async () => {
    const { userId, db } = await createBillingFixture({
      quotaOverride: { aiCredits: 2 },
    });
    await usagePeriodService.incrementAiUsagePeriod(
      db,
      { start: PERIOD_START, end: PERIOD_END },
      {
        credits: 2,
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cost: 0.001,
        runCount: 1,
      },
    );

    let error: unknown;
    try {
      await assertCanStartAi(env, userId, db, NOW);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(BillingLimitError);
    expect(error).toMatchObject({
      name: "BillingLimitError",
      code: "ai_credits_exhausted",
      details: expect.objectContaining({
        userId,
        aiCreditsUsed: 2,
        aiCreditsQuota: 2,
      }),
    });
  });

  it("blocks AI starts when usage already exceeds a lowered quota", async () => {
    const { userId, db } = await createBillingFixture({
      quotaOverride: { aiCredits: 2 },
    });
    // Used 5 against a quota later lowered to 2 — the >= gate must keep
    // blocking, not silently re-allow an already-over-limit user.
    await usagePeriodService.incrementAiUsagePeriod(
      db,
      { start: PERIOD_START, end: PERIOD_END },
      {
        credits: 5,
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cost: 0.001,
        runCount: 1,
      },
    );

    await expect(assertCanStartAi(env, userId, db, NOW)).rejects.toMatchObject({
      code: "ai_credits_exhausted",
    });
  });

  it("resets AI credit usage at period rollover", async () => {
    const { userId, db } = await createBillingFixture({
      quotaOverride: { aiCredits: 2 },
    });
    // At the limit inside period N.
    await usagePeriodService.incrementAiUsagePeriod(
      db,
      { start: PERIOD_START, end: PERIOD_END },
      {
        credits: 2,
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cost: 0.001,
        runCount: 1,
      },
    );

    // `now` past PERIOD_END advances the entitlement to period N+1, whose
    // usage row is fresh — credits from N must not count against N+1.
    const afterRollover = new Date("2026-07-15T00:00:00.000Z");
    const result = await assertCanStartAi(env, userId, db, afterRollover);

    expect(result.usage.aiCreditsUsed).toBe(0);
    expect(result.entitlement.period.start.getTime()).toBe(
      PERIOD_END.getTime(),
    );
  });

  it("settles one-shot agent task usage once", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db);

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: NOW,
    });

    expect(result).toEqual({ settled: true, creditsDelta: 0.0023 });

    const usage = await readOnlyUsagePeriod(db);
    expect(usage).toMatchObject({
      periodStart: PERIOD_START.toISOString(),
      periodEnd: PERIOD_END.toISOString(),
      aiCreditsUsed: 0.0023,
      aiInputTokens: 1_200,
      aiOutputTokens: 300,
      aiCacheReadTokens: 20,
      aiRunCount: 1,
    });
    expect(usage.aiCost).toBeCloseTo(0.0023);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      creditsCharged: 0.0023,
      settledInputTokens: 1_200,
      settledOutputTokens: 300,
      settledCacheReadTokens: 20,
    });
    expect(task?.settledCost).toBeCloseTo(0.0023);
    expect(task?.usageSettledAt).toBe(NOW.toISOString());
  });

  it("keeps charging a recycled row after the pricing basis switches to real cost", async () => {
    const { userId, db } = await createBillingFixture();
    // A recycled run row from the token-estimate era: 2M tokens settled
    // at the fallback rate (creditsCharged = 2.0) with no reported cost.
    const agentTaskId = await createAgentTask(db, {
      totalInputTokens: 2_000_000,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCost: 0,
      creditsCharged: 2.0,
      settledInputTokens: 2_000_000,
      settledOutputTokens: 0,
      settledCacheReadTokens: 0,
      settledCost: 0,
      usageUpdatedAt: NOW.toISOString(),
    });

    // Usage accounting turns on; the next wake-up adds a real-cost step.
    await db
      .update(userSchema.agentTasks)
      .set({
        totalInputTokens: 2_010_000,
        totalCost: 0.05,
        usageUpdatedAt: LATER.toISOString(),
      })
      .where(eq(userSchema.agentTasks.id, agentTaskId));

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: LATER,
    });

    // A whole-row recompute would price the row at totalCost (0.05),
    // land below the 2.0 watermark, and freeze credits while ai_cost
    // keeps climbing. The increment must bill on its own basis.
    expect(result.settled).toBe(true);
    expect(result.creditsDelta).toBeCloseTo(0.05);
    const usage = await readOnlyUsagePeriod(db);
    expect(usage.aiCreditsUsed).toBeCloseTo(0.05);
    expect(usage.aiCost).toBeCloseTo(0.05);
  });

  it("mirrors settled agent usage to the control usage snapshot", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db);

    await settleAgentTaskUsage({ env, userId, db, agentTaskId, now: NOW });

    const snapshot = await readControlUsageSnapshot(userId);
    expect(snapshot).toMatchObject({
      user_id: userId,
      period_start: PERIOD_START.getTime(),
      period_end: PERIOD_END.getTime(),
      plan: "free",
      ai_credits_used: 0.0023,
      ai_input_tokens: 1_200,
      ai_output_tokens: 300,
      ai_cache_read_tokens: 20,
      ai_run_count: 1,
      workspace_bytes_snapshot: 0,
    });
    expect(snapshot?.ai_cost).toBeCloseTo(0.0023);
  });

  it("throttles repeated agent usage control snapshots", async () => {
    const { userId, db } = await createBillingFixture();
    const firstTaskId = await createAgentTask(db);
    await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId: firstTaskId,
      now: NOW,
    });

    const secondTaskId = await createAgentTask(db);
    await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId: secondTaskId,
      now: LATER,
    });

    const throttledSnapshot = await readControlUsageSnapshot(userId);
    expect(throttledSnapshot).toMatchObject({
      ai_credits_used: 0.0023,
      ai_input_tokens: 1_200,
      ai_run_count: 1,
    });
    const liveUsage = await readOnlyUsagePeriod(db);
    expect(liveUsage).toMatchObject({
      aiCreditsUsed: 0.0046,
      aiInputTokens: 2_400,
      aiRunCount: 2,
    });

    const afterThrottle = new Date(NOW.getTime() + 11 * 60 * 1000);
    const thirdTaskId = await createAgentTask(db);
    await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId: thirdTaskId,
      now: afterThrottle,
    });

    const refreshedSnapshot = await readControlUsageSnapshot(userId);
    expect(refreshedSnapshot).toMatchObject({
      ai_credits_used: 0.0069,
      ai_input_tokens: 3_600,
      ai_run_count: 3,
    });
  });

  it("no-ops when the agent task row is missing", async () => {
    const { userId, db } = await createBillingFixture();

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId: crypto.randomUUID(),
      now: NOW,
    });

    expect(result).toEqual({ settled: false, creditsDelta: 0 });
    const usageRows = await db.select().from(userSchema.usagePeriods);
    expect(usageRows).toHaveLength(0);
  });

  it("no-ops when unchanged usage is settled again", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db);
    await settleAgentTaskUsage({ env, userId, db, agentTaskId, now: NOW });

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: NOW,
    });

    expect(result).toEqual({ settled: false, creditsDelta: 0 });
    const usage = await readOnlyUsagePeriod(db);
    expect(usage.aiCreditsUsed).toBe(0.0023);
    expect(usage.aiInputTokens).toBe(1_200);
    expect(usage.aiRunCount).toBe(1);
  });

  it("settles only cumulative deltas for agent-chat rows", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      kind: "chat",
      status: "discussion",
      completedAt: null,
      totalInputTokens: 600,
      totalOutputTokens: 200,
      totalCacheReadTokens: 0,
      totalCost: 0.001,
    });
    await settleAgentTaskUsage({ env, userId, db, agentTaskId, now: NOW });

    await db
      .update(userSchema.agentTasks)
      .set({
        totalInputTokens: 1_800,
        totalOutputTokens: 700,
        totalCacheReadTokens: 50,
        totalCost: 0.0035,
      })
      .where(eq(userSchema.agentTasks.id, agentTaskId));

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: NOW,
    });

    expect(result).toEqual({ settled: true, creditsDelta: 0.0025 });
    const usage = await readOnlyUsagePeriod(db);
    expect(usage).toMatchObject({
      aiCreditsUsed: 0.0035,
      aiInputTokens: 1_800,
      aiOutputTokens: 700,
      aiCacheReadTokens: 50,
      aiRunCount: 2,
    });
    expect(usage.aiCost).toBeCloseTo(0.0035);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      creditsCharged: 0.0035,
      settledInputTokens: 1_800,
      settledOutputTokens: 700,
      settledCacheReadTokens: 50,
      status: "discussion",
    });
    expect(task?.settledCost).toBeCloseTo(0.0035);
  });

  it("leaves the agent task intact when the settlement CAS guard fails", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db);
    vi.spyOn(
      agentTaskService,
      "markAgentTaskUsageSettled",
    ).mockResolvedValueOnce(false);

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: NOW,
    });

    expect(result).toEqual({ settled: false, creditsDelta: 0 });
    const usageRows = await db.select().from(userSchema.usagePeriods);
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]).toMatchObject({
      aiCreditsUsed: 0,
      aiInputTokens: 0,
      aiOutputTokens: 0,
      aiCacheReadTokens: 0,
      aiRunCount: 0,
    });
    expect(usageRows[0]?.aiCost).toBe(0);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      id: agentTaskId,
      status: "completed",
      error: null,
      creditsCharged: 0,
      settledInputTokens: 0,
      settledOutputTokens: 0,
      settledCacheReadTokens: 0,
    });
    expect(task?.settledCost).toBe(0);
  });

  it("compensates stale summary deltas when agent-chat settlement CAS loses a race", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      kind: "chat",
      status: "discussion",
      completedAt: null,
      totalInputTokens: 600,
      totalOutputTokens: 200,
      totalCacheReadTokens: 0,
      totalCost: 0.001,
    });

    vi.spyOn(
      agentTaskService,
      "markAgentTaskUsageSettled",
    ).mockImplementationOnce(async (markDb, params) => {
      expect(params).toMatchObject({
        id: agentTaskId,
        expectedCreditsCharged: 0,
        expectedSettledInputTokens: 0,
        expectedSettledOutputTokens: 0,
        expectedSettledCacheReadTokens: 0,
        expectedSettledCost: 0,
        creditsCharged: 0.001,
        settledInputTokens: 600,
        settledOutputTokens: 200,
        settledCacheReadTokens: 0,
      });
      expect(params.settledCost).toBeCloseTo(0.001);

      const [staleUsage] = await markDb.select().from(userSchema.usagePeriods);
      expect(staleUsage).toMatchObject({
        aiCreditsUsed: 0.001,
        aiInputTokens: 600,
        aiOutputTokens: 200,
        aiCacheReadTokens: 0,
        aiRunCount: 1,
      });
      expect(staleUsage?.aiCost).toBeCloseTo(0.001);

      await usagePeriodService.incrementAiUsagePeriod(
        markDb,
        { start: PERIOD_START, end: PERIOD_END },
        {
          credits: 0.0042,
          inputTokens: 2_400,
          outputTokens: 900,
          cacheReadTokens: 100,
          cost: 0.0042,
          runCount: 1,
        },
      );
      await markDb
        .update(userSchema.agentTasks)
        .set({
          totalInputTokens: 2_400,
          totalOutputTokens: 900,
          totalCacheReadTokens: 100,
          totalCost: 0.0042,
          creditsCharged: 0.0042,
          settledInputTokens: 2_400,
          settledOutputTokens: 900,
          settledCacheReadTokens: 100,
          settledCost: 0.0042,
          usageSettledAt: LATER.toISOString(),
        })
        .where(eq(userSchema.agentTasks.id, agentTaskId));

      return false;
    });

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: NOW,
    });

    expect(result).toEqual({ settled: false, creditsDelta: 0 });

    const usage = await readOnlyUsagePeriod(db);
    expect(usage).toMatchObject({
      aiCreditsUsed: 0.0042,
      aiInputTokens: 2_400,
      aiOutputTokens: 900,
      aiCacheReadTokens: 100,
      aiRunCount: 1,
    });
    expect(usage.aiCost).toBeCloseTo(0.0042);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      kind: "chat",
      status: "discussion",
      creditsCharged: 0.0042,
      settledInputTokens: 2_400,
      settledOutputTokens: 900,
      settledCacheReadTokens: 100,
      usageSettledAt: LATER.toISOString(),
    });
    expect(task?.settledCost).toBeCloseTo(0.0042);
  });

  it("leaves settlement cursors untouched when usage summary increment fails", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db);
    const markSpy = vi.spyOn(agentTaskService, "markAgentTaskUsageSettled");
    vi.spyOn(
      usagePeriodService,
      "incrementAiUsagePeriod",
    ).mockRejectedValueOnce(new Error("usage summary unavailable"));

    await expect(
      settleAgentTaskUsage({ env, userId, db, agentTaskId, now: NOW }),
    ).rejects.toThrow("usage summary unavailable");

    const usageRows = await db.select().from(userSchema.usagePeriods);
    expect(usageRows).toHaveLength(0);
    expect(markSpy).not.toHaveBeenCalled();

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      creditsCharged: 0,
      settledInputTokens: 0,
      settledOutputTokens: 0,
      settledCacheReadTokens: 0,
      usageSettledAt: null,
    });
    expect(task?.settledCost).toBe(0);
  });

  it("returns a typed BillingLimitError for invalid AI gate config", async () => {
    const { userId, db } = await createBillingFixture();
    const invalidEnv = {
      ...env,
      BILLING_PLAN_QUOTAS_JSON: "{",
    };

    let error: unknown;
    try {
      await assertCanStartAi(invalidEnv, userId, db);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(BillingLimitError);
    expect(error).toMatchObject({
      name: "BillingLimitError",
      code: "billing_config_invalid",
    });
  });

  it("returns a typed BillingLimitError for invalid AI credit rules at the start gate", async () => {
    const { userId, db } = await createBillingFixture();
    const invalidEnv = {
      ...env,
      AI_CREDIT_RULES_JSON: "{",
    };

    let error: unknown;
    try {
      await assertCanStartAi(invalidEnv, userId, db);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(BillingLimitError);
    expect(error).toMatchObject({
      name: "BillingLimitError",
      code: "billing_config_invalid",
      message: "Billing credit rules configuration is invalid",
    });
  });

  it("marks non-chat agent tasks failed when the DO-side AI gate blocks after row creation", async () => {
    const { db, userId } = await createBillingFixture();
    const agentId = crypto.randomUUID();
    const agentTaskId = await createAgentTask(db, {
      agentId,
      status: "pending",
      kind: "task",
      error: null,
      completedAt: null,
    });
    const events: unknown[] = [];

    await persistBlockedAiTurn({
      db,
      meta: {
        userId,
        agentId,
        agentTaskId,
        taskId: null,
        kind: "task",
      },
      error: new BillingLimitError(
        "ai_credits_exhausted",
        "AI credit quota exhausted for the current billing period",
      ),
      broadcastFailure: async (event) => {
        events.push(event);
      },
    });

    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(row).toMatchObject({
      status: "failed",
      error: "This period's AI budget is exhausted.",
    });
    expect(row?.completedAt).toBeTruthy();
    expect(events).toEqual([
      {
        type: "agent.failed",
        agentId,
        agentTaskId,
        taskId: null,
        error: "This period's AI budget is exhausted.",
      },
    ]);
  });

  it("parks chat agent tasks back in discussion when the DO-side AI gate blocks", async () => {
    const { db, userId } = await createBillingFixture();
    const agentId = crypto.randomUUID();
    const agentTaskId = await createAgentTask(db, {
      agentId,
      status: "pending",
      kind: "chat",
      error: null,
      completedAt: null,
    });
    const events: unknown[] = [];

    await persistBlockedAiTurn({
      db,
      meta: {
        userId,
        agentId,
        agentTaskId,
        taskId: null,
        kind: "chat",
      },
      error: new BillingLimitError(
        "ai_credits_exhausted",
        "AI credit quota exhausted for the current billing period",
      ),
      broadcastFailure: async (event) => {
        events.push(event);
      },
    });

    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(row).toMatchObject({
      status: "discussion",
      error: "This period's AI budget is exhausted.",
      completedAt: null,
    });
    expect(events).toEqual([
      {
        type: "agent.failed",
        agentId,
        agentTaskId,
        taskId: null,
        error: "This period's AI budget is exhausted.",
      },
    ]);
  });

  it("completeAgentTask without usage preserves existing usage totals", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      status: "running",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      totalCost: 0.0125,
      turnCount: 2,
      modelId: "previous-model",
    });

    await agentTaskService.completeAgentTask(db, agentTaskId, {
      summary: "manual close",
    });

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "completed",
      summary: "manual close",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      turnCount: 2,
      modelId: "previous-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0125);
  });

  it("markAgentTaskDiscussing without usage preserves existing usage totals", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      kind: "chat",
      status: "running",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      totalCost: 0.0125,
      turnCount: 2,
      modelId: "previous-model",
    });

    await agentTaskService.markAgentTaskDiscussing(db, agentTaskId);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "discussion",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      turnCount: 2,
      modelId: "previous-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0125);
  });

  it("completeAgentTask with usage increments totals and turn count", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      status: "running",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      totalCost: 0.0125,
      turnCount: 2,
      modelId: "previous-model",
    });

    await agentTaskService.completeAgentTask(db, agentTaskId, {
      summary: "done",
      usage: {
        inputTokens: 40,
        outputTokens: 15,
        cacheReadTokens: 7,
        cost: 0.004,
        turnCount: 0,
        modelId: "current-model",
      },
    });

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "completed",
      totalInputTokens: 140,
      totalOutputTokens: 40,
      totalCacheReadTokens: 12,
      turnCount: 3,
      modelId: "current-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0165);
  });

  it("completeAgentTask does not fail or duplicate usage when review stamping fails", async () => {
    const { db } = await createBillingFixture();
    const parentTask = await taskService.createTask(db, {
      title: "Agent work",
      status: "next",
    });
    const agentTaskId = await createAgentTask(db, {
      taskId: parentTask.id,
      status: "running",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      totalCost: 0.0125,
      turnCount: 2,
      modelId: "previous-model",
    });
    vi.spyOn(taskService, "stampTaskForAgentReview").mockRejectedValueOnce(
      new Error("review stamp unavailable"),
    );

    await expect(
      agentTaskService.completeAgentTask(db, agentTaskId, {
        summary: "done",
        usage: {
          inputTokens: 40,
          outputTokens: 15,
          cacheReadTokens: 7,
          cost: 0.004,
          turnCount: 0,
          modelId: "current-model",
        },
      }),
    ).resolves.toBe(true);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "completed",
      totalInputTokens: 140,
      totalOutputTokens: 40,
      totalCacheReadTokens: 12,
      turnCount: 3,
      modelId: "current-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0165);
  });

  it("markAgentTaskDiscussing with usage increments totals and turn count", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      kind: "chat",
      status: "running",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      totalCost: 0.0125,
      turnCount: 2,
      modelId: "previous-model",
    });

    await agentTaskService.markAgentTaskDiscussing(db, agentTaskId, {
      inputTokens: 40,
      outputTokens: 15,
      cacheReadTokens: 7,
      cost: 0.004,
      turnCount: 0,
      modelId: null,
    });

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "discussion",
      totalInputTokens: 140,
      totalOutputTokens: 40,
      totalCacheReadTokens: 12,
      turnCount: 3,
      modelId: "previous-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0165);
  });

  it("addAgentTaskUsage persists partial step usage without completing a turn", async () => {
    const { userId, db } = await createBillingFixture();
    const agentTaskId = await createAgentTask(db, {
      status: "running",
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCost: 0,
      turnCount: 0,
      modelId: null,
    });

    await agentTaskService.addAgentTaskUsage(db, agentTaskId, {
      inputTokens: 300,
      outputTokens: 80,
      cacheReadTokens: 20,
      cost: 0.0017,
      turnCount: 0,
      modelId: "partial-model",
    });

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "running",
      totalInputTokens: 300,
      totalOutputTokens: 80,
      totalCacheReadTokens: 20,
      turnCount: 0,
      modelId: "partial-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0017);

    const result = await settleAgentTaskUsage({
      env,
      userId,
      db,
      agentTaskId,
      now: NOW,
    });

    expect(result).toEqual({ settled: true, creditsDelta: 0.0017 });
    const usage = await readOnlyUsagePeriod(db);
    expect(usage).toMatchObject({
      aiCreditsUsed: 0.0017,
      aiInputTokens: 300,
      aiOutputTokens: 80,
      aiCacheReadTokens: 20,
      aiRunCount: 1,
    });
    expect(usage.aiCost).toBeCloseTo(0.0017);
  });
});

describe("persistStepUsage", () => {
  it("swallows persistence failures instead of killing the run", async () => {
    // Both LiaoranTaskAgent and LiaoranSubAgent bill every inference
    // step through this helper; a transient D1 error must degrade to a
    // warn log, never a failed run.
    const failingDb = {
      update: () => {
        throw new Error("boom");
      },
    } as unknown as Parameters<typeof persistStepUsage>[0];
    await expect(
      persistStepUsage(
        failingDb,
        "agent-task-1",
        {} as Parameters<typeof persistStepUsage>[2],
        "test",
      ),
    ).resolves.toBeUndefined();
  });
});
