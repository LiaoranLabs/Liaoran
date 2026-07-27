import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CreateAgentInput,
  ProviderSchema,
  UpdateAgentInput,
} from "./index.ts";

describe("AI provider schemas", () => {
  it("accepts the generic OpenAI-compatible provider", () => {
    assert.equal(ProviderSchema.safeParse("openai-compatible").success, true);
  });

  it("rejects user-selected provider/model fields on every agent input", () => {
    assert.equal(
      CreateAgentInput.safeParse({
        name: "Agent",
        persona: "developer",
        provider: "openai",
        model: "gpt-test",
        ollamaBaseUrl: "http://localhost:11434",
      }).success,
      false,
    );
    assert.equal(
      UpdateAgentInput.safeParse({
        provider: "openai",
        model: "gpt-test",
        ollamaBaseUrl: "http://localhost:11434",
      }).success,
      false,
    );
  });
});
