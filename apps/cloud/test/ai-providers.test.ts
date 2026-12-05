import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText } from "ai";
import {
  AiModeSchema,
  readAiConfiguration,
  requireAiBinding,
} from "../src/lib/ai-config";
import { readPricingTargets } from "../src/lib/ai-provider/pricing/sync";
import {
  applyServerProviderProjection,
  listModels,
  readAiProviderDefault,
  requireDispatchBinding,
  serverConfiguredModel,
} from "../src/lib/ai-providers";
import { cloudflareBinding } from "./ai-fixtures";

const providerEnv = (normal: Record<string, unknown>) => ({
  AI_PROVIDER: JSON.stringify({ normal }),
});
const openrouter = {
  provider: "openrouter",
  model: "server-model",
  apiKey: "private-key",
};
const custom = {
  ...openrouter,
  provider: "custom",
  baseUrl: "https://provider.example/api/v1",
};
const chatPath = (provider: string) =>
  provider === "cloudflare" ? "/v1/chat/completions" : "/chat/completions";
afterEach(() => vi.restoreAllMocks());

describe("server-enforced HTTP providers", () => {
  it("normalizes defaults and keeps normal and energy modes independent", () => {
    const env = {
      AI_PROVIDER: JSON.stringify({
        normal: openrouter,
        energy: {
          ...cloudflareBinding,
          model: "openai/gpt-4.1",
          baseUrl: cloudflareBinding.baseUrl + "///",
        },
      }),
    };
    expect(requireAiBinding(env).baseUrl).toBe("https://openrouter.ai/api/v1");
    expect(requireAiBinding(env, "energy").baseUrl).toBe(
      cloudflareBinding.baseUrl,
    );
    expect(readAiProviderDefault(env, "energy")).toEqual({
      provider: "cloudflare",
      model: "openai/gpt-4.1",
    });
  });
  it.each([
    null,
    {},
    { ...cloudflareBinding, model: "retired-model" },
    { provider: "retired" },
  ])(
    "ignores the retired decision binding without changing runtime or pricing modes: %j",
    (decision) => {
      const current = { normal: openrouter, energy: cloudflareBinding };
      const env = { AI_PROVIDER: JSON.stringify({ ...current, decision }) };
      expect(readAiConfiguration(env)).toEqual(
        readAiConfiguration({ AI_PROVIDER: JSON.stringify(current) }),
      );
      expect(requireDispatchBinding(env)).toEqual({
        ok: true,
        provider: openrouter.provider,
        model: openrouter.model,
      });
      expect(readPricingTargets(env)).toEqual([
        { provider: cloudflareBinding.provider, model: cloudflareBinding.model },
      ]);
    },
  );
  it("exposes only normal and energy modes and rejects decision requests", () => {
    expect(AiModeSchema.options).toEqual(["normal", "energy"]);
    expect(AiModeSchema.safeParse("decision").success).toBe(false);
  });
  it.each([
    "typesafe",
    "workers-ai",
    "openai-compatible",
    "openai",
    "claude",
    "ollama",
  ])("rejects retired provider %s", (provider) => {
    expect(
      requireDispatchBinding(providerEnv({ ...openrouter, provider })),
    ).toMatchObject({ ok: false, status: 503 });
  });
  it("rejects incomplete URLs, keys and old price fields without exposing secrets", () => {
    const invalid = [
      { ...openrouter, apiKey: " " },
      { ...cloudflareBinding, baseUrl: undefined },
      ...[
        "https://example.test",
        "file:///tmp/v1",
        "https://u:secret@example.test/v1",
        "https://example.test/v1?",
        "https://example.test/v1#",
      ].map((baseUrl) => ({ ...openrouter, baseUrl })),
      { ...cloudflareBinding, baseUrl: cloudflareBinding.baseUrl + "/v1" },
      { ...openrouter, pricingProvider: "openai" },
      { ...openrouter, pricingModel: "gpt-4.1" },
    ];
    for (const normal of invalid) {
      expect(() => readAiConfiguration(providerEnv(normal))).toThrow(
        "AI_PROVIDER",
      );
      expect(requireDispatchBinding(providerEnv(normal)).ok).toBe(false);
    }
    expect(() =>
      readAiConfiguration({ AI_PROVIDER: '{"apiKey":"SECRET"' }),
    ).not.toThrow("SECRET");
    expect(() =>
      readAiConfiguration({ AI_PROVIDER: JSON.stringify(openrouter) }),
    ).toThrow("normal");
  });
  it.each(["", "not-json", '{"input":0}', {}])(
    "ignores the retired price override variable: %j",
    (value) => {
      const env = providerEnv(openrouter);
      const withLegacyOverride = { ...env, AI_PRICING_OVERRIDES_JSON: value };
      expect(readAiConfiguration(withLegacyOverride)).toEqual(
        readAiConfiguration(env),
      );
      expect(requireDispatchBinding(withLegacyOverride)).toEqual({
        ok: true,
        provider: openrouter.provider,
        model: openrouter.model,
      });
    },
  );
  it.each([cloudflareBinding, openrouter, custom])(
    "uses HTTP credentials and preserves request headers for $provider",
    async (binding) => {
      const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
          choices: [
            {
              message: { role: "assistant", content: "pong" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      );
      const env = providerEnv(binding);
      const result = await generateText({
        model: serverConfiguredModel(env),
        prompt: "ping",
        headers: { "x-request-marker": "kept" },
        maxRetries: 0,
      });
      expect(result.text).toBe("pong");
      const [url, init] = fetch.mock.calls[0];
      expect(String(url)).toBe(
        requireAiBinding(env).baseUrl + chatPath(binding.provider),
      );
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${binding.apiKey}`);
      expect(headers.get("x-request-marker")).toBe("kept");
      if (binding.provider === "cloudflare") {
        expect(headers.get("cf-aig-gateway-id")).toBe("default");
        expect(headers.get("cf-aig-skip-cache")).toBe("true");
      }
    },
  );
  it.each([cloudflareBinding, openrouter, custom])(
    "isolates concurrent normal and energy credentials for $provider",
    async (base) => {
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (_url, init) => {
          const body = JSON.parse(String(init?.body));
          return Response.json({
            choices: [
              {
                message: { role: "assistant", content: body.model },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          });
        });
      const selected = {
        normal: {
          ...base,
          model: "normal-model",
          apiKey: "normal-key",
          baseUrl:
            base.provider === "cloudflare"
              ? "https://normal.example/accounts/normal/ai"
              : "https://normal.example/v1",
        },
        energy: {
          ...base,
          model: "energy-model",
          apiKey: "energy-key",
          baseUrl:
            base.provider === "cloudflare"
              ? "https://energy.example/accounts/energy/ai"
              : "https://energy.example/v1",
        },
      };
      const env = { AI_PROVIDER: JSON.stringify(selected) };
      // Create both before using either: registry instances must not retain bindings.
      const models = [
        serverConfiguredModel(env),
        serverConfiguredModel(env, "energy"),
      ];
      const results = await Promise.all(
        models.map((model) => generateText({ model, prompt: "ping", maxRetries: 0 })),
      );
      expect(results.map((result) => result.text)).toEqual([
        "normal-model",
        "energy-model",
      ]);
      expect(fetch).toHaveBeenCalledTimes(2);
      for (const [url, init] of fetch.mock.calls) {
        const body = JSON.parse(String(init?.body));
        const binding =
          body.model === "normal-model" ? selected.normal : selected.energy;
        expect(String(url)).toBe(binding.baseUrl + chatPath(base.provider));
        expect(new Headers(init?.headers).get("authorization")).toBe(
          `Bearer ${binding.apiKey}`,
        );
      }
    },
  );
  it("lists OpenRouter models through the configured root", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        data: [{ id: "a" }, { id: "b", name: "B" }, { id: "a" }],
      }),
    );
    expect(
      await listModels(
        "openrouter",
        providerEnv({ ...openrouter, baseUrl: "https://proxy.example/v1/" }),
      ),
    ).toEqual([
      { id: "a", name: "a" },
      { id: "b", name: "B" },
    ]);
    expect(fetch.mock.calls[0][0]).toBe("https://proxy.example/v1/models");
    await expect(
      listModels("cloudflare", providerEnv(openrouter)),
    ).rejects.toThrow("controlled");
  });
  it("paginates Cloudflare hosted models and includes configured third-party chat models", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          result: [
            { name: "@cf/chat", task: { name: "Text Generation" } },
            { name: "@cf/embed", task: { name: "Text Embeddings" } },
          ],
          result_info: { total_pages: 2 },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          result: [{ name: "@cf/other", task: { name: "Text Generation" } }],
        }),
      );
    const models = await listModels(
      "cloudflare",
      providerEnv({ ...cloudflareBinding, model: "openai/gpt-4.1" }),
    );
    expect(models.map((m) => m.id)).toEqual([
      "openai/gpt-4.1",
      "@cf/chat",
      "@cf/other",
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("ignores historical agent settings and returns only public model identities", () => {
    const historical = {
      id: "agent",
      botConfig: {
        persona: "dev",
        provider: "openai",
        model: "old",
        ollamaBaseUrl: "http://old",
      },
    };
    expect(
      applyServerProviderProjection(providerEnv(openrouter), historical),
    ).toEqual({
      id: "agent",
      botConfig: {
        persona: "dev",
        provider: "openrouter",
        model: "server-model",
      },
    });
    expect(applyServerProviderProjection({}, historical)).toEqual({
      id: "agent",
      botConfig: { persona: "dev" },
    });
    expect(requireDispatchBinding(providerEnv(openrouter))).toEqual({
      ok: true,
      provider: "openrouter",
      model: "server-model",
    });
  });
});
