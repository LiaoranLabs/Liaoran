import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText, streamText, stepCountIs, tool, jsonSchema } from "ai";
import { env as bindings } from "cloudflare:test";
import { cloudflareBinding, seedModelPrice } from "./ai-fixtures";
import { serverConfiguredModel } from "../src/lib/ai-providers";
import { normalizeStepUsage, priceAiUsage } from "../src/lib/billing/ai-usage";

const usage = {
  prompt_tokens: 1000,
  completion_tokens: 200,
  prompt_tokens_details: { cached_tokens: 300, cache_write_tokens: 100 },
  completion_tokens_details: { reasoning_tokens: 50 },
};

function modelEnv(provider: string, extras = {}) {
  return {
    ...bindings,
    AI_PROVIDER: JSON.stringify({
      normal: {
        provider,
        model: "test-model",
        apiKey: "test-key",
        baseUrl:
          provider === "cloudflare"
            ? cloudflareBinding.baseUrl
            : "https://compatible.example/v1",
        ...extras,
      },
    }),
  } as unknown as Env;
}

function completion(extra = {}) {
  return {
    id: "gen-test",
    model: "test-model",
    provider: "Serving vendor",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "pong", reasoning: "thinking" },
        finish_reason: "stop",
      },
    ],
    usage,
    ...extra,
  };
}

function sse(chunks: unknown[]) {
  return new Response(
    chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") +
      "data: [DONE]\n\n",
    {
      headers: { "content-type": "text/event-stream" },
    },
  );
}

afterEach(() => vi.restoreAllMocks());

describe("shared compatible chat transport", () => {
  it.each(["openrouter"])(
    "uses official serving-provider prices through %s",
    async (provider) => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
        String(url).endsWith("/endpoints")
          ? Response.json({
              data: {
                id: "test-model",
                endpoints: [
                  {
                    name: "Vendor A | test-model",
                    provider_name: "Vendor A",
                    tag: "a",
                    model_id: "test-model",
                    pricing: { prompt: "0.000002", completion: "0.000004" },
                  },
                  {
                    name: "Vendor B | test-model",
                    provider_name: "Vendor B",
                    tag: "b",
                    model_id: "test-model",
                    pricing: { prompt: "0.000009", completion: "0.000012" },
                  },
                ],
              },
            })
          : sse([
              {
                id: "gen-official",
                model: "test-model",
                provider: "Vendor A",
                choices: [
                  {
                    index: 0,
                    delta: { role: "assistant", content: "pong" },
                    finish_reason: "stop",
                  },
                ],
              },
              {
                choices: [],
                usage: { prompt_tokens: 1000, completion_tokens: 200 },
              },
            ]),
      );
      const env = {
        ...bindings,
        ...modelEnv(provider),
      };
      const result = streamText({
        model: serverConfiguredModel(env),
        prompt: "ping",
        maxRetries: 0,
      });
      await result.consumeStream();
      const step = (await result.steps)[0];
      const priced = await priceAiUsage(
        env,
        normalizeStepUsage(step),
        step.usage,
        step.providerMetadata,
      );
      expect(priced.cost).toBeCloseTo(0.0028, 12);
      expect(priced.pricing).toMatchObject({
        provider: "openrouter",
        source: "openrouter",
        actualProvider: "Vendor A",
        status: "calculated",
      });
      const missing = await priceAiUsage(
        env,
        normalizeStepUsage(step),
        step.usage,
        {},
      );
      expect(missing.pricing).toMatchObject({
        status: "unknown",
        totalUsd: null,
        reason: "missing_serving_provider",
      });
    },
  );

  it("uses HTTP and catalog-model billing for Cloudflare snapshots", async () => {
    await seedModelPrice("cloudflare", "test-model", { input: 7, output: 11 });
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        completion({
          model: "upstream-model-snapshot",
          usage: { prompt_tokens: 1000, completion_tokens: 200 },
        }),
      ),
    );
    const env = modelEnv("cloudflare");
    const result = await generateText({
      model: serverConfiguredModel(env),
      prompt: "ping",
      maxRetries: 0,
    });
    expect(result.text).toBe("pong");
    expect(fetch.mock.calls[0][0]).toBe(
      cloudflareBinding.baseUrl + "/v1/chat/completions",
    );
    const step = result.steps[0];
    const priced = await priceAiUsage(
      env,
      normalizeStepUsage(step),
      step.usage,
      step.providerMetadata,
    );
    expect(priced.cost).toBeCloseTo(0.0092, 12);
    expect(priced.pricing).toMatchObject({
      provider: "cloudflare",
      model: "test-model",
      status: "calculated",
    });
    expect(priced.modelId).toBe("upstream-model-snapshot");
  });

  it.each([false, true])(
    "exposes reasoning supplied only as details (stream: %s)",
    async (streaming) => {
      const detail = { type: "reasoning.text", text: "thinking", index: 0 };
      vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        streaming
          ? sse([
              {
                choices: [
                  {
                    index: 0,
                    delta: { role: "assistant", reasoning_details: [detail] },
                  },
                ],
              },
              {
                choices: [
                  {
                    index: 0,
                    delta: { content: "pong" },
                    finish_reason: "stop",
                  },
                ],
                usage,
              },
            ])
          : Response.json(
              completion({
                choices: [
                  {
                    message: {
                      role: "assistant",
                      content: "pong",
                      reasoning_details: [detail],
                    },
                    finish_reason: "stop",
                  },
                ],
              }),
            ),
      );
      const options = {
        model: serverConfiguredModel(modelEnv("openrouter")),
        prompt: "ping",
        maxRetries: 0,
      };
      const result = streaming
        ? streamText(options)
        : await generateText(options);
      if (streaming)
        await (result as ReturnType<typeof streamText>).consumeStream();
      expect(await result.reasoningText).toBe("thinking");
    },
  );

  it.each([
    ["openrouter", false],
    ["openrouter", true],
    ["cloudflare", false],
    ["cloudflare", true],
  ] as const)(
    "keeps %s billing distinct (stream: %s)",
    async (provider, streaming) => {
      await seedModelPrice(
        provider,
        "test-model",
        provider === "openrouter"
          ? { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 }
          : { input: 6, output: 30, cache_read: 0.6, cache_write: 7.5 },
      );
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () =>
          streaming
            ? sse([
                {
                  id: "gen-test",
                  model: "test-model",
                  provider: "Serving vendor",
                  choices: [
                    {
                      index: 0,
                      delta: { role: "assistant", reasoning: "thinking" },
                    },
                  ],
                },
                {
                  choices: [
                    {
                      index: 0,
                      delta: { content: "pong" },
                      finish_reason: "stop",
                    },
                  ],
                },
                // Provider appears only in the first chunk, usage only in the last.
                { choices: [], usage },
              ])
            : Response.json(completion()),
        );
      const env = modelEnv(provider);
      const options = {
        model: serverConfiguredModel(env),
        prompt: "ping",
        maxRetries: 0,
      };
      const result = streaming
        ? streamText(options)
        : await generateText(options);
      if (streaming)
        await (result as ReturnType<typeof streamText>).consumeStream();
      expect(await result.text).toBe("pong");
      expect(await result.reasoningText).toBe("thinking");
      const step = (await result.steps)[0];
      const priced = await priceAiUsage(
        env,
        normalizeStepUsage(step),
        step.usage,
        step.providerMetadata,
        step.response.id,
      );
      expect(priced.cost).toBeCloseTo(
        provider === "openrouter" ? 0.005265 : 0.01053,
        12,
      );
      expect(priced.pricing).toMatchObject({
        provider,
        actualProvider:
          provider === "openrouter" ? "Serving vendor" : "Cloudflare",
        requestId: "gen-test",
        status: "calculated",
        tokens: {
          input: 600,
          cacheRead: 300,
          cacheWrite: 100,
          output: 150,
          reasoning: 50,
        },
      });
      expect(step.usage.raw).toMatchObject(usage);
      const [url, init] = fetch.mock.calls[0];
      expect(String(url)).toBe(
        provider === "cloudflare"
          ? cloudflareBinding.baseUrl + "/v1/chat/completions"
          : "https://compatible.example/v1/chat/completions",
      );
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer test-key",
      );
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("test-model");
      if (streaming)
        expect(body.stream_options).toEqual({ include_usage: true });
    },
  );

  it.each([
    [{ usage: { prompt_tokens: 1000 } }, "missing_or_invalid_usage"],
    [{ service_tier: "priority" }, "unsupported_service_tier"],
    [
      { usage: { ...usage, completion_tokens_details: { audio_tokens: 5 } } },
      "unsupported_audio_usage",
    ],
  ])("rejects unpriceable response details", async (extra, reason) => {
    await seedModelPrice("openrouter", "test-model", { input: 3, output: 15 });
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json(completion(extra)),
    );
    const env = modelEnv("openrouter");
    const result = await generateText({
      model: serverConfiguredModel(env),
      prompt: "ping",
      maxRetries: 0,
    });
    const step = result.steps[0];
    const priced = await priceAiUsage(
      env,
      normalizeStepUsage(step),
      step.usage,
      step.providerMetadata,
    );
    expect(priced.pricing).toMatchObject({
      status: "unknown",
      totalUsd: null,
      reason,
    });
  });

  it.each([false, true])(
    "preserves encrypted reasoning across a tool turn (stream: %s)",
    async (streaming) => {
      const detail = {
        type: "reasoning.encrypted",
        data: "signed-context",
        id: "reasoning-1",
        index: 0,
        format: "anthropic-claude-v1",
      };
      const call = {
        index: 0,
        id: "call-1",
        type: "function",
        function: { name: "lookup", arguments: "{}" },
      };
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementationOnce(async () =>
          streaming
            ? sse([
                {
                  id: "gen-1",
                  model: "test-model",
                  choices: [
                    {
                      index: 0,
                      delta: {
                        role: "assistant",
                        reasoning_details: [{ ...detail, data: "signed-" }],
                      },
                    },
                  ],
                },
                {
                  choices: [
                    {
                      index: 0,
                      delta: {
                        reasoning_details: [{ ...detail, data: "context" }],
                      },
                    },
                  ],
                },
                {
                  choices: [
                    {
                      index: 0,
                      delta: { tool_calls: [call] },
                      finish_reason: "stop",
                    },
                  ],
                  usage,
                },
              ])
            : Response.json(
                completion({
                  choices: [
                    {
                      index: 0,
                      message: {
                        role: "assistant",
                        content: null,
                        reasoning_details: [detail],
                        tool_calls: [call],
                      },
                      finish_reason: "stop",
                    },
                  ],
                }),
              ),
        )
        .mockImplementationOnce(async () =>
          streaming
            ? sse([
                {
                  id: "gen-2",
                  model: "test-model",
                  choices: [
                    {
                      index: 0,
                      delta: { role: "assistant", content: "done" },
                      finish_reason: "stop",
                    },
                  ],
                  usage,
                },
              ])
            : Response.json(
                completion({
                  choices: [
                    {
                      message: { role: "assistant", content: "done" },
                      finish_reason: "stop",
                    },
                  ],
                }),
              ),
        );
      const options = {
        model: serverConfiguredModel(modelEnv("openrouter")),
        prompt: "look up",
        maxRetries: 0,
        tools: {
          lookup: tool({
            inputSchema: jsonSchema<Record<string, never>>({
              type: "object",
              properties: {},
            }),
            execute: async () => "found",
          }),
        },
        stopWhen: stepCountIs(2),
      };
      const result = streaming
        ? streamText(options)
        : await generateText(options);
      if (streaming)
        await (result as ReturnType<typeof streamText>).consumeStream();
      expect(await result.text).toBe("done");
      expect(fetch).toHaveBeenCalledTimes(2);
      const next = JSON.parse(String(fetch.mock.calls[1][1]?.body));
      expect(
        next.messages.find(
          (message: { role: string }) => message.role === "assistant",
        ),
      ).toMatchObject({
        reasoning_details: [detail],
        tool_calls: [{ id: "call-1", function: { name: "lookup" } }],
      });
    },
  );
});
