import { describe, expect, it, vi } from "vitest";
import { getAiProvider } from "../src/lib/ai-provider";
import type { UsageCostContext } from "../src/lib/ai-provider/provider";

const usage = { inputTokens: 1000, outputTokens: 200 };

describe("billing provider contracts", () => {
  it("uses per-call reported costs without model-price I/O or retained state", async () => {
    const provider = getAiProvider("openrouter");
    const loadModelPrice = vi.fn<UsageCostContext["loadModelPrice"]>();
    expect(provider.usesStoredPrices).toBe(false);
    expect(provider.fetchModelPrices).toBeUndefined();
    for (const cost of [0, 0.0123]) {
      const result = await provider.resolveCostSource({
        usage: { ...usage, raw: { cost } },
        providerMetadata: { openrouter: { usage: { cost: 999 } } },
        loadModelPrice,
      });
      expect(result).toMatchObject({
        source: "openrouter",
        version: null,
        reportedCost: { totalUsd: cost },
      });
    }
    expect(loadModelPrice).not.toHaveBeenCalled();
  });

  it("requires catalog prices for Cloudflare even when the receipt reports a cost", async () => {
    const provider = getAiProvider("cloudflare");
    const loadModelPrice = vi
      .fn<UsageCostContext["loadModelPrice"]>()
      .mockResolvedValue({
        source: "cloudflare",
        version: "catalog-v1",
        price: { input: 2, output: 8 },
      });
    const result = await provider.resolveCostSource({
      usage: { ...usage, raw: { cost: 999 } },
      loadModelPrice,
    });
    expect(result).toMatchObject({
      source: "cloudflare",
      version: "catalog-v1",
      price: { input: 2, output: 8 },
    });
    expect(result.reportedCost).toBeUndefined();
    expect(loadModelPrice).toHaveBeenCalledTimes(1);
    loadModelPrice.mockRejectedValue(new Error("catalog unavailable"));
    await expect(
      provider.resolveCostSource({ usage, loadModelPrice }),
    ).rejects.toThrow("catalog unavailable");
  });

  it.each(["openai", "constructor", "__proto__"])(
    "rejects unsupported registry keys: %s",
    (provider) => {
      expect(() => getAiProvider(provider)).toThrow(
        "Unsupported AI provider",
      );
    },
  );
});
