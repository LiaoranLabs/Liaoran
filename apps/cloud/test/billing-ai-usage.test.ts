import {
  cloudflareBinding,
  seedModelPrice,
  clearModelPrices,
} from "./ai-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getBackofficeUserDetail } from "../src/lib/backoffice/service";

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
import { createGlobalDb } from "../src/db";

import * as globalSchema from "../src/db/schema/global";
import * as userSchema from "../src/db/schema/tenant";
import {
  ACCESS_TOKEN_COOKIE_NAME,
  signAccessToken,
} from "../src/lib/access-token";
import {
  assertCanStartAi,
  normalizeStepUsage,
  persistStepUsage,
  priceAiUsage,
  recordAiUsage,
} from "../src/lib/billing/ai-usage";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../src/lib/billing/errors";
import * as usagePeriodService from "../src/lib/billing/usage-periods";

import { persistBlockedAiTurn } from "../src/agent/billing-block";
import { getTenantDb, type TenantDb } from "../src/db";
import { provisionUser } from "../src/lib/provision";
import { aiRouter } from "../src/routes/ai";
import * as agentTaskService from "../src/services/agent-task";
import * as taskService from "../src/services/task";
import { seedPurchasedCredits } from "./billing-helpers";
import { readPurchasedCreditBalance } from "../src/lib/billing/credits";

const PERIOD_START = new Date("2026-06-01T00:00:00.000Z");
const PERIOD_END = new Date("2026-07-01T00:00:00.000Z");
const NOW = new Date("2026-06-06T12:00:00.000Z");
const LATER = new Date("2026-06-06T12:00:01.000Z");
const startEnv = {
  ...env,
  AI_PROVIDER: JSON.stringify({
    normal: { ...cloudflareBinding, model: "llama-test" },
  }),
};

async function createBillingFixture(
  options: {
    quotaOverride?: Partial<{
      aiCredits: number;
      workspaceBytes: number;
      maxFileBytes: number;
    }> | null;
  } = {},
): Promise<{ userId: string; db: TenantDb }> {
  const userId = crypto.randomUUID();
  const userData = env;

  await provisionUser(userData, {
    userId,
    email: `${userId}@test.local`,
    name: `Test ${userId.slice(0, 8)}`,
  });

  const postgres = createGlobalDb(env.HYPERDRIVE, { schema: globalSchema });
  await postgres
    .update(globalSchema.userEntitlements)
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
    .where(eq(globalSchema.userEntitlements.userId, userId));

  return {
    userId,
    db: await getTenantDb(userId, userData),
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

async function postTestModel(
  token: string,
  routeEnv: Env = env,
  priced = true,
) {
  const testProvider = { ...cloudflareBinding, model: "llama-test" };
  if (!priced) {
    await clearModelPrices("llama-test");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("offline", { status: 503 }),
    );
  }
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
      AI_PROVIDER: JSON.stringify({ normal: testProvider }),
    },
  );
}

async function createAgentTask(
  db: TenantDb,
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

const CALL_USAGE = {
  inputTokens: 1200,
  outputTokens: 300,
  cacheReadTokens: 20,
  cost: 0.0023,
};
async function createEmptyTask(db: TenantDb) {
  return createAgentTask(db, {
    status: "running",
    completedAt: null,
    totalCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
  });
}

async function readOnlyUsagePeriod(db: TenantDb) {
  const rows = await db.select().from(userSchema.usagePeriods);
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

async function readBackofficeUsage(userId: string) {
  const detail = await getBackofficeUserDetail({
    postgres: env.HYPERDRIVE,
    env,
    userId,
    now: NOW,
  });
  return detail.usage;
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
      response: { id: crypto.randomUUID(), modelId: "claude-4-sonnet" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 123,
      outputTokens: 45,
      cacheReadTokens: 17,
      cost: 0,
      modelId: "claude-4-sonnet",
    });
  });

  it("ignores OpenRouter cost while normalizing token usage", () => {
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
      response: {
        id: crypto.randomUUID(),
        modelId: "anthropic/claude-sonnet-4.5",
      },
    } as unknown as StepContext);

    expect(result.cost).toBe(0);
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
      response: { id: crypto.randomUUID(), modelId: "claude-4-sonnet" },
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
      response: { id: crypto.randomUUID(), modelId: "legacy-cache-model" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 50,
      outputTokens: 10,
      cacheReadTokens: 12,
      cost: 0,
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
      response: { id: crypto.randomUUID(), modelId: "" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cost: 0,
      modelId: null,
    });
  });

  it("ignores raw provider cost fields during token normalization", () => {
    const result = normalizeStepUsage({
      usage: {
        inputTokens: 12,
        outputTokens: 5,
        raw: {
          billing: {
            actual_cost_usd: "0.0042",
          },
        },
      },
      response: { id: crypto.randomUUID(), modelId: "raw-cost-model" },
    } as unknown as StepContext);

    expect(result).toEqual({
      inputTokens: 12,
      outputTokens: 5,
      cacheReadTokens: 0,
      cost: 0,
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
        error:
          "This period's AI budget is exhausted. Add credits to keep going.",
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

  it.each([
    "null",
    "[]",
    '"decision"',
    "1",
    "true",
    '{"mode":"invalid"}',
    '{"mode":"decision"}',
    "{",
  ])(
    "rejects invalid model test bodies before inference or billing: %s",
    async (body) => {
      const { db, token } = await createAuthedRouteFixture();
      const fetch = vi.spyOn(globalThis, "fetch");
      const response = await aiRouter.request(
        "https://example.test/test-model",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
          },
          body,
        },
        startEnv,
      );
      expect(response.status).toBe(400);
      expect(generateText).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      expect(await db.select().from(userSchema.agentTasks)).toHaveLength(0);
      expect(await db.select().from(userSchema.aiDecisions)).toHaveLength(0);
      expect(await db.select().from(userSchema.usagePeriods)).toHaveLength(0);
    },
  );

  it("blocks /api/ai/test-model at the route before creating provider-test ledger work", async () => {
    const { db, token } = await createAuthedRouteFixture({
      quotaOverride: { aiCredits: 0 },
    });

    const response = await postTestModel(token);

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({
      error: "This period's AI budget is exhausted. Add credits to keep going.",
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

  it("rejects a model without prices before inference or ledger creation", async () => {
    const { db, token } = await createAuthedRouteFixture();
    const response = await postTestModel(token, env, false);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: "billing_config_invalid",
      error: expect.stringContaining("cloudflare/llama-test"),
    });
    expect(generateText).not.toHaveBeenCalled();
    expect(await db.select().from(userSchema.agentTasks)).toHaveLength(0);
    expect(await db.select().from(userSchema.aiUsageCosts)).toHaveLength(0);
  });

  it("marks the model test failed if the response needs an unconfigured price", async () => {
    const { db, token } = await createAuthedRouteFixture();
    vi.mocked(generateText).mockImplementationOnce(async (options) => {
      const step = {
        text: "pong",
        usage: {
          inputTokens: 100,
          outputTokens: 10,
          inputTokenDetails: { cacheWriteTokens: 20 },
        },
        response: { id: "unpriced-response", modelId: "llama-test" },
      } as StepContext;
      await (options.onStepFinish as (step: StepContext) => Promise<void>)(
        step,
      );
      return step as never;
    });
    const response = await postTestModel(token);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: "billing_config_invalid",
      error: expect.stringContaining("missing_cache_price"),
    });
    expect(generateText).toHaveBeenCalledTimes(1);
    const [task] = await db.select().from(userSchema.agentTasks);
    expect(task).toMatchObject({
      status: "failed",
      totalInputTokens: 100,
      totalOutputTokens: 10,
      creditsCharged: 0,
      error: expect.stringContaining("missing_cache_price"),
    });
    const [audit] = await db.select().from(userSchema.aiUsageCosts);
    expect(audit).toMatchObject({ agentTaskId: task.id, decisionId: null });
    expect(audit.pricing).toMatchObject({
      status: "unknown",
      reason: "missing_cache_price",
    });
  });

  it("records /api/ai/test-model responses before generation completes usage in a system provider-test ledger row", async () => {
    const { db, token } = await createAuthedRouteFixture({
      quotaOverride: { aiCredits: 10 },
    });
    vi.mocked(generateText).mockImplementationOnce(async (options) => {
      const step = {
        text: " pong ",
        usage: {
          inputTokens: 1200,
          outputTokens: 300,
          inputTokenDetails: { cacheReadTokens: 20 },
        },
        response: {
          id: "model-check-response",
          modelId: "provider-test-model",
        },
      };
      await (options.onStepFinish as (step: StepContext) => Promise<void>)(
        step as StepContext,
      );
      expect((await db.select().from(userSchema.agentTasks))[0]).toMatchObject({
        status: "running",
        creditsCharged: 0.003,
      });
      return step as never;
    });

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
      modelId: "provider-test-model",
    });
    expect(task.totalCost).toBeCloseTo(0.003);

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

  it("keeps completed response charges when generation subsequently fails", async () => {
    const { db, token } = await createAuthedRouteFixture({
      quotaOverride: { aiCredits: 10 },
    });
    vi.mocked(generateText).mockImplementationOnce(async (options) => {
      await (options.onStepFinish as (step: StepContext) => Promise<void>)({
        usage: { inputTokens: 20, outputTokens: 10 },
        response: {
          id: "response-before-error",
          modelId: "provider-test-model",
        },
        finishReason: "tool-calls",
      } as StepContext);
      throw new Error("generation failed after a completed call");
    });
    const response = await postTestModel(token);
    expect(await response.json()).toMatchObject({ ok: false });
    const [task] = await db.select().from(userSchema.agentTasks);
    expect(task).toMatchObject({
      status: "failed",
      creditsCharged: 0.00006,
      totalInputTokens: 20,
    });
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.00006);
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
      Number.MAX_SAFE_INTEGER,
    );

    const result = await assertCanStartAi(startEnv, userId, db, NOW);

    expect(result.quota.aiCredits).toBe(2);
    expect(result.usage.aiCreditsUsed).toBe(1);
  });

  it("lets purchased credits continue AI past the plan allowance until they run out", async () => {
    const { userId, db } = await createBillingFixture({
      quotaOverride: { aiCredits: 2 },
    });
    await seedPurchasedCredits(userId, 3);
    const charge = (credits: number) =>
      usagePeriodService.incrementAiUsagePeriod(
        db,
        { start: PERIOD_START, end: PERIOD_END },
        {
          credits,
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 0,
          cost: 0.001,
          runCount: 1,
        },
        2,
      );
    await charge(2);
    await expect(
      assertCanStartAi(startEnv, userId, db, NOW),
    ).resolves.toMatchObject({
      usage: { aiCreditsUsed: 2, aiPurchasedCreditsUsed: 0 },
    });
    await charge(3);
    await expect(
      assertCanStartAi(startEnv, userId, db, NOW),
    ).rejects.toMatchObject({
      code: "ai_credits_exhausted",
      details: expect.objectContaining({ purchasedCreditsRemaining: 0 }),
    });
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
      Number.MAX_SAFE_INTEGER,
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
      Number.MAX_SAFE_INTEGER,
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
      Number.MAX_SAFE_INTEGER,
    );

    // `now` past PERIOD_END advances the entitlement to period N+1, whose
    // usage row is fresh — credits from N must not count against N+1.
    const afterRollover = new Date("2026-07-15T00:00:00.000Z");
    const result = await assertCanStartAi(startEnv, userId, db, afterRollover);

    expect(result.usage.aiCreditsUsed).toBe(0);
    expect(result.entitlement.period.start.getTime()).toBe(
      PERIOD_END.getTime(),
    );
  });

  it("settles a running Agent's receipt and purchased balance in the same transaction", async () => {
    const { db, userId } = await createBillingFixture({
      quotaOverride: { aiCredits: 0 },
    });
    await seedPurchasedCredits(userId, 5);
    const agentTaskId = await createEmptyTask(db);
    const result = await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    });
    expect(result.creditsDelta).toBe(0.0023);
    expect(await readPurchasedCreditBalance(db)).toMatchObject({
      remaining: 4.9977,
      used: 0.0023,
    });
    expect(await readOnlyUsagePeriod(db)).toMatchObject({
      aiPurchasedCreditsUsed: 0.0023,
    });
    expect(
      (await db.select().from(userSchema.creditTransactions)).filter(
        (row) => row.kind === "usage",
      ),
    ).toHaveLength(1);
  });

  it("charges immediately while a task is running, independently of turn completion", async () => {
    const { db, userId } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    const result = await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    });
    expect(result).toEqual({ creditsDelta: 0.0023 });
    expect(await agentTaskService.getAgentTask(db, agentTaskId)).toMatchObject({
      status: "running",
      completedAt: null,
      turnCount: 0,
      totalInputTokens: 1200,
      totalCost: 0.0023,
      settledInputTokens: CALL_USAGE.inputTokens,
      settledOutputTokens: CALL_USAGE.outputTokens,
      settledCacheReadTokens: CALL_USAGE.cacheReadTokens,
      settledCost: 0.0023,
      usageUpdatedAt: NOW.toISOString(),
      usageSettledAt: NOW.toISOString(),
      creditsCharged: 0.0023,
    });
    expect(await readOnlyUsagePeriod(db)).toMatchObject({
      aiCreditsUsed: 0.0023,
      aiInputTokens: 1200,
      aiRunCount: 1,
    });
    expect(await readBackofficeUsage(userId)).toMatchObject({
      aiCreditsUsed: 0.0023,
    });
    await agentTaskService.completeAgentTask(db, agentTaskId, {
      countTurn: true,
    });
    expect(await readOnlyUsagePeriod(db)).toMatchObject({
      aiCreditsUsed: 0.0023,
      aiRunCount: 1,
    });
  });

  it("records concurrent calls without losing token or credit increments", async () => {
    const { db, userId } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    const otherDb = await getTenantDb(userId, env);
    await Promise.all(
      [db, otherDb].map((connection) =>
        recordAiUsage({
          env,
          db: connection,
          agentTaskId,
          usage: CALL_USAGE,
          now: NOW,
        }),
      ),
    );
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBeCloseTo(
      0.0046,
      12,
    );
    expect((await readOnlyUsagePeriod(db)).aiInputTokens).toBe(2400);
    expect((await readOnlyUsagePeriod(db)).aiRunCount).toBe(2);
    expect(await agentTaskService.getAgentTask(db, agentTaskId)).toMatchObject({
      creditsCharged: 0.0046,
      totalInputTokens: 2400,
      settledInputTokens: CALL_USAGE.inputTokens * 2,
      settledOutputTokens: CALL_USAGE.outputTokens * 2,
      settledCacheReadTokens: CALL_USAGE.cacheReadTokens * 2,
      settledCost: 0.0046,
    });
  });

  it("rounds cumulative settled cost and freezes the initial multiplier", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    for (let i = 0; i < 10; i++) {
      const markedEnv = {
        ...env,
        AI_CREDIT_RULES_JSON: {
          ...env.AI_CREDIT_RULES_JSON,
          costMultiplier: i === 0 ? 1.2 : 2,
        },
      } as Env;
      await recordAiUsage({
        env: markedEnv,
        db,
        agentTaskId,
        usage: { ...CALL_USAGE, cost: 0.0000001 },
        now: NOW,
      });
    }
    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task?.creditMultiplier).toBe(1.2);
    expect(task?.settledCost).toBeCloseTo(0.000001, 15);
    expect(task?.settledCost).toBe(task?.totalCost);
    expect(task?.creditsCharged).toBe(0.000002);
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.000002);
  });

  it("applies the minimum once per task and lets later costs consume the minimum", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    const minimumEnv = {
      ...env,
      AI_CREDIT_RULES_JSON: {
        ...env.AI_CREDIT_RULES_JSON,
        minimumUsdPerRun: 0.01,
      },
    } as Env;
    for (let i = 0; i < 3; i++)
      await recordAiUsage({
        env: minimumEnv,
        db,
        agentTaskId,
        usage: CALL_USAGE,
        now: NOW,
      });
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.01);
    expect(
      (await agentTaskService.getAgentTask(db, agentTaskId))?.creditsCharged,
    ).toBe(0.01);
  });

  it("preserves paid balances and leaves historical unsettled usage untouched", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    await db
      .update(userSchema.agentTasks)
      .set({
        totalCost: 2,
        totalInputTokens: 200,
        settledInputTokens: 100,
        creditsCharged: 1,
        settledCost: 1,
        creditMultiplier: 1,
      })
      .where(eq(userSchema.agentTasks.id, agentTaskId));
    const markedEnv = {
      ...env,
      AI_CREDIT_RULES_JSON: {
        ...env.AI_CREDIT_RULES_JSON,
        costMultiplier: 1.2,
      },
    } as Env;
    const result = await recordAiUsage({
      env: markedEnv,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    });
    expect(result.creditsDelta).toBe(0.0023);
    expect(await agentTaskService.getAgentTask(db, agentTaskId)).toMatchObject({
      totalCost: 2.0023,
      settledCost: 1.0023,
      totalInputTokens: 200 + CALL_USAGE.inputTokens,
      settledInputTokens: 100 + CALL_USAGE.inputTokens,
      creditsCharged: 1.0023,
    });
    expect(await readOnlyUsagePeriod(db)).toMatchObject({
      aiCost: CALL_USAGE.cost,
      aiInputTokens: CALL_USAGE.inputTokens,
      aiCreditsUsed: 0.0023,
    });
  });

  it("bills resumed chats in the new period", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    });
    const nextPeriod = new Date("2026-07-06T12:00:00Z");
    await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: nextPeriod,
    });
    const periods = await db.select().from(userSchema.usagePeriods);
    expect(periods).toHaveLength(2);
    expect(periods.map((period) => period.aiCreditsUsed)).toEqual([
      0.0023, 0.0023,
    ]);
    expect(periods.map((period) => period.aiRunCount)).toEqual([1, 1]);
  });

  it("attributes delayed unrecorded calls to their original period after rollover", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    await usagePeriodService.getOrCreateCurrentUsagePeriod(db, {
      start: PERIOD_START,
      end: PERIOD_END,
    });
    await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: new Date("2026-07-06T00:00:00Z"),
    });
    await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    });
    const periods = await db.select().from(userSchema.usagePeriods);
    expect(periods).toHaveLength(2);
    expect(periods.map((period) => period.aiCreditsUsed)).toEqual([
      0.0023, 0.0023,
    ]);
    expect(periods.map((period) => period.aiInputTokens)).toEqual([1200, 1200]);
  });

  it("retains tenant isolation and accepts late responses to soft-deleted tasks", async () => {
    const { db } = await createBillingFixture();
    const other = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    await db
      .update(userSchema.agentTasks)
      .set({ deletedAt: NOW.toISOString() })
      .where(eq(userSchema.agentTasks.id, agentTaskId));
    await expect(
      recordAiUsage({
        env,
        db: other.db,
        agentTaskId,
        usage: CALL_USAGE,
        now: NOW,
      }),
    ).rejects.toThrow("does not exist");
    await recordAiUsage({
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    });
    expect(await agentTaskService.getAgentTask(db, agentTaskId)).toBeNull();
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.0023);
  });

  it("rolls back task, period and details together before a caller retries", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    const failure = vi
      .spyOn(usagePeriodService, "incrementAiUsagePeriod")
      .mockRejectedValueOnce(new Error("period unavailable"));
    const input = {
      env,
      db,
      agentTaskId,
      usage: CALL_USAGE,
      now: NOW,
    };
    await expect(recordAiUsage(input)).rejects.toThrow("period unavailable");
    failure.mockRestore();
    expect(await agentTaskService.getAgentTask(db, agentTaskId)).toMatchObject({
      totalCost: 0,
      creditsCharged: 0,
      settledInputTokens: 0,
      settledOutputTokens: 0,
      settledCacheReadTokens: 0,
      settledCost: 0,
      usageUpdatedAt: null,
      usageSettledAt: null,
      creditMultiplier: null,
    });
    expect(await db.select().from(userSchema.usagePeriods)).toHaveLength(0);
    expect((await recordAiUsage(input)).creditsDelta).toBe(0.0023);
  });

  it("does not retry a transaction after a lost commit acknowledgement", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    const transaction = db.sqlTransaction.bind(db);
    vi.spyOn(db, "sqlTransaction").mockImplementationOnce(async (run) => {
      await transaction(run);
      throw Object.assign(new Error("commit acknowledgement lost"), {
        code: "ECONNRESET",
      });
    });
    await expect(
      recordAiUsage({ env, db, agentTaskId, usage: CALL_USAGE, now: NOW }),
    ).rejects.toThrow("commit acknowledgement lost");
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.0023);
  });

  it("surfaces transaction failures without automatic retry", async () => {
    const { db } = await createBillingFixture();
    const agentTaskId = await createEmptyTask(db);
    const failure = vi
      .spyOn(db, "sqlTransaction")
      .mockRejectedValue(
        Object.assign(new Error("offline"), { code: "ECONNRESET" }),
      );
    await expect(
      recordAiUsage({
        env,
        db,
        agentTaskId,
        usage: CALL_USAGE,
        now: NOW,
      }),
    ).rejects.toThrow("offline");
    expect(failure).toHaveBeenCalledTimes(1);
    failure.mockRestore();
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
      error: "This period's AI budget is exhausted. Add credits to keep going.",
    });
    expect(row?.completedAt).toBeTruthy();
    expect(events).toEqual([
      {
        type: "agent.failed",
        agentId,
        agentTaskId,
        taskId: null,
        error:
          "This period's AI budget is exhausted. Add credits to keep going.",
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
      error: "This period's AI budget is exhausted. Add credits to keep going.",
      completedAt: null,
    });
    expect(events).toEqual([
      {
        type: "agent.failed",
        agentId,
        agentTaskId,
        taskId: null,
        error:
          "This period's AI budget is exhausted. Add credits to keep going.",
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

  it("completeAgentTask counts turns without modifying billed usage", async () => {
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
      countTurn: true,
    });

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "completed",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      turnCount: 3,
      modelId: "previous-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0125);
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
        countTurn: true,
      }),
    ).resolves.toBe(true);

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "completed",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      turnCount: 3,
      modelId: "previous-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0125);
  });

  it("markAgentTaskDiscussing counts turns without modifying billed usage", async () => {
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
      countTurn: true,
    });

    const task = await agentTaskService.getAgentTask(db, agentTaskId);
    expect(task).toMatchObject({
      status: "discussion",
      totalInputTokens: 100,
      totalOutputTokens: 25,
      totalCacheReadTokens: 5,
      turnCount: 3,
      modelId: "previous-model",
    });
    expect(task?.totalCost).toBeCloseTo(0.0125);
  });
});

describe("provider-independent AI costs", () => {
  const pricedEnv = {
    ...env,
    AI_PROVIDER: JSON.stringify({
      normal: {
        ...cloudflareBinding,
        model: "test-model",
      },
    }),
  };
  const modelEnv = (model: string) => ({
    ...pricedEnv,
    AI_PROVIDER: JSON.stringify({
      normal: { ...cloudflareBinding, model },
    }),
  });

  it.each([
    ["normal", 0.01],
    ["energy", 0.01],
    ["normal", 0],
  ] as const)(
    "settles OpenRouter %s cost %s and applies the credit multiplier once",
    async (mode, cost) => {
      const { db, userId } = await createBillingFixture();
      const id = await createEmptyTask(db);
      const binding = {
        provider: "openrouter",
        model: "reported-model",
        apiKey: "test-key",
      };
      const selected = {
        ...env,
        AI_PROVIDER: JSON.stringify({ normal: binding, energy: binding }),
        AI_CREDIT_RULES_JSON: JSON.stringify({
          costMultiplier: 1.2,
          minimumUsdPerRun: 0,
          roundingDecimalPlaces: 6,
        }),
      };
      const fetch = vi.spyOn(globalThis, "fetch");
      await assertCanStartAi(selected, userId, db, NOW, mode);
      const usage = await priceAiUsage(
        selected,
        {
          inputTokens: 1000,
          outputTokens: 100,
          cacheReadTokens: 200,
          cost: 999,
          modelId: "reported-snapshot",
        },
        {
          inputTokens: 1000,
          outputTokens: 100,
          inputTokenDetails: { cacheReadTokens: 200 },
          raw: { cost },
        },
        { billing: { actualProvider: "Serving vendor" } },
        "gen-reported",
        mode,
      );
      await recordAiUsage({
        env: selected,
        db,
        agentTaskId: id,
        usage,
        now: NOW,
      });
      const [audit] = await db.select().from(userSchema.aiUsageCosts);
      expect(audit).toMatchObject({
        costUsd: cost,
        pricing: {
          mode,
          method: "reported",
          status: "calculated",
          version: null,
          totalUsd: cost,
          requestId: "gen-reported",
          actualProvider: "Serving vendor",
        },
      });
      expect((await agentTaskService.getAgentTask(db, id))?.totalCost).toBe(
        cost,
      );
      expect(await readOnlyUsagePeriod(db)).toMatchObject({
        aiCost: cost,
        aiCreditsUsed: cost * 1.2,
        aiInputTokens: 1000,
        aiOutputTokens: 100,
        aiCacheReadTokens: 200,
      });
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("updates aggregates without inserting per-call rows when details are off", async () => {
    const { db } = await createBillingFixture();
    const id = await createEmptyTask(db);
    await usagePeriodService.getOrCreateCurrentUsagePeriod(db, {
      start: PERIOD_START,
      end: PERIOD_END,
    });
    const usage = await priceAiUsage(pricedEnv, CALL_USAGE, {
      inputTokens: 1200,
      outputTokens: 300,
      inputTokenDetails: { cacheReadTokens: 20 },
    });
    const insert = vi.spyOn(db, "insert");
    for (let i = 0; i < 3; i++)
      await recordAiUsage({
        env: { ...pricedEnv, AI_USAGE_DETAIL_MODE: "off" },
        db,
        agentTaskId: id,
        usage,
        now: NOW,
      });
    expect(insert).not.toHaveBeenCalled();
    expect(await db.select().from(userSchema.aiUsageCosts)).toHaveLength(0);
    expect(
      (await agentTaskService.getAgentTask(db, id))?.totalInputTokens,
    ).toBe(3600);
    expect((await readOnlyUsagePeriod(db)).aiCost).toBeCloseTo(
      usage.cost * 3,
      12,
    );
    expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBeGreaterThan(0);
  });

  it.each(["all", "unpriced"] as const)(
    "retains per-call tokens after missing OpenRouter cost with detail mode %s",
    async (mode) => {
      const { db } = await createBillingFixture();
      const id = await createAgentTask(db, {
        totalCost: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
      });
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("unavailable", { status: 503 }),
      );
      const failedEnv = {
        ...env,
        AI_PROVIDER: JSON.stringify({
          normal: {
            provider: "openrouter",
            apiKey: "test-key",
            model: "test/catalog-failure",
          },
        }),

        AI_USAGE_DETAIL_MODE: mode,
      } as Env;
      await expect(
        persistStepUsage(
          db,
          id,
          {
            usage: {
              inputTokens: 1000,
              outputTokens: 200,
              inputTokenDetails: {
                noCacheTokens: 700,
                cacheReadTokens: 300,
                cacheWriteTokens: 100,
              },
              outputTokenDetails: { textTokens: 150, reasoningTokens: 50 },
            },
            response: {
              id: "gen-catalog-failure",
              modelId: "test/catalog-failure-snapshot",
            },
            providerMetadata: {
              openrouter: { provider: "test-provider" },
            },
          } as StepContext,
          "test",
          failedEnv,
        ),
      ).rejects.toMatchObject({ code: "billing_config_invalid" });
      const [audit] = await db.select().from(userSchema.aiUsageCosts);
      expect(audit.costUsd).toBeNull();
      expect(audit.pricing).toMatchObject({
        status: "unknown",
        reason: "missing_or_invalid_reported_cost",
        version: null,
        provider: "openrouter",
        model: "test/catalog-failure",
        actualProvider: "test-provider",
        requestId: "gen-catalog-failure",
        tokens: {
          input: 600,
          cacheRead: 300,
          cacheWrite: 100,
          output: 150,
          reasoning: 50,
        },
      });
      expect(await agentTaskService.getAgentTask(db, id)).toMatchObject({
        totalCost: 0,
        totalInputTokens: 1000,
        totalOutputTokens: 200,
        totalCacheReadTokens: 300,
      });
    },
  );

  it("retains historical cache creation metadata when price resolution throws", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("offline", { status: 503 }),
    );
    const failedEnv = {
      ...env,
      AI_PROVIDER: JSON.stringify({
        normal: { ...cloudflareBinding, model: "unavailable-model" },
      }),
    };
    const usage = await priceAiUsage(
      failedEnv,
      {
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 300,
        cost: 0,
        modelId: "test-model-snapshot",
      },
      {
        inputTokens: 1000,
        outputTokens: 200,
        inputTokenDetails: { noCacheTokens: 600 },
        outputTokenDetails: { reasoningTokens: 50 },
      },
      { anthropic: { cacheCreationInputTokens: 100 } },
    );
    expect(usage.pricing).toMatchObject({
      status: "unknown",
      reason: "pricing_unavailable",
      tokens: {
        input: 600,
        cacheRead: 300,
        cacheWrite: 100,
        output: 150,
        reasoning: 50,
      },
    });
  });

  it("calculates Cloudflare cost despite reported metadata and persists the price version", async () => {
    const { db } = await createBillingFixture();
    const id = await createAgentTask(db, {
      totalCost: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
    });
    const raw = {
      inputTokens: 1000,
      outputTokens: 100,
      inputTokenDetails: { cacheReadTokens: 200 },
    };
    await persistStepUsage(
      db,
      id,
      {
        usage: raw,
        response: { id: crypto.randomUUID(), modelId: "test-model" },
        providerMetadata: { openrouter: { usage: { cost: 999 } } },
      } as unknown as StepContext,
      "test",
      pricedEnv,
    );
    const [audit] = await db.select().from(userSchema.aiUsageCosts);
    expect(audit.pricing).toMatchObject({
      status: "calculated",
      source: "cloudflare",
      version: expect.any(String),
      tokens: { input: 800, cacheRead: 200 },
    });
    expect(audit.costUsd).toBeCloseTo(0.0021, 12);
    expect(
      (await agentTaskService.getAgentTask(db, id))?.totalCost,
    ).toBeCloseTo(0.0021, 12);
  });

  it.each([
    { service_tier: "priority" },
    { cache_creation: { ephemeral_1h_input_tokens: 100 } },
    { server_tool_use: { web_search_requests: 1 } },
    { completion_tokens_details: { audio_tokens: 10 } },
    { iterations: [{ type: "advisor_message" }] },
  ])(
    "does not report a complete cost for unsupported provider charges: %j",
    async (raw) => {
      const usage = await priceAiUsage(
        pricedEnv,
        {
          inputTokens: 1000,
          outputTokens: 100,
          cacheReadTokens: 0,
          cost: 0,
          modelId: "test-model",
        },
        { inputTokens: 1000, outputTokens: 100, raw },
      );
      expect(usage.pricing).toMatchObject({
        status: "unknown",
        totalUsd: null,
      });
    },
  );

  it("records an unknown cost even when a step response omits usage", async () => {
    const { db } = await createBillingFixture();
    const id = await createAgentTask(db);
    await expect(
      persistStepUsage(
        db,
        id,
        {
          text: "done",
          response: { id: crypto.randomUUID(), modelId: "test-model" },
        } as unknown as StepContext,
        "test",
        pricedEnv,
      ),
    ).rejects.toMatchObject({ code: "billing_config_invalid" });
    const [audit] = await db.select().from(userSchema.aiUsageCosts);
    expect(audit.pricing).toMatchObject({
      status: "unknown",
      totalUsd: null,
      reason: "missing_or_invalid_usage",
    });
  });

  it("rolls back task totals when recording the cost details fails", async () => {
    const { db } = await createBillingFixture();
    const id = await createAgentTask(db);
    const usage = await priceAiUsage(
      pricedEnv,
      {
        inputTokens: 1000,
        outputTokens: 100,
        cacheReadTokens: 0,
        cost: 0,
        modelId: "test-model",
      },
      { inputTokens: 1000, outputTokens: 100 },
    );
    const insert = db.insert.bind(db);
    vi.spyOn(db, "insert").mockImplementation(((table) => {
      if (table === userSchema.aiUsageCosts)
        throw new Error("audit unavailable");
      return insert(table);
    }) as typeof db.insert);
    await expect(
      recordAiUsage({
        env,
        db,
        agentTaskId: id,
        usage,
        now: NOW,
      }),
    ).rejects.toThrow("audit unavailable");
    expect((await agentTaskService.getAgentTask(db, id))?.totalCost).toBe(
      0.0023,
    );
    expect(await db.select().from(userSchema.aiUsageCosts)).toHaveLength(0);
    expect(await db.select().from(userSchema.usagePeriods)).toHaveLength(0);
    expect((await agentTaskService.getAgentTask(db, id))?.creditsCharged).toBe(
      0,
    );
  });

  it.each(["free-model", "missing-model"])(
    "does not invent a token charge for %s",
    async (modelId) => {
      const { userId, db } = await createBillingFixture();
      const id = await createAgentTask(db, {
        totalCost: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
      });
      const usage = await priceAiUsage(
        modelEnv(modelId),
        {
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cost: 999,
          modelId,
        },
        { inputTokens: 1000, outputTokens: 200 },
      );
      const recorded = await recordAiUsage({
        env,
        db,
        agentTaskId: id,
        usage,
        now: NOW,
      });
      expect(recorded).toEqual({ creditsDelta: 0 });
      const [audit] = await db.select().from(userSchema.aiUsageCosts);
      expect(audit.costUsd).toBe(modelId === "free-model" ? 0 : null);
      expect(audit.pricing.status).toBe(
        modelId === "free-model" ? "calculated" : "unknown",
      );
      expect((await readOnlyUsagePeriod(db)).aiInputTokens).toBe(1000);
    },
  );

  it.each(["all", "unpriced", "off"] as const)(
    "preserves task totals and markup with step detail mode %s",
    async (mode) => {
      const { userId, db } = await createBillingFixture();
      const id = await createAgentTask(db, {
        totalCost: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
      });
      const detailEnv = {
        ...pricedEnv,
        AI_USAGE_DETAIL_MODE: mode,
        AI_CREDIT_RULES_JSON: {
          ...env.AI_CREDIT_RULES_JSON,
          costMultiplier: 1.2,
        },
      } as Env;
      for (const modelId of ["test-model", "free-model", "missing-model"]) {
        const recorded = persistStepUsage(
          db,
          id,
          {
            usage: { inputTokens: 1000, outputTokens: 100 },
            response: { id: modelId, modelId },
          } as StepContext,
          "test",
          { ...detailEnv, AI_PROVIDER: modelEnv(modelId).AI_PROVIDER },
        );
        if (modelId === "missing-model")
          await expect(recorded).rejects.toMatchObject({
            code: "billing_config_invalid",
          });
        else await recorded;
      }
      const audits = await db.select().from(userSchema.aiUsageCosts);
      expect(audits).toHaveLength(
        mode === "all" ? 3 : mode === "unpriced" ? 1 : 0,
      );
      if (mode === "unpriced") {
        expect(audits[0].model).toBe("missing-model");
        expect(audits[0].costUsd).toBeNull();
        expect(audits[0].pricing.status).toBe("unknown");
      }
      expect(await agentTaskService.getAgentTask(db, id)).toMatchObject({
        totalInputTokens: 3000,
        totalOutputTokens: 300,
        creditMultiplier: 1.2,
        creditsCharged: 0.00288,
      });
      expect((await readOnlyUsagePeriod(db)).aiCost).toBeCloseTo(0.0024, 12);
      expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.00288);
    },
  );

  it.each(["all", "unpriced", "off"] as const)(
    "calculates mixed steps independently with detail mode %s",
    async (mode) => {
      const { db } = await createBillingFixture();
      const id = await createAgentTask(db, {
        totalCost: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadTokens: 0,
      });
      for (const usage of [
        { inputTokens: 1000, outputTokens: 100 },
        { inputTokens: 0, outputTokens: 0 },
        {
          inputTokens: 2000,
          outputTokens: 200,
          raw: { service_tier: "priority" },
        },
      ]) {
        const recorded = persistStepUsage(
          db,
          id,
          {
            usage,
            response: {
              id: crypto.randomUUID(),
              modelId: "test-model-snapshot",
            },
            providerMetadata: { openrouter: { usage: { cost: 999 } } },
          } as unknown as StepContext,
          "test",
          { ...pricedEnv, AI_USAGE_DETAIL_MODE: mode } as Env,
        );
        if (usage.raw)
          await expect(recorded).rejects.toMatchObject({
            code: "billing_config_invalid",
          });
        else await recorded;
      }
      const task = await agentTaskService.getAgentTask(db, id);
      expect(task?.totalCost).toBeCloseTo(0.0024, 12);
      expect(task?.totalInputTokens).toBe(3000);
      const audits = await db.select().from(userSchema.aiUsageCosts);
      expect(audits).toHaveLength(
        mode === "all" ? 3 : mode === "unpriced" ? 1 : 0,
      );
      if (mode === "unpriced") {
        expect(audits[0].model).toBe("test-model");
        expect(audits[0].costUsd).toBeNull();
        expect(audits[0].pricing.status).toBe("unknown");
      }
      expect((await readOnlyUsagePeriod(db)).aiCreditsUsed).toBe(0.0024);
      expect((await readOnlyUsagePeriod(db)).aiCost).toBeCloseTo(0.0024, 12);
    },
  );
});

describe("energy model tests", () => {
  it("uses and charges the explicitly selected energy model independently", async () => {
    const { db, token } = await createAuthedRouteFixture();
    const normal = {
      ...cloudflareBinding,
      model: "normal-model",
      baseUrl: cloudflareBinding.baseUrl,
    };
    const energy = {
      ...cloudflareBinding,
      model: "energy-model",
      baseUrl: cloudflareBinding.baseUrl,
    };
    vi.mocked(generateText).mockImplementationOnce(async (options) => {
      expect(options.model).toMatchObject({ modelId: "energy-model" });
      const step = {
        text: "pong",
        usage: { inputTokens: 1000, outputTokens: 100 },
        response: { id: "energy-test", modelId: "energy-model" },
      };
      await (options.onStepFinish as (step: StepContext) => Promise<void>)(
        step as StepContext,
      );
      return step as never;
    });
    const response = await aiRouter.request(
      "https://example.test/test-model",
      {
        method: "POST",
        headers: {
          Cookie: `${ACCESS_TOKEN_COOKIE_NAME}=${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ mode: "energy" }),
      },
      {
        ...env,
        AI_PROVIDER: JSON.stringify({ normal, energy }),
      },
    );
    expect(await response.json()).toEqual({ ok: true, response: "pong" });
    const [audit] = await db.select().from(userSchema.aiUsageCosts);
    expect(audit.pricing).toMatchObject({
      mode: "energy",
      provider: "cloudflare",
      model: "energy-model",
      totalUsd: 0.012,
    });
  });
});

beforeEach(async () => {
  for (const [model, rates] of Object.entries({
    "llama-test": { input: 2, output: 2, cache_read: 2 },
    "test-model": { input: 2, output: 4, cache_read: 0.5 },
    "free-model": { input: 0, output: 0 },
    "normal-model": { input: 1, output: 2 },
    "energy-model": { input: 10, output: 20 },
  }))
    await seedModelPrice("cloudflare", model, rates);
});
