import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asSchema } from "ai";
import { createTestDatabase } from "../scripts/lib/postgres-test-database.mjs";
import { migratePostgres } from "../scripts/lib/postgres-migrations.mjs";
import { createGlobalDb, createTenantDb } from "../src/db";
import { PostgresStore } from "../src/db/postgres";
import * as globalSchema from "../src/db/schema/global";
import * as schema from "../src/db/schema/tenant";
import { createWebSearchTool } from "../src/lib/agent-tools/web-search";
import type { ToolDeps } from "../src/lib/agent-tools/types";
import { recordAiUsage } from "../src/lib/billing/ai-usage";
import { createBilledWebSearch } from "../src/lib/billing/web-search-usage";

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
  await migratePostgres({ connectionString: database.connectionString });
});

afterAll(async () => {
  await database?.drop();
});

async function fixture(options: { credits?: number; mode?: string } = {}) {
  const userId = crypto.randomUUID();
  const postgres = { connectionString: database.connectionString };
  const global = createGlobalDb(postgres);
  const now = new Date();
  await global.insert(globalSchema.user).values({
    id: userId,
    name: "Search test",
    email: `${userId}@test.local`,
    createdAt: now,
    updatedAt: now,
  });
  const db = createTenantDb(
    new PostgresStore(postgres, userId),
    async () => {},
  );
  const [run] = await db
    .insert(schema.agentTasks)
    .values({ agentId: "agent" })
    .returning();
  const requestId = crypto.randomUUID();
  const websearch = vi.fn(async (request: { query: string }) =>
    Response.json({
      items: [
        {
          title: "Cloudflare docs",
          url: "https://developers.cloudflare.com/web-search/",
          description: "A".repeat(800),
          lastModifiedDate: "2026-11-12",
        },
      ],
      metadata: { query: request.query, requestId, latencyMs: 1 },
    }),
  );
  const quota = {
    aiCredits: options.credits ?? 1,
    maxFileBytes: "1MB",
    maxTasks: 100,
    maxProjects: 10,
    agentAutoRunsPerDay: 100,
    skills: true,
    mcpAccess: true,
    codeExecution: true,
    webAccess: true,
    customAgents: true,
    sandbox: false,
  };
  const env = {
    HYPERDRIVE: postgres,
    AI: { websearch },
    AI_PROVIDER: JSON.stringify({
      normal: { provider: "openrouter", model: "test", apiKey: "test" },
    }),
    BILLING_PLAN_QUOTAS_JSON: { free: quota, pro: quota, max: quota },
    AI_CREDIT_RULES_JSON: {
      costMultiplier: 1.2,
      minimumUsdPerRun: 0,
      roundingDecimalPlaces: 6,
    },
    AI_USAGE_DETAIL_MODE: options.mode ?? "all",
  } as unknown as Env;
  const source = createBilledWebSearch(env, db, run.id)!;
  const tool = createWebSearchTool({ webSearch: source } as ToolDeps);
  const execute = (input = { query: "Cloudflare search", count: 5 }) =>
    tool.execute!(input, { toolCallId: crypto.randomUUID(), messages: [] });
  const read = async () => ({
    run: (await db.select().from(schema.agentTasks))[0],
    period: (await db.select().from(schema.usagePeriods))[0],
    details: await db.select().from(schema.aiUsageCosts),
  });
  return { db, env, run, source, tool, execute, read, websearch, requestId };
}

describe("Cloudflare web search billing", () => {
  it("uses Ceramic and the default gateway, preserves tool output and charges request costs", async () => {
    const f = await fixture();
    const result = await f.execute();
    expect(f.websearch).toHaveBeenCalledWith(
      expect.objectContaining({
        gatewayId: "default",
        provider: "ceramic",
        query: "Cloudflare search",
        limit: 5,
      }),
    );
    expect(result).toMatchObject({ ok: true, data: { kind: "text" } });
    expect(JSON.stringify(result)).toContain(
      "https://developers.cloudflare.com/web-search/",
    );
    expect(JSON.stringify(result)).not.toContain("A".repeat(501));
    const state = await f.read();
    expect(state.run).toMatchObject({
      totalCost: 0.00025,
      settledCost: 0.00025,
      creditsCharged: 0.0003,
      totalInputTokens: 0,
      totalOutputTokens: 0,
    });
    expect(state.period).toMatchObject({
      aiCost: 0.00025,
      aiCreditsUsed: 0.0003,
      aiRunCount: 0,
    });
    expect(state.details).toHaveLength(1);
    expect(state.details[0].id).toBe(
      `web_search:cloudflare:ceramic:${f.requestId}`,
    );
    expect(state.details[0].pricing).toMatchObject({
      kind: "web_search",
      requestId: f.requestId,
      requests: { count: 1, unitCostUsd: 0.00025 },
    });
  });

  it("charges a successful empty search", async () => {
    const f = await fixture();
    f.websearch.mockResolvedValue(
      Response.json({ items: [], metadata: { requestId: f.requestId } }),
    );
    expect(await f.execute()).toMatchObject({
      ok: true,
      data: { text: expect.stringContaining("(no matches)") },
    });
    expect((await f.read()).run.creditsCharged).toBe(0.0003);
  });

  it.each([
    () =>
      Promise.resolve(
        Response.json(
          {
            error: {
              code: "web_search_rate_limited",
              status: 429,
              retryable: true,
            },
          },
          { status: 429 },
        ),
      ),
    () => Promise.reject(new Error("Network unavailable")),
    () => Promise.resolve(Response.json({ invalid: true })),
  ])("does not charge failed or malformed responses", async (response) => {
    const f = await fixture();
    f.websearch.mockImplementation(response);
    expect(await f.execute()).toMatchObject({ ok: false });
    const state = await f.read();
    expect(state.run.creditsCharged).toBe(0);
    expect(state.details).toHaveLength(0);
  });

  it("blocks before calling Cloudflare when credits are exhausted", async () => {
    const f = await fixture({ credits: 0 });
    await expect(f.execute()).rejects.toMatchObject({
      code: "ai_credits_exhausted",
    });
    expect(f.websearch).not.toHaveBeenCalled();
    expect((await f.read()).details).toHaveLength(0);
  });

  it("deduplicates concurrent settlement of the same request", async () => {
    const f = await fixture();
    await Promise.all([
      f.source.search({ query: "same" }),
      f.source.search({ query: "same" }),
    ]);
    const state = await f.read();
    expect(state.run.totalCost).toBe(0.00025);
    expect(state.run.creditsCharged).toBe(0.0003);
    expect(state.details).toHaveLength(1);
  });

  it("debits purchased credits after the plan allowance is exhausted", async () => {
    const f = await fixture({ credits: 0 });
    await f.db.insert(schema.creditWallets).values({
      balance: 0.001,
      granted: 0.001,
    });
    await f.execute();
    const [wallet] = await f.db.select().from(schema.creditWallets);
    expect(wallet).toMatchObject({ balance: 0.0007, used: 0.0003 });
    expect((await f.read()).period.aiPurchasedCreditsUsed).toBe(0.0003);
  });

  it("keeps successful searches distinct when upstream omits request IDs", async () => {
    const f = await fixture();
    f.websearch.mockImplementation(async () => Response.json({ items: [] }));
    await f.source.search({ query: "first" });
    await f.source.search({ query: "second" });
    const state = await f.read();
    expect(state.run.creditsCharged).toBe(0.0006);
    expect(state.details).toHaveLength(2);
  });

  it.each(["off", "unpriced"])(
    "retains search billing records and deduplicates with model details set to %s",
    async (mode) => {
      const f = await fixture({ mode });
      await f.source.search({ query: "same" });
      await f.source.search({ query: "same" });
      const state = await f.read();
      expect(state.run.creditsCharged).toBe(0.0003);
      expect(state.details).toHaveLength(1);
    },
  );

  it("isolates matching request IDs across tenants", async () => {
    const first = await fixture();
    const second = await fixture();
    second.websearch.mockResolvedValue(
      Response.json({ items: [], metadata: { requestId: first.requestId } }),
    );
    await first.source.search({ query: "tenant one" });
    await second.source.search({ query: "tenant two" });
    expect((await first.read()).run.creditsCharged).toBe(0.0003);
    expect((await second.read()).run.creditsCharged).toBe(0.0003);
    expect((await second.read()).details).toHaveLength(1);
  });

  it("shares the run minimum and multiplier with model steps without adding tokens", async () => {
    const f = await fixture();
    f.env.AI_CREDIT_RULES_JSON = {
      costMultiplier: 1.2,
      minimumUsdPerRun: 0.01,
      roundingDecimalPlaces: 6,
    } as Env["AI_CREDIT_RULES_JSON"];
    await recordAiUsage({
      env: f.env,
      db: f.db,
      agentTaskId: f.run.id,
      usage: {
        inputTokens: 4,
        outputTokens: 2,
        cacheReadTokens: 0,
        cost: 0.001,
      },
    });
    f.env.AI_CREDIT_RULES_JSON = {
      costMultiplier: 3,
      minimumUsdPerRun: 0.01,
      roundingDecimalPlaces: 6,
    } as Env["AI_CREDIT_RULES_JSON"];
    await f.source.search({ query: "search after model step" });
    const state = await f.read();
    expect(state.run).toMatchObject({
      totalCost: 0.00125,
      creditsCharged: 0.01,
      creditMultiplier: 1.2,
      totalInputTokens: 4,
      totalOutputTokens: 2,
    });
    expect(state.period.aiRunCount).toBe(1);
  });

  it("rolls back the cost record and run totals when period settlement fails", async () => {
    const f = await fixture();
    const update = f.db.update.bind(f.db);
    const failure = vi.spyOn(f.db, "update").mockImplementation(((
      table: unknown,
    ) => {
      if (table === schema.usagePeriods) throw new Error("Settlement failed");
      return update(table as typeof schema.agentTasks);
    }) as typeof f.db.update);
    try {
      await expect(
        f.source.search({ query: "rollback" }),
      ).rejects.toMatchObject({ code: "billing_entitlement_unavailable" });
    } finally {
      failure.mockRestore();
    }
    expect((await f.read()).details).toHaveLength(0);
    expect((await f.read()).run.creditsCharged).toBe(0);
    await f.source.search({ query: "retry settlement" });
    expect((await f.read()).run.creditsCharged).toBe(0.0003);
  });

  it.each(["all", "off", "unpriced"])(
    "keeps model cost retention unchanged in %s mode",
    async (mode) => {
      const f = await fixture({ mode });
      await recordAiUsage({
        env: f.env,
        db: f.db,
        agentTaskId: f.run.id,
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cost: 0.001,
          pricing: {
            status: "calculated",
            method: "reported",
            provider: "openrouter",
            model: "test",
            version: null,
            source: "openrouter",
            totalUsd: 0.001,
          },
        },
      });
      const state = await f.read();
      expect(state.details).toHaveLength(mode === "all" ? 1 : 0);
      expect(state.run.creditsCharged).toBe(0.0012);
      expect(state.period.aiRunCount).toBe(1);
    },
  );

  it("validates the Cloudflare query and result-count limits", async () => {
    const f = await fixture();
    const validate = asSchema(f.tool.inputSchema).validate!;
    for (const input of [
      { query: "" },
      { query: "x".repeat(1025) },
      { query: "x", count: 11 },
      { query: "x", count: 1.5 },
    ]) {
      expect((await validate(input)).success).toBe(false);
    }
    expect((await validate({ query: "valid", count: 10 })).success).toBe(true);
    expect(f.websearch).not.toHaveBeenCalled();
  });

  it("returns an actionable tool error when the binding is missing", async () => {
    const f = await fixture();
    const source = createBilledWebSearch(
      { ...f.env, AI: undefined } as unknown as Env,
      f.db,
      f.run.id,
    );
    expect(source).toBeNull();
    const tool = createWebSearchTool({ webSearch: source } as ToolDeps);
    expect(
      await tool.execute!(
        { query: "test" },
        { toolCallId: "missing", messages: [] },
      ),
    ).toMatchObject({ ok: false, error: { code: "not_configured" } });
    expect(f.websearch).not.toHaveBeenCalled();
  });
});
