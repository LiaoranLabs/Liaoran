import { cloudflareBinding, seedModelPrice } from "./ai-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import { serverConfiguredModel } from "../src/lib/ai-providers";
import { generateText } from "ai";
import { resolveUsageCost } from "../src/lib/ai-provider/usage-cost";
import { calculateUsageCost } from "../src/lib/ai-provider/pricing/calculate";
import {
  checkModelPricing,
  resolveModelPrice,
  syncModelPrices,
  syncConfiguredModelPrices,
} from "../src/lib/ai-provider/pricing/store";
import { fetchModelPriceUpdate } from "../src/lib/ai-provider/pricing/sync";
import { saveModelPrice } from "../src/lib/ai-provider/pricing/repository";
import { normalizeStepUsage, priceAiUsage } from "../src/lib/billing/ai-usage";
import { globalStore } from "./postgres-helpers";

const identity = {
  provider: "cloudflare",
  source: "cloudflare" as const,
  model: "test-model",
  version: "test-version",
};
const price = { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 };

afterEach(() => vi.restoreAllMocks());

describe("AI pricing preflight", () => {
  const modelEnv = {
    ...env,
    AI_PROVIDER: JSON.stringify({
      normal: { ...cloudflareBinding, model: "test-model" },
    }),
  };
  it("uses versioned official prices including explicit zero rates", async () => {
    await seedModelPrice("cloudflare", "test-model", { input: 0, output: 0 });
    expect(await checkModelPricing(modelEnv)).toEqual({
      provider: "cloudflare",
      model: "test-model",
    });
    const resolved = await resolveModelPrice(
      modelEnv,
      "cloudflare",
      "test-model",
    );
    expect(resolved).toMatchObject({
      source: "cloudflare",
      price: { input: 0, output: 0 },
    });
    expect(resolved.version).toBeTruthy();
  });
  it("rejects retired price sources", async () => {
    await expect(
      fetchModelPriceUpdate(modelEnv, { provider: "openai", model: "gpt-4.1" }),
    ).rejects.toThrow("Unsupported AI provider");
  });
  it("uses official prices when the retired override variable is present", async () => {
    await seedModelPrice("cloudflare", "test-model", price);
    const withLegacyOverride = {
      ...modelEnv,
      AI_PRICING_OVERRIDES_JSON: JSON.stringify({
        "cloudflare/test-model": { input: 0, output: 0 },
      }),
    };
    await expect(checkModelPricing(withLegacyOverride)).resolves.toEqual({
      provider: "cloudflare",
      model: "test-model",
    });
    await expect(
      resolveModelPrice(withLegacyOverride, "cloudflare", "test-model"),
    ).resolves.toMatchObject({ source: "cloudflare", price });
  });
  it("reports an unavailable price when the initial official lookup fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("unavailable", { status: 503 }),
    );
    await expect(checkModelPricing(cfEnv)).resolves.toMatchObject({
      reason: "pricing_unavailable",
    });
    expect(await rows()).toHaveLength(0);
  });

  it("records an unknown source when provider configuration cannot be resolved", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const result = await resolveUsageCost(
      { ...env, AI_PROVIDER: "invalid-json" },
      {
        responseModel: "response-snapshot",
        requestId: "request-1",
        usage: { inputTokens: 1000, outputTokens: 200 },
      },
    );
    expect(result).toMatchObject({
      status: "unknown",
      source: "unknown",
      provider: "unknown",
      model: "response-snapshot",
      requestId: "request-1",
      reason: "pricing_unavailable",
      totalUsd: null,
      tokens: { input: 1000, output: 200 },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("starts OpenRouter without fetching or requiring model prices", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(checkModelPricing(orEnv)).resolves.toEqual({
      provider: "openrouter",
      model: orModel,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });

});

describe("AI usage cost calculation", () => {
  it("charges disjoint cache/text/reasoning token categories exactly once", () => {
    const result = calculateUsageCost({
      ...identity,
      price,
      usage: {
        inputTokens: 1000,
        outputTokens: 200,
        inputTokenDetails: {
          noCacheTokens: 600,
          cacheReadTokens: 300,
          cacheWriteTokens: 100,
        },
        outputTokenDetails: { textTokens: 150, reasoningTokens: 50 },
      },
    });
    expect(result.status).toBe("calculated");
    expect(result.totalUsd).toBeCloseTo(0.005265, 12);
    expect(result.breakdown).toEqual({
      input: 0.0018,
      cacheRead: 0.00009,
      cacheWrite: 0.000375,
      output: 0.00225,
      reasoning: 0.00075,
    });
  });

  it("uses a distinct reasoning rate when the catalog supplies one", () => {
    const result = calculateUsageCost({
      ...identity,
      price: { input: 3, output: 10, reasoning: 20 },
      usage: {
        inputTokens: 0,
        outputTokens: 100,
        outputTokenDetails: { reasoningTokens: 40 },
      },
    });
    expect(result.totalUsd).toBeCloseTo(0.0014, 12);
  });

  it.each([600, 700])(
    "accepts OpenRouter's disjoint and inclusive cache-write counts (%s)",
    (noCacheTokens) => {
      const result = calculateUsageCost({
        ...identity,
        provider: "openrouter",
        includesCacheWritesInNoCacheTokens: true,
        price,
        usage: {
          inputTokens: 1000,
          outputTokens: 200,
          inputTokenDetails: {
            noCacheTokens,
            cacheReadTokens: 300,
            cacheWriteTokens: 100,
          },
          outputTokenDetails: { textTokens: 150, reasoningTokens: 50 },
        },
      });
      expect(result.status).toBe("calculated");
      expect(result.totalUsd).toBeCloseTo(0.005265, 12);
      expect(result.tokens).toEqual({
        input: 600,
        cacheRead: 300,
        cacheWrite: 100,
        output: 150,
        reasoning: 50,
      });
    },
  );

  it.each([
    {
      provider: "anthropic",
      noCacheTokens: 700,
      includesCacheWritesInNoCacheTokens: false,
    },
    {
      provider: "openrouter",
      noCacheTokens: 650,
      includesCacheWritesInNoCacheTokens: true,
    },
    {
      provider: "openrouter",
      noCacheTokens: 1000,
      includesCacheWritesInNoCacheTokens: true,
    },
  ])(
    "still rejects inconsistent cache-write counts: %j",
    ({ provider, noCacheTokens, includesCacheWritesInNoCacheTokens }) => {
      expect(
        calculateUsageCost({
          ...identity,
          provider,
          includesCacheWritesInNoCacheTokens,
          price,
          usage: {
            inputTokens: 1000,
            outputTokens: 200,
            inputTokenDetails: {
              noCacheTokens,
              cacheReadTokens: 300,
              cacheWriteTokens: 100,
            },
          },
        }),
      ).toMatchObject({
        status: "unknown",
        reason: "inconsistent_token_details",
      });
    },
  );

  it("selects the highest crossed input context tier, without including output tokens", () => {
    const tiers = [
      {
        input: 9,
        output: 45,
        tier: { type: "context" as const, size: 400_000 },
      },
      {
        input: 6,
        output: 30,
        tier: { type: "context" as const, size: 200_000 },
      },
    ];
    const calculate = (inputTokens: number) =>
      calculateUsageCost({
        ...identity,
        price: { ...price, tiers },
        usage: { inputTokens, outputTokens: 500_000 },
      });
    expect(calculate(200_000).rates?.input).toBe(3);
    expect(calculate(200_001).rates?.input).toBe(6);
    expect(calculate(400_001).rates?.input).toBe(9);
  });

  it.each([false, true])(
    "rejects retired long-context prices even with explicit tiers (%s)",
    (withTiers) => {
      const unsupportedPrice = {
        ...price,
        context_over_200k: { input: 6, output: 30 },
        ...(withTiers
          ? {
              tiers: [
                {
                  input: 6,
                  output: 30,
                  tier: { type: "context" as const, size: 272_000 },
                },
              ],
            }
          : {}),
      };
      expect(
        calculateUsageCost({
          ...identity,
          price: unsupportedPrice,
          usage: { inputTokens: 250_000, outputTokens: 10 },
        }),
      ).toMatchObject({
        status: "unknown",
        reason: "invalid_model_price",
        totalUsd: null,
      });
    },
  );

  it("preserves known free prices", () => {
    expect(
      calculateUsageCost({
        ...identity,
        price: { input: 0, output: 0 },
        usage: { inputTokens: 100, outputTokens: 50 },
      }),
    ).toMatchObject({ status: "calculated", totalUsd: 0 });
  });

  it("keeps missing model/cache prices unknown, with tokens for later recalculation", () => {
    const usage = {
      inputTokens: 100,
      outputTokens: 50,
      inputTokenDetails: { cacheReadTokens: 20 },
    };
    expect(calculateUsageCost({ ...identity, usage })).toMatchObject({
      status: "unknown",
      totalUsd: null,
      reason: "missing_model_price",
      tokens: { input: 80, cacheRead: 20 },
    });
    expect(
      calculateUsageCost({
        ...identity,
        price: { input: 1, output: 2 },
        usage,
      }),
    ).toMatchObject({
      status: "unknown",
      totalUsd: null,
      reason: "missing_cache_price",
    });
  });

  it.each([
    undefined,
    { inputTokens: 0 },
    { inputTokens: -1, outputTokens: 0 },
    { inputTokens: 1.2, outputTokens: 1 },
    { inputTokens: Number.NaN, outputTokens: 1 },
  ])("does not invent missing or invalid usage: %j", (usage) => {
    expect(calculateUsageCost({ ...identity, price, usage })).toMatchObject({
      status: "unknown",
      totalUsd: null,
    });
  });

  it.each([
    {
      inputTokens: 10,
      outputTokens: 0,
      inputTokenDetails: { cacheReadTokens: 11 },
    },
    {
      inputTokens: 10,
      outputTokens: 0,
      inputTokenDetails: { noCacheTokens: 9 },
    },
    {
      inputTokens: 10,
      outputTokens: 1,
      outputTokenDetails: { reasoningTokens: 2 },
    },
    {
      inputTokens: 10,
      outputTokens: 1,
      inputTokenDetails: { cacheWriteTokens: 0.5 },
    },
  ])("rejects inconsistent token breakdowns: %j", (usage) => {
    expect(calculateUsageCost({ ...identity, price, usage }).status).toBe(
      "unknown",
    );
  });
});

const model = "@cf/test/model";
const cfEnv = {
  ...env,
  AI_PROVIDER: JSON.stringify({
    normal: { ...cloudflareBinding, model, apiKey: "test-token" },
  }),
};
const catalog = (input = "0.000002") => ({
  data: [
    {
      id: model,
      pricing: {
        prompt: input,
        completion: "0.000004",
        input_cache_read: "0.0000005",
      },
    },
    {
      id: "@cf/unused/model",
      pricing: { prompt: "0.0001", completion: "0.0002" },
    },
  ],
});
const rows = () =>
  globalStore().sql.exec(
    "SELECT *, xmin::text AS revision FROM ai_models ORDER BY created_at, id",
  );

describe("official model prices and ai_models history", () => {
  it("queries the enabled Cloudflare model and stores only its exact match", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(catalog()));
    const result = await syncModelPrices(cfEnv);
    expect(result.inserted).toBe(true);
    expect(await rows()).toHaveLength(1);
    const url = new URL(String(fetch.mock.calls[0][0]));
    expect(url.hostname).toBe("api.cloudflare.com");
    expect(url.pathname).toBe(
      "/client/v4/accounts/test-account/ai/models/search",
    );
    expect(
      new Headers(fetch.mock.calls[0][1]?.headers).get("authorization"),
    ).toBe("Bearer test-token");
    expect(url.searchParams.get("search")).toBe(model);
    expect(url.searchParams.get("format")).toBe("openrouter");
    expect(await resolveModelPrice(cfEnv, "cloudflare", model)).toMatchObject({
      source: "cloudflare",
      version: result.row.id,
      price: { input: 2, output: 4, cache_read: 0.5 },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["retired-source", "obsolete-format"])(
    "refreshes %s prices once without rewriting historical rows",
    async (scenario) => {
      const historicalPricing = {
        endpoints: [
          {
            provider: "Cloudflare",
            tag: "cloudflare",
            models: [model],
            rates: { input: 99, output: 99 },
          },
        ],
        ...(scenario === "obsolete-format"
          ? { legacyVersion: "old-version" }
          : {}),
      };
      await globalStore().sql.exec(
        "INSERT INTO ai_models (provider, model, source, pricing, fetched_at) VALUES ($1, $2, $3, $4::jsonb, $5)",
        "cloudflare",
        model,
        scenario === "retired-source" ? "retired-catalog" : "cloudflare",
        JSON.stringify(historicalPricing),
        "2020-01-01T00:00:00.000Z",
      );
      const [historical] = await rows();
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json(catalog()),
      );
      expect(await resolveModelPrice(cfEnv, "cloudflare", model)).toMatchObject({
        source: "cloudflare",
        price: { input: 2, output: 4, cache_read: 0.5 },
      });
      expect((await syncModelPrices(cfEnv)).inserted).toBe(false);
      const saved = await rows();
      expect(saved).toHaveLength(2);
      expect(saved.find((row) => row.id === historical.id)).toEqual(historical);
    },
  );

  it("does no row writes on unchanged sync, including concurrent syncs", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(catalog()),
    );
    const results = await Promise.all([
      syncModelPrices(cfEnv),
      syncModelPrices(cfEnv),
    ]);
    expect(results.filter((result) => result.inserted)).toHaveLength(1);
    expect(results[0].row.id).toBe(results[1].row.id);
    const before = await rows();
    expect((await syncModelPrices(cfEnv)).inserted).toBe(false);
    expect(await rows()).toEqual(before);
    await expect(
      globalStore().sql.exec("UPDATE ai_models SET source = 'override'"),
    ).rejects.toThrow(/permission denied/);
  });

  it("appends A -> B -> A and immediately reads the newest version", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(catalog()));
    const first = await syncModelPrices(cfEnv);
    const before = (await rows())[0];
    fetch.mockResolvedValueOnce(Response.json(catalog("0.000009")));
    const second = await syncModelPrices(cfEnv);
    expect(
      (await resolveModelPrice(cfEnv, "cloudflare", model)).price?.input,
    ).toBe(9);
    fetch.mockResolvedValueOnce(Response.json(catalog()));
    const third = await syncModelPrices(cfEnv);
    expect(new Set([first.row.id, second.row.id, third.row.id]).size).toBe(3);
    expect(await rows()).toHaveLength(3);
    expect((await rows())[0]).toEqual(before);
    expect(await resolveModelPrice(cfEnv, "cloudflare", model)).toMatchObject({
      version: third.row.id,
      price: { input: 2 },
    });
  });

  it("retains existing rows after upstream failure or an older response", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(catalog()));
    const result = await syncModelPrices(cfEnv);
    const before = await rows();
    fetch.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    await expect(syncModelPrices(cfEnv)).rejects.toThrow("503");
    const stale = await saveModelPrice(globalStore(), {
      ...result.row,
      fetchedAt: "2020-01-01T00:00:00.000Z",
      pricing: {
        endpoints: [
          {
            provider: "Cloudflare",
            tag: "cloudflare",
            models: [model],
            rates: { input: 999, output: 999 },
          },
        ],
      },
    });
    expect(stale.inserted).toBe(false);
    expect(await rows()).toEqual(before);
  });

  it("accepts Cloudflare wrapped responses and rejects search results without an exact match", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ result: catalog() }));
    expect((await fetchModelPriceUpdate(cfEnv)).pricing.endpoints).toHaveLength(
      1,
    );
    fetch.mockResolvedValueOnce(Response.json({ data: [catalog().data[1]] }));
    await expect(syncModelPrices(cfEnv)).rejects.toThrow(
      "no exact model match",
    );
    expect(await rows()).toHaveLength(0);
  });

  it("seeds only the enabled model on first use and never seeds a full catalog", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(catalog()));
    expect(
      (await resolveModelPrice(cfEnv, "cloudflare", model)).price?.input,
    ).toBe(2);
    expect(await rows()).toHaveLength(1);
    expect(
      (await resolveModelPrice(cfEnv, "cloudflare", "@cf/unused/model")).price,
    ).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("prices Cloudflare third-party snapshots by the requested catalog ID", async () => {
    const selected = {
      ...env,
      AI_PROVIDER: JSON.stringify({
        normal: { ...cloudflareBinding, model: "openai/gpt-4.1" },
      }),
    };
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        model_id: "openai/gpt-4.1",
        provider_id: "openai",
        pricing: {
          "Input tokens (per 1M)": 2,
          "Output tokens (per 1M)": 8,
          "Cached input tokens (per 1M)": 0.5,
        },
      }),
    );
    const synced = await syncModelPrices(selected);
    const priced = await priceAiUsage(
      selected,
      {
        inputTokens: 1000,
        outputTokens: 100,
        cacheReadTokens: 0,
        cost: 0,
        modelId: "gpt-4.1-2025-04-14",
      },
      { inputTokens: 1000, outputTokens: 100 },
    );
    expect(priced.cost).toBeCloseTo(0.0028, 12);
    expect(priced.modelId).toBe("gpt-4.1-2025-04-14");
    expect(priced.pricing).toMatchObject({
      provider: "cloudflare",
      model: "openai/gpt-4.1",
      version: synced.row.id,
      source: "cloudflare",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("preserves historical provider rows while new calls use the new Cloudflare identity", async () => {
    const old = await saveModelPrice(globalStore(), {
      provider: "cloudflare-workers-ai",
      model,
      source: "cloudflare",
      fetchedAt: new Date().toISOString(),
      pricing: {
        endpoints: [
          {
            provider: "Cloudflare",
            tag: "cloudflare",
            models: [model],
            rates: { input: 99, output: 99 },
          },
        ],
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(catalog()));
    const next = await syncModelPrices(cfEnv);
    expect(next.row.provider).toBe("cloudflare");
    expect(
      (await rows()).find((row) => row.id === old.row.id)?.pricing,
    ).toEqual(old.row.pricing);
    expect(await rows()).toHaveLength(2);
  });
});

const orModel = "deepseek/deepseek-v4-flash";
const actualModel = "deepseek/deepseek-v4-flash-20260423";
const orEnv = {
  ...env,
  AI_PROVIDER: JSON.stringify({
    normal: { provider: "openrouter", model: orModel, apiKey: "test-key" },
  }),
};
describe("OpenRouter reported billing", () => {
  it("ignores historical rates and never synchronizes OpenRouter prices", async () => {
    await seedModelPrice("openrouter", orModel, price);
    const fetch = vi.spyOn(globalThis, "fetch");
    await syncConfiguredModelPrices(orEnv);
    await syncConfiguredModelPrices(orEnv);
    await expect(syncModelPrices(orEnv)).rejects.toThrow(
      "openrouter does not use synchronized model prices",
    );
    const priced = await priceAiUsage(
      orEnv,
      {
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 0,
        cost: 999,
      },
      { inputTokens: 1000, outputTokens: 200, raw: { cost: 0.004321 } },
      { billing: { actualProvider: "Serving vendor" } },
      "gen-reported",
    );
    expect(priced.cost).toBe(0.004321);
    expect(priced.pricing).toMatchObject({
      method: "reported",
      status: "calculated",
      version: null,
      actualProvider: "Serving vendor",
      requestId: "gen-reported",
    });
    expect(priced.pricing.rates).toBeUndefined();
    expect(priced.pricing.breakdown).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(1);
  });

  it.each([0, 0.004321])(
    "retains reported cost %s and token details through the SDK",
    async (cost) => {
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () =>
          Response.json({
            id: "gen-cache-write",
            model: actualModel,
            provider: "Alibaba",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: "pong" },
                finish_reason: "stop",
              },
            ],
            usage: {
              prompt_tokens: 1000,
              completion_tokens: 200,
              cost,
              prompt_tokens_details: {
                cached_tokens: 300,
                cache_write_tokens: 100,
              },
              completion_tokens_details: { reasoning_tokens: 50 },
            },
          }),
        );
      const response = await generateText({
        model: serverConfiguredModel(orEnv),
        prompt: "ping",
        maxRetries: 0,
      });
      const priced = await priceAiUsage(
        orEnv,
        normalizeStepUsage(response.steps[0]),
        response.usage,
        response.providerMetadata,
        response.response.id,
      );
      expect(priced.cost).toBe(cost);
      expect(priced.pricing).toMatchObject({
        method: "reported",
        status: "calculated",
        actualProvider: "Alibaba",
        requestId: "gen-cache-write",
        tokens: {
          input: 600,
          cacheRead: 300,
          cacheWrite: 100,
          output: 150,
          reasoning: 50,
        },
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await rows()).toHaveLength(0);
    },
  );

  it.each([
    undefined,
    null,
    -1,
    "0.004",
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])(
    "rejects invalid reported cost %s even with legacy metadata and prices",
    async (cost) => {
      await seedModelPrice("openrouter", orModel, price);
      const priced = await priceAiUsage(
        orEnv,
        {
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 0,
          cost: 999,
        },
        { inputTokens: 1000, outputTokens: 200, raw: { cost } },
        { openrouter: { usage: { cost: 0.001 } } },
      );
      expect(priced.pricing).toMatchObject({
        method: "reported",
        status: "unknown",
        totalUsd: null,
        reason: "missing_or_invalid_reported_cost",
        tokens: { input: 1000, output: 200 },
      });
    },
  );

  it("accepts legacy SDK cost metadata without raw usage", async () => {
    const priced = await priceAiUsage(
      orEnv,
      {
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 0,
        cost: 0,
      },
      { inputTokens: 1000, outputTokens: 200 },
      { openrouter: { provider: "Vendor", usage: { cost: 0.0123 } } },
    );
    expect(priced.cost).toBe(0.0123);
    expect(priced.pricing).toMatchObject({
      method: "reported",
      actualProvider: "Vendor",
    });
  });
});
