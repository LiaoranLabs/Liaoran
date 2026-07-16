import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyServerProviderProjection,
  invalidateModelCache,
  listModels,
  listProviders,
  normalizeOpenAiCompatibleBaseUrl,
  readAiProviderDefault,
  requireDispatchBinding,
  serverConfiguredModel,
  type ProviderEnv,
} from "../src/lib/ai-providers";

function providerEnv(config: Record<string, unknown>): ProviderEnv {
  return {
    AI_PROVIDER: JSON.stringify(config),
  } as unknown as ProviderEnv;
}

interface OpenAiModelInternals {
  provider: string;
  modelId: string;
  config: {
    url: (options: { path: string }) => string;
    headers: () => Record<string, string>;
    fetch?: typeof fetch;
  };
}

function modelInternals(model: unknown): OpenAiModelInternals {
  return model as OpenAiModelInternals;
}

afterEach(() => {
  invalidateModelCache("openai-compatible");
  vi.unstubAllGlobals();
});

describe("server-enforced AI providers", () => {
  it("normalizes a /v1 API root and rejects origins without it", () => {
    expect(
      normalizeOpenAiCompatibleBaseUrl(
        "  http://host.docker.internal:8000/api/v1///  ",
      ),
    ).toBe("http://host.docker.internal:8000/api/v1");
    expect(() =>
      normalizeOpenAiCompatibleBaseUrl("https://provider.example"),
    ).toThrow("ending in /v1");
    expect(() =>
      normalizeOpenAiCompatibleBaseUrl("file:///tmp/provider/v1"),
    ).toThrow("HTTP(S)");
    for (const suffix of ["?", "#"]) {
      expect(() =>
        normalizeOpenAiCompatibleBaseUrl(
          `https://provider.example/v1${suffix}`,
        ),
      ).toThrow("ending in /v1");
    }
  });

  it("uses only AI_PROVIDER for the unfiltered /models catalog", async () => {
    const env = providerEnv({
      provider: "openai-compatible",
      model: "deepseek-chat",
      baseUrl: "https://server-provider.example/v1/",
      apiKey: "server-key",
    });
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "deepseek-chat" },
            { id: "vendor/model-with-slash", name: "Vendor model" },
            { id: "llama-3.3-local" },
          ],
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(listModels("openai-compatible", env)).resolves.toEqual([
      { id: "deepseek-chat", name: "deepseek-chat" },
      { id: "vendor/model-with-slash", name: "Vendor model" },
      { id: "llama-3.3-local", name: "llama-3.3-local" },
    ]);
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(input)).toBe("https://server-provider.example/v1/models");
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer server-key",
    );
    expect(listProviders(env)).toEqual([
      expect.objectContaining({
        name: "openai-compatible",
        configured: true,
        auth: "api-key-base-url",
      }),
    ]);
  });

  it("omits Authorization for a server-configured no-key endpoint", async () => {
    const env = providerEnv({
      provider: "openai-compatible",
      model: "local-model",
      baseUrl: "http://localhost:8000/v1",
    });
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const model = modelInternals(serverConfiguredModel(env as unknown as Env));

    expect(model.provider).toBe("openai-compatible.chat");
    expect(model.config.url({ path: "/chat/completions" })).toBe(
      "http://localhost:8000/v1/chat/completions",
    );
    await model.config.fetch?.("http://localhost:8000/v1/chat/completions", {
      headers: {
        authorization: "Bearer not-required",
        "x-request-marker": "kept",
      },
    });
    const [, init] = fetchMock.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.get("x-request-marker")).toBe("kept");
  });

  it("resolves the run model from AI_PROVIDER alone", () => {
    // Stored run metadata is audit-only by construction now: model
    // resolution accepts no caller-provided provider/model/db at all.
    const env = providerEnv({
      provider: "openai-compatible",
      model: "server-model",
      baseUrl: "https://server-provider.example/v1",
      apiKey: "server-key",
    });

    const model = modelInternals(serverConfiguredModel(env as unknown as Env));
    expect(model.provider).toBe("openai-compatible.chat");
    expect(model.modelId).toBe("server-model");
    expect(model.config.url({ path: "/chat/completions" })).toBe(
      "https://server-provider.example/v1/chat/completions",
    );
  });

  it("ignores historical agent overrides in API projection and dispatch", () => {
    const env = providerEnv({
      provider: "openai-compatible",
      model: "server-model",
      baseUrl: "https://server-provider.example/v1",
    });
    const historical = {
      id: "agent-1",
      botConfig: {
        persona: "developer",
        provider: "openai",
        model: "user-model",
      },
    };

    expect(applyServerProviderProjection(env, historical)).toEqual({
      id: "agent-1",
      botConfig: {
        persona: "developer",
        provider: "openai-compatible",
        model: "server-model",
      },
    });
    expect(requireDispatchBinding(env)).toEqual({
      ok: true,
      provider: "openai-compatible",
      model: "server-model",
    });
    expect(applyServerProviderProjection({}, historical)).toEqual({
      id: "agent-1",
      botConfig: { persona: "developer" },
    });
    expect(requireDispatchBinding({})).toMatchObject({
      ok: false,
      status: 503,
      body: expect.objectContaining({ code: "provider_not_configured" }),
    });
  });

  it("does not surface or dispatch incomplete server configuration", async () => {
    const missingApiKey = providerEnv({
      provider: "openai",
      model: "gpt-test",
      apiKey: "   ",
    });
    const missingBaseUrl = providerEnv({
      provider: "openai-compatible",
      model: "local-model",
    });
    const invalidBaseUrl = providerEnv({
      provider: "openai-compatible",
      model: "local-model",
      baseUrl: "https://provider.example",
    });
    const missingAiBinding = providerEnv({
      provider: "workers-ai",
      model: "@cf/test/model",
    });
    const configuredAiBinding = {
      ...missingAiBinding,
      AI: {},
    } as unknown as ProviderEnv;

    for (const env of [
      missingApiKey,
      missingBaseUrl,
      invalidBaseUrl,
      missingAiBinding,
    ]) {
      expect(readAiProviderDefault(env)).toBeNull();
      expect(requireDispatchBinding(env)).toMatchObject({ ok: false });
    }
    expect(listProviders(missingApiKey)).toEqual([
      expect.objectContaining({ name: "openai", configured: false }),
    ]);
    expect(listProviders(missingBaseUrl)).toEqual([
      expect.objectContaining({
        name: "openai-compatible",
        configured: false,
      }),
    ]);
    expect(listProviders(missingAiBinding)).toEqual([
      expect.objectContaining({ name: "workers-ai", configured: false }),
    ]);
    expect(readAiProviderDefault(configuredAiBinding)).toEqual({
      provider: "workers-ai",
      model: "@cf/test/model",
    });
  });
});
