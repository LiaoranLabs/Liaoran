import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ProviderSchema } from "./index.ts";

describe("AI provider schemas", () => {
  it("accepts the generic OpenAI-compatible provider", () => {
    assert.equal(ProviderSchema.safeParse("openai-compatible").success, true);
  });

});
