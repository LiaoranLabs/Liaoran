import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const binding = (model) => ({ provider: "cloudflare", model, apiKey: "test-key", baseUrl: "https://api.example.test/ai" });

function fixture(configuration, respond) {
  const requests = [];
  const { checkConfiguredModels } = load("cloud/src/lib/ai-provider/health.ts", {
    ai: {
      generateText: async (options) => {
        requests.push(options);
        return respond(options.model.model);
      },
    },
    "../ai-config.ts": { readAiConfiguration: () => configuration },
    "./index.ts": { getAiProvider: () => ({ createChatModel: ({ model }) => ({ model }) }) },
  });
  return { checkConfiguredModels, requests };
}

test("model health sends one small request per distinct configured model", async () => {
  const { checkConfiguredModels, requests } = fixture(
    { normal: binding("model-a"), energy: binding("model-a") },
    () => ({ text: "pong" }),
  );
  await checkConfiguredModels({});
  assert.equal(requests.length, 1);
  assert.deepEqual(
    { ...requests[0], model: requests[0].model.model },
    { model: "model-a", system: "respond with exactly: pong", prompt: "ping", timeout: 60_000 },
  );
});

test("model health reports every model that errors or answers with nothing", async () => {
  const { checkConfiguredModels, requests } = fixture(
    { normal: binding("model-a"), energy: binding("model-b") },
    (model) => {
      if (model === "model-a") throw new Error("Not Found");
      return { text: "  " };
    },
  );
  await assert.rejects(checkConfiguredModels({}), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.message, "Configured AI models failed a health check");
    assert.deepEqual(
      error.errors.map((failure) => failure.message),
      ["cloudflare model-a: Not Found", "cloudflare model-b: empty response"],
    );
    return true;
  });
  assert.equal(requests.length, 2);
});
