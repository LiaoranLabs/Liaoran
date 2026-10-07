import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTenantDb } from "../src/db";
import * as schema from "../src/db/schema/tenant";
import { readAiConfiguration, requireAiBinding } from "../src/lib/ai-config";
import {
  DecisionAnswerSchema,
  requestDecision,
  shouldSkipRecurringTask,
} from "../src/lib/decision";
import {
  cloudflareCatalogUrl,
  parseCloudflareCatalogPrice,
} from "../src/lib/ai-provider/cloudflare-catalog";
import {
  syncConfiguredModelPrices,
  syncModelPrices,
  resolveModelPrice,
} from "../src/lib/ai-provider/pricing/store";
import { readPricingTargets } from "../src/lib/ai-provider/pricing/sync";
import { runAiDecision } from "../src/services/ai-decision";
import { aiRouter } from "../src/routes/ai";
import { createBillingFixture, authedGet, authedPost } from "./billing-helpers";
import { globalStore, tenantStore } from "./postgres-helpers";
import {
  clefInputPrice,
  clefModel,
  clefSearch,
  cloudflareBinding,
  partnerCatalog,
  seedModelPrice,
} from "./ai-fixtures";

const normal = { ...cloudflareBinding, model: "openai/gpt-4.1" };
const clef = { ...cloudflareBinding, model: clefModel };
const clefFlash = { ...cloudflareBinding, model: "@cf/cloudflare/clef-flash" };
const configured = (decision: object) => ({
  ...env,
  AI_PROVIDER: JSON.stringify({ normal, decision }),
});
const price = (inputTokens: number) => (inputTokens * clefInputPrice) / 1e6;
const isSearch = (url: unknown) => String(url).includes("/models/search");
const receipt = {
  model: "clef-1.0.0",
  answers: {
    patrol: {
      type: "choice",
      choice: "skip",
      confidence: 0.99,
      probabilities: { run: 0.001, skip: 0.998, uncertain: 0.001 },
    },
  },
  usage: { input_tokens: 1000, output_tokens: 70 },
};
async function fixture() {
  await seedModelPrice("cloudflare", normal.model, { input: 2, output: 8 });
  const { userId, token } = await createBillingFixture("decision-provider");
  return {
    token,
    db: createTenantDb(tenantStore(userId), async () => undefined),
  };
}
afterEach(() => vi.restoreAllMocks());

describe("Clef decision HTTP channel", () => {
  it.each([clef, clefFlash])(
    "addresses $model and sends its variant selector with the credentials",
    async (config) => {
      const binding = requireAiBinding(configured(config), "decision");
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(Response.json(receipt));
      expect(await requestDecision(binding, { pending: true })).toEqual(receipt);
      const [url, init] = fetch.mock.calls[0];
      expect(String(url)).toBe(`${binding.baseUrl}/run/${config.model}`);
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${binding.apiKey}`);
      expect(headers.get("cf-aig-skip-cache")).toBe("true");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: config.model.split("/").pop(),
        state: { pending: true },
        questions: { patrol: { type: "choice" } },
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    { ...cloudflareBinding, model: "typesafe/jev" },
    { ...cloudflareBinding, model: "openai/gpt-4.1" },
    { ...cloudflareBinding, model: "@cf/cloudflare/clef-turbo" },
    {
      provider: "openrouter",
      model: "@cf/cloudflare/clef",
      apiKey: "private-or-key",
    },
  ])("rejects %j as a decision model", async (decision) => {
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(() => readAiConfiguration(configured(decision))).toThrow(
      /hosted decision model/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    { success: true, result: receipt },
    { state: "Completed", result: receipt },
    { success: true, result: { state: "Completed", result: receipt } },
  ])("unwraps a successful Cloudflare envelope (%j)", async (body) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(body));
    expect(
      await requestDecision(
        requireAiBinding(configured(clef), "decision"),
        {},
      ),
    ).toEqual(receipt);
  });
  it.each([
    { state: "Pending", result: receipt },
    { state: "Failed", result: receipt },
    { state: "Completed" },
  ])("rejects an incomplete Cloudflare envelope (%j)", async (body) => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(body));
    await expect(
      requestDecision(requireAiBinding(configured(clef), "decision"), {}),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["http", "context_limit", "envelope", "json", "timeout"])(
    "never retries failed HTTP requests (%s)",
    async (failure) => {
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => {
          if (failure === "timeout")
            throw new DOMException("Timeout", "TimeoutError");
          if (failure === "context_limit")
            return new Response("Input too large", { status: 413 });
          if (failure === "http")
            return new Response("offline", { status: 503 });
          if (failure === "json") return new Response("invalid");
          return Response.json({ success: false, result: receipt });
        });
      await expect(
        requestDecision(requireAiBinding(configured(clef), "decision"), {}),
      ).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it("prices hosted decision tokens and settles a trigger once", async () => {
    const { db } = await fixture();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        Response.json(isSearch(url) ? clefSearch : receipt),
      );
    const input = {
      env: configured(clef),
      db,
      taskId: "patrol",
      triggerAt: new Date().toISOString(),
      state: {},
    };
    const result = await runAiDecision(input);
    expect(result).toMatchObject({
      status: "completed",
      provider: "cloudflare",
      model: clefModel,
      responseModel: receipt.model,
    });
    expect(result.costUsd).toBeCloseTo(price(1000), 12);
    expect(result).not.toHaveProperty("pricing");
    expect((await runAiDecision(input)).id).toBe(result.id);
    const costs = await db.select().from(schema.aiUsageCosts);
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({
      agentTaskId: null,
      decisionId: result.id,
      provider: "cloudflare",
      model: clefModel,
      pricing: {
        source: "cloudflare",
        model: clefModel,
        tokens: { input: 1000, output: 70 },
        totalUsd: result.costUsd,
      },
      costUsd: result.costUsd,
    });
    expect((await db.select().from(schema.usagePeriods))[0]).toMatchObject({
      aiDecisionCount: 1,
      aiRunCount: 0,
      aiInputTokens: 1000,
      aiOutputTokens: 70,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("settles the Cloudflare /run response and keeps a low-confidence skip runnable", async () => {
    const { db } = await fixture();
    const result = {
      model: "clef-1.0.0",
      answers: {
        patrol: {
          type: "choice",
          choice: "skip",
          probabilities: { skip: 0.5, run: 0.43, uncertain: 0.07 },
          confidence: 0.25,
        },
      },
      usage: { input_tokens: 3014, output_tokens: 41 },
    };
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        Response.json(
          isSearch(url) ? clefSearch : { state: "Completed", result },
        ),
      );
    const input = {
      env: configured(clef),
      db,
      taskId: "patrol",
      triggerAt: new Date().toISOString(),
      state: {},
    };
    const settled = await runAiDecision(input);
    expect(settled).toMatchObject({
      status: "completed",
      action: "run",
      responseModel: result.model,
      answer: result.answers.patrol,
      reason: null,
    });
    expect(
      shouldSkipRecurringTask(DecisionAnswerSchema.parse(settled.answer)),
    ).toBe(false);
    expect(settled.costUsd).toBeCloseTo(price(3014), 12);
    expect(settled.creditsCharged).toBeGreaterThan(0);
    expect((await runAiDecision(input)).id).toBe(settled.id);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await db.select().from(schema.usagePeriods))[0]).toMatchObject({
      aiDecisionCount: 1,
      aiRunCount: 0,
      aiInputTokens: 3014,
      aiOutputTokens: 41,
    });
  });
  it("retains receipts without usage as unpriced", async () => {
    const { db } = await fixture();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        Response.json(
          isSearch(url) ? clefSearch : { ...receipt, usage: undefined },
        ),
      );
    const input = {
      env: configured(clef),
      db,
      taskId: "patrol",
      triggerAt: new Date().toISOString(),
      state: {},
    };
    await expect(runAiDecision(input)).rejects.toMatchObject({
      code: "billing_config_invalid",
    });
    await expect(runAiDecision(input)).rejects.toMatchObject({
      code: "billing_config_invalid",
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await db.select().from(schema.aiDecisions))[0]).toMatchObject({
      status: "unpriced",
      costUsd: null,
    });
    const costs = await db.select().from(schema.aiUsageCosts);
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({
      agentTaskId: null,
      provider: "cloudflare",
      costUsd: null,
      pricing: { mode: "decision", status: "unknown", totalUsd: null },
    });
    expect((await db.select().from(schema.usagePeriods))[0]).toMatchObject({
      aiDecisionCount: 0,
      aiCreditsUsed: 0,
    });
  });
  it("settles decision cost using the shared credit multiplier", async () => {
    const { db } = await fixture();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      Response.json(isSearch(url) ? clefSearch : receipt),
    );
    const selected = {
      ...configured(clef),
      AI_CREDIT_RULES_JSON: JSON.stringify({
        costMultiplier: 1.2,
        minimumUsdPerRun: 0,
        roundingDecimalPlaces: 6,
      }),
    };
    const result = await runAiDecision({
      env: selected,
      db,
      taskId: "patrol",
      triggerAt: new Date().toISOString(),
      state: {},
    });
    const cost = price(1000);
    expect(result).toMatchObject({ status: "completed" });
    expect(result.costUsd).toBeCloseTo(cost, 12);
    expect(result.creditsCharged).toBeCloseTo(cost * 1.2, 12);
    const [period] = await db.select().from(schema.usagePeriods);
    expect(period.aiDecisionCost).toBeCloseTo(cost, 12);
    expect(period.aiCreditsUsed).toBeCloseTo(cost * 1.2, 12);
    expect(period.aiDecisionCount).toBe(1);
  });
  it("blocks inference without prices", async () => {
    const { db } = await fixture();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("offline", { status: 503 }));
    await expect(
      runAiDecision({
        env: configured(clef),
        db,
        taskId: "patrol",
        triggerAt: new Date().toISOString(),
        state: {},
      }),
    ).rejects.toMatchObject({ code: "billing_config_invalid" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0][0])).not.toContain("/run");
  });
  it("exposes and tests the decision channel without disclosing credentials", async () => {
    const { token } = await fixture();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      Response.json(isSearch(url) ? clefSearch : receipt),
    );
    const selected = configured(clef);
    const modes = await aiRouter.request(
      "https://example.test/modes",
      authedGet(token),
      selected,
    );
    const text = await modes.text();
    expect(JSON.parse(text)).toContainEqual({
      mode: "decision",
      configured: true,
      provider: "cloudflare",
      model: clefModel,
    });
    expect(text).not.toContain("private-");
    expect(text).not.toContain("baseUrl");
    const response = await aiRouter.request(
      "https://example.test/test-model",
      authedPost(token, { mode: "decision" }),
      selected,
    );
    expect(await response.json()).toMatchObject({
      ok: true,
      mode: "decision",
      response: "skip",
    });
  });
});

describe("Cloudflare model prices", () => {
  it("searches hosted decision models and uses the catalog for third-party models", async () => {
    const selected = {
      ...env,
      AI_PROVIDER: JSON.stringify({ normal, decision: clef }),
    };
    expect(readPricingTargets(selected)).toEqual([
      { provider: "cloudflare", model: normal.model },
      { provider: "cloudflare", model: clefModel },
    ]);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        Response.json(isSearch(url) ? clefSearch : partnerCatalog),
      );
    await syncConfiguredModelPrices(selected);
    const [catalogUrl, search] = fetch.mock.calls.map(([url]) => String(url));
    expect(catalogUrl).toBe(cloudflareCatalogUrl(normal.model));
    expect(search).toContain("/accounts/test-account/ai/models/search");
    expect(new URL(search).searchParams.get("format")).toBe("openrouter");
    expect(
      (await resolveModelPrice(selected, "cloudflare", clefModel)).price?.input,
    ).toBeCloseTo(clefInputPrice, 12);
    const rows = await globalStore().sql.exec(
      "SELECT provider, model FROM ai_models ORDER BY model",
    );
    expect(Array.from(rows, (row) => ({ ...row }))).toEqual([
      { provider: "cloudflare", model: clefModel },
      { provider: "cloudflare", model: normal.model },
    ]);
  });

  it("skips providers that report their own costs", async () => {
    const openrouter = {
      provider: "openrouter",
      model: "openai/gpt-4.1",
      apiKey: "private-or-key",
    };
    expect(
      readPricingTargets({
        ...env,
        AI_PROVIDER: JSON.stringify({
          normal: openrouter,
          energy: openrouter,
          decision: clef,
        }),
      }),
    ).toEqual([{ provider: "cloudflare", model: clefModel }]);
  });

  it("validates model identity, units, nonnegative rates and unknown charges", () => {
    expect(
      parseCloudflareCatalogPrice(partnerCatalog, normal.model).endpoints[0]
        .rates,
    ).toEqual({ input: 0.042, output: 0, cache_read: 0 });
    for (const value of [
      { ...partnerCatalog, model_id: "other/model" },
      { ...partnerCatalog, provider_id: "other" },
      {
        ...partnerCatalog,
        pricing: { "Input tokens (per token)": 1, "Output tokens (per 1M)": 0 },
      },
      {
        ...partnerCatalog,
        pricing: { ...partnerCatalog.pricing, "Per request": 1 },
      },
      {
        ...partnerCatalog,
        pricing: { ...partnerCatalog.pricing, "Input tokens (per 1M)": -1 },
      },
    ])
      expect(() =>
        parseCloudflareCatalogPrice(value, normal.model),
      ).toThrow();
    const anthropic = {
      model_id: "anthropic/claude-sonnet-4.5",
      provider_id: "anthropic",
      pricing: {
        ...partnerCatalog.pricing,
        "Cache creation tokens (per 1M)": 3.75,
      },
    };
    expect(
      parseCloudflareCatalogPrice(anthropic, anthropic.model_id).endpoints[0]
        .rates?.cache_write,
    ).toBe(3.75);
  });
  it("versions prices and retains the last valid version after a failed refresh", async () => {
    const selected = configured(clef);
    const target = { provider: "cloudflare", model: normal.model };
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json(partnerCatalog));
    expect((await syncModelPrices(selected, target)).inserted).toBe(true);
    expect((await syncModelPrices(selected, target)).inserted).toBe(false);
    expect(fetch.mock.calls[0][0]).toBe(cloudflareCatalogUrl(normal.model));
    expect(
      new Headers(fetch.mock.calls[0][1]?.headers).has("authorization"),
    ).toBe(false);
    fetch.mockImplementation(async () =>
      Response.json({
        ...partnerCatalog,
        pricing: { ...partnerCatalog.pricing, "Input tokens (per 1M)": 0.05 },
      }),
    );
    expect((await syncModelPrices(selected, target)).inserted).toBe(true);
    fetch.mockResolvedValue(new Response("offline", { status: 503 }));
    await expect(syncModelPrices(selected, target)).rejects.toThrow();
    expect(
      (await resolveModelPrice(selected, target.provider, target.model)).price
        ?.input,
    ).toBe(0.05);
    expect(
      await globalStore().sql.exec("SELECT id FROM ai_models"),
    ).toHaveLength(2);
  });
  it("updates healthy sources when another fails", async () => {
    const selected = {
      ...env,
      AI_PROVIDER: JSON.stringify({ normal, energy: normal, decision: clef }),
    };
    expect(readPricingTargets(selected)).toHaveLength(2);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        isSearch(url)
          ? Response.json(clefSearch)
          : new Response("offline", { status: 503 }),
      );
    await expect(syncConfiguredModelPrices(selected)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      Array.from(
        await globalStore().sql.exec("SELECT provider, model FROM ai_models"),
        (row) => ({ ...row }),
      ),
    ).toEqual([{ provider: "cloudflare", model: clefModel }]);
  });
});
