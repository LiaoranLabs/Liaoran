import assert from "node:assert/strict";
import { test } from "node:test";
import { generateText, streamText } from "ai";
import { getAiProvider } from "../../src/lib/ai-provider/index.ts";

for (const provider of ["cloudflare", "openrouter"]) {
  for (const streaming of [false, true]) {
    test(`${provider} transport preserves text and usage with ${streaming ? "streamText" : "generateText"}`, async (t) => {
      const originalFetch = globalThis.fetch;
      t.after(() => {
        globalThis.fetch = originalFetch;
      });
      globalThis.fetch = async (_url, init) => {
        assert.equal(
          new Headers(init.headers).get("authorization"),
          "Bearer test-key",
        );
        const request = JSON.parse(init.body);
        assert.equal(request.model, "test-model");
        const usage = {
          prompt_tokens: 3,
          completion_tokens: 1,
          total_tokens: 4,
          cost: 0.0001,
        };
        if (!streaming) {
          return Response.json({
            id: "response-1",
            object: "chat.completion",
            created: 1,
            model: "test-model",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: "ok" },
                finish_reason: "stop",
              },
            ],
            usage,
          });
        }
        const frames = [
          {
            id: "response-1",
            model: "test-model",
            choices: [
              {
                index: 0,
                delta: { role: "assistant", content: "ok" },
                finish_reason: null,
              },
            ],
          },
          {
            id: "response-1",
            model: "test-model",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            usage,
          },
        ];
        return new Response(
          frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") +
            "data: [DONE]\n\n",
          { headers: { "Content-Type": "text/event-stream" } },
        );
      };
      const binding = {
        provider,
        model: "test-model",
        apiKey: "test-key",
        baseUrl: "https://provider.invalid/api",
      };
      const options = {
        model: getAiProvider(provider).createChatModel(binding),
        prompt: "ping",
        maxRetries: 0,
      };
      const result = streaming
        ? streamText(options)
        : await generateText(options);
      assert.equal(await result.text, "ok");
      const usage = await result.usage;
      assert.equal(usage.inputTokens, 3);
      assert.equal(usage.outputTokens, 1);
    });
  }
}
