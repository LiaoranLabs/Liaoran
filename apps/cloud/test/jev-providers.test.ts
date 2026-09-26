import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTenantDb } from "../src/db";
import * as schema from "../src/db/schema/tenant";
import { requireAiBinding } from "../src/lib/ai-config";
import {
  evaluateJev,
  JevAnswerSchema,
  shouldSkipRecurringTask,
} from "../src/lib/jev";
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
import { cloudflareBinding, jevCatalog, seedModelPrice } from "./ai-fixtures";

const normal = { ...cloudflareBinding, model: "openai/gpt-4.1" };
const cloudflare = { ...cloudflareBinding, model: "typesafe/jev" };
const openrouter = {
  provider: "openrouter",
  model: "typesafe/jev-1.13",
  apiKey: "private-or-key",
};
const configured = (decision: object) => ({
  ...env,
  AI_PROVIDER: JSON.stringify({ normal, decision }),
});
const receipt = {
  model: "jev-1.13.0",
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
const orReceipt = {
  ...receipt,
  model: "typesafe/jev-1.13-20260917",
  provider: "TypeSafe",
  id: "gen-decision",
  usage: { ...receipt.usage, cost: 0.000123 },
};
async function fixture() {
  await seedModelPrice("cloudflare", normal.model, { input: 2, output: 8 });
  const { userId, token } = await createBillingFixture("jev-provider");
  return {
    token,
    db: createTenantDb(tenantStore(userId), async () => undefined),
  };
}
afterEach(() => vi.restoreAllMocks());

describe("Jev HTTP channels", () => {
  it.each([
    cloudflare,
    openrouter,
    { ...openrouter, baseUrl: "https://proxy.example/v1/" },
  ])("uses the $provider protocol and credentials", async (config) => {
    const binding = requireAiBinding(configured(config), "decision");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(receipt));
    expect(await evaluateJev(binding, { pending: true })).toEqual(receipt);
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe(
      binding.baseUrl +
        (binding.provider === "cloudflare" ? "/run" : "/systemone"),
    );
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${binding.apiKey}`);
    const body = JSON.parse(String(init?.body));
    expect(binding.provider === "cloudflare" ? body.input : body).toMatchObject(
      { state: { pending: true }, questions: { patrol: { type: "choice" } } },
    );
    if (binding.provider === "cloudflare")
      expect(headers.get("cf-aig-skip-cache")).toBe("true");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    { success: true, result: receipt },
    { state: "Completed", result: receipt },
    { success: true, result: { state: "Completed", result: receipt } },
  ])("unwraps a successful Cloudflare envelope (%j)", async (body) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(body),
    );
    expect(
      await evaluateJev(
        requireAiBinding(configured(cloudflare), "decision"),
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
      evaluateJev(requireAiBinding(configured(cloudflare), "decision"), {}),
    ).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(["http", "envelope", "json", "timeout"])(
    "never retries failed HTTP requests (%s)",
    async (failure) => {
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () => {
          if (failure === "timeout")
            throw new DOMException("Timeout", "TimeoutError");
          if (failure === "http")
            return new Response("offline", { status: 503 });
          if (failure === "json") return new Response("invalid");
          return Response.json({ success: false, result: receipt });
        });
      await expect(
        evaluateJev(requireAiBinding(configured(cloudflare), "decision"), {}),
      ).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each([cloudflare, openrouter])(
    "uses $provider billing and settles a trigger once",
    async (binding) => {
      const { db } = await fixture();
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (url) =>
          Response.json(
            String(url).endsWith(".json")
              ? jevCatalog
              : binding.provider === "openrouter"
                ? orReceipt
                : receipt,
          ),
        );
      const input = {
        env: configured(binding),
        db,
        taskId: "patrol",
        triggerAt: new Date().toISOString(),
        state: {},
      };
      const result = await runAiDecision(input);
      expect(result).toMatchObject({
        status: "completed",
        provider: binding.provider,
        responseModel:
          binding.provider === "openrouter" ? orReceipt.model : receipt.model,
      });
      expect(result.costUsd).toBeCloseTo(
        binding.provider === "openrouter"
          ? orReceipt.usage.cost
          : 0.000042,
        12,
      );
      expect(result).not.toHaveProperty("pricing");
      expect((await runAiDecision(input)).id).toBe(result.id);
      const costs = await db.select().from(schema.aiUsageCosts);
      expect(costs).toHaveLength(1);
      expect(costs[0]).toMatchObject({
        agentTaskId: null,
        decisionId: result.id,
        provider: binding.provider,
        model: binding.model,
        pricing: {
          source: binding.provider,
          model: binding.model,
          tokens: { input: 1000, output: 70 },
          totalUsd: result.costUsd,
        },
        costUsd: result.costUsd,
      });
      if (binding.provider === "openrouter")
        expect(costs[0].pricing).toMatchObject({
          actualProvider: "TypeSafe",
          requestId: orReceipt.id,
          method: "reported",
          version: null,
        });
      expect(
        (await db.select().from(schema.usagePeriods))[0],
      ).toMatchObject({
        aiDecisionCount: 1,
        aiRunCount: 0,
        aiInputTokens: 1000,
        aiOutputTokens: 70,
      });
      expect(fetch).toHaveBeenCalledTimes(
        binding.provider === "openrouter" ? 1 : 2,
      );
    },
  );
  it("settles the Cloudflare /run response and keeps a low-confidence skip runnable", async () => {
    const { db } = await fixture();
    // Shape and values observed in AI Gateway's Jev response, 2026-09-22.
    const result = {
      model: "jev-1.13.0",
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
          String(url).endsWith(".json")
            ? jevCatalog
            : { state: "Completed", result },
        ),
      );
    const input = {
      env: configured(cloudflare),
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
    expect(shouldSkipRecurringTask(JevAnswerSchema.parse(settled.answer))).toBe(false);
    expect(settled.costUsd).toBeCloseTo(0.000126588, 12);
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
  it("retains unpriced OpenRouter receipts without usage", async () => {
    const { db } = await fixture();
    const invalid = {
      ...orReceipt,
      usage: undefined,
    };
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json(invalid));
    const input = {
      env: configured(openrouter),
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
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await db.select().from(schema.aiDecisions))[0]).toMatchObject({
      status: "unpriced",
      costUsd: null,
    });
    const costs = await db.select().from(schema.aiUsageCosts);
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({
      agentTaskId: null,
      provider: "openrouter",
      costUsd: null,
      pricing: { mode: "decision", status: "unknown", totalUsd: null },
    });
    expect((await db.select().from(schema.usagePeriods))[0]).toMatchObject(
      {
        aiDecisionCount: 0,
        aiCreditsUsed: 0,
      },
    );
  });
  it.each([undefined, null, -1, "0.001"])(
    "rejects Jev reported cost %s without repeating inference",
    async (cost) => {
      const { db } = await fixture();
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () =>
          Response.json({
            ...orReceipt,
            usage: { ...orReceipt.usage, cost },
          }),
        );
      const input = {
        env: configured(openrouter),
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
      expect(fetch).toHaveBeenCalledTimes(1);
      const [audit] = await db.select().from(schema.aiUsageCosts);
      expect(audit).toMatchObject({
        costUsd: null,
        pricing: {
          mode: "decision",
          method: "reported",
          status: "unknown",
          reason: "missing_or_invalid_reported_cost",
          tokens: { input: 1000, output: 70 },
          requestId: orReceipt.id,
        },
      });
      expect(
        (await db.select().from(schema.usagePeriods))[0],
      ).toMatchObject({ aiDecisionCount: 0, aiCreditsUsed: 0 });
    },
  );

  it.each([0, 0.01])(
    "settles Jev cost %s using the shared credit multiplier",
    async (cost) => {
      const { db } = await fixture();
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json({
          ...orReceipt,
          usage: { ...orReceipt.usage, cost },
        }),
      );
      const selected = {
        ...configured(openrouter),
        AI_CREDIT_RULES_JSON: JSON.stringify({
          costMultiplier: 1.2,
          minimumUsdPerRun: 0,
          roundingDecimalPlaces: 6,
        }),
      };
      const input = {
        env: selected,
        db,
        taskId: "patrol",
        triggerAt: new Date().toISOString(),
        state: {},
      };
      const result = await runAiDecision(input);
      expect(result).toMatchObject({
        status: "completed",
        costUsd: cost,
        creditsCharged: cost * 1.2,
      });
      expect(
        (await db.select().from(schema.usagePeriods))[0],
      ).toMatchObject({
        aiCost: cost,
        aiDecisionCost: cost,
        aiCreditsUsed: cost * 1.2,
        aiDecisionCount: 1,
      });
    },
  );

  it("settles OpenRouter decisions at reported cost without serving-provider or snapshot matching", async () => {
    const { db } = await fixture();
    const response = {
      ...orReceipt,
      provider: undefined,
      model: "new-jev-snapshot",
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(response),
    );
    const settled = await runAiDecision({
      env: configured(openrouter),
      db,
      taskId: "patrol",
      triggerAt: new Date().toISOString(),
      state: {},
    });
    expect(settled.status).toBe("completed");
    expect(settled.responseModel).toBe(response.model);
    expect(settled.costUsd).toBe(orReceipt.usage.cost);
    const costs = await db.select().from(schema.aiUsageCosts);
    expect(costs).toHaveLength(1);
    expect(costs[0].pricing).toMatchObject({
      status: "calculated",
      provider: "openrouter",
      model: openrouter.model,
      method: "reported",
      version: null,
    });
  });
  it.each([cloudflare])(
    "blocks $provider inference without prices",
    async (binding) => {
      const { db } = await fixture();
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("offline", { status: 503 }));
      await expect(
        runAiDecision({
          env: configured(binding),
          db,
          taskId: "patrol",
          triggerAt: new Date().toISOString(),
          state: {},
        }),
      ).rejects.toMatchObject({ code: "billing_config_invalid" });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(String(fetch.mock.calls[0][0])).not.toMatch(
        /\/(run|systemone)$/,
      );
    },
  );
  it.each([cloudflare, openrouter])(
    "exposes and tests $provider decision without disclosing credentials",
    async (binding) => {
      const { token } = await fixture();
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
        Response.json(
          String(url).endsWith(".json")
            ? jevCatalog
            : binding.provider === "cloudflare"
              ? receipt
              : orReceipt,
        ),
      );
      const selected = configured(binding);
      const modes = await aiRouter.request(
        "https://example.test/modes",
        authedGet(token),
        selected,
      );
      const text = await modes.text();
      expect(JSON.parse(text)).toContainEqual({
        mode: "decision",
        configured: true,
        provider: binding.provider,
        model: binding.model,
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
    },
  );
});

describe("Cloudflare catalog prices", () => {
  it("synchronizes only Cloudflare in mixed provider modes", async () => {
    const selected = {
      ...env,
      AI_PROVIDER: JSON.stringify({
        normal: openrouter,
        energy: openrouter,
        decision: cloudflare,
      }),
    };
    expect(readPricingTargets(selected)).toEqual([
      { provider: "cloudflare", model: cloudflare.model },
    ]);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json(jevCatalog));
    await syncConfiguredModelPrices(selected);
    expect(fetch).toHaveBeenCalledTimes(1);
    const rows = await globalStore().sql.exec("SELECT provider, model FROM ai_models");
    expect(Array.from(rows, (row) => ({ ...row }))).toEqual([
      { provider: "cloudflare", model: cloudflare.model },
    ]);
  });

  it("validates model identity, units, nonnegative rates and unknown charges", () => {
    expect(
      parseCloudflareCatalogPrice(jevCatalog, cloudflare.model).endpoints[0]
        .rates,
    ).toEqual({ input: 0.042, output: 0, cache_read: 0 });
    for (const value of [
      { ...jevCatalog, model_id: "other/model" },
      { ...jevCatalog, provider_id: "other" },
      {
        ...jevCatalog,
        pricing: { "Input tokens (per token)": 1, "Output tokens (per 1M)": 0 },
      },
      { ...jevCatalog, pricing: { ...jevCatalog.pricing, "Per request": 1 } },
      {
        ...jevCatalog,
        pricing: { ...jevCatalog.pricing, "Input tokens (per 1M)": -1 },
      },
    ])
      expect(() =>
        parseCloudflareCatalogPrice(value, cloudflare.model),
      ).toThrow();
    const anthropic = {
      model_id: "anthropic/claude-sonnet-4.5",
      provider_id: "anthropic",
      pricing: {
        ...jevCatalog.pricing,
        "Cache creation tokens (per 1M)": 3.75,
      },
    };
    expect(
      parseCloudflareCatalogPrice(anthropic, anthropic.model_id).endpoints[0]
        .rates?.cache_write,
    ).toBe(3.75);
  });
  it("versions prices and retains the last valid version after a failed refresh", async () => {
    const selected = configured(cloudflare);
    const target = { provider: "cloudflare", model: cloudflare.model };
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json(jevCatalog));
    expect((await syncModelPrices(selected, target)).inserted).toBe(true);
    expect((await syncModelPrices(selected, target)).inserted).toBe(false);
    expect(fetch.mock.calls[0][0]).toBe(cloudflareCatalogUrl(cloudflare.model));
    expect(
      new Headers(fetch.mock.calls[0][1]?.headers).has("authorization"),
    ).toBe(false);
    fetch.mockImplementation(async () =>
      Response.json({
        ...jevCatalog,
        pricing: { ...jevCatalog.pricing, "Input tokens (per 1M)": 0.05 },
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
  it("deduplicates mode price identities and updates healthy sources when another fails", async () => {
    const selected = {
      ...env,
      AI_PROVIDER: JSON.stringify({
        normal,
        energy: normal,
        decision: cloudflare,
      }),
    };
    expect(readPricingTargets(selected)).toHaveLength(2);
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        String(url).includes("typesafe-jev")
          ? Response.json(jevCatalog)
          : new Response("offline", { status: 503 }),
      );
    await expect(syncConfiguredModelPrices(selected)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      Array.from(
        await globalStore().sql.exec("SELECT provider, model FROM ai_models"),
        (row) => ({ ...row }),
      ),
    ).toEqual([{ provider: "cloudflare", model: cloudflare.model }]);
  });
});
