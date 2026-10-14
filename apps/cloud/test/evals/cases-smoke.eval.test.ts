import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it } from "vitest";

import { runEvalCase, type EvalCase } from "./harness";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

describe("agent eval cases", () => {
  it("seed and run without errors against a mock model", async () => {
    const cases = Object.values(
      import.meta.glob<EvalCase>("./cases/*.json", {
        eager: true,
        import: "default",
      }),
    );
    expect(cases.length).toBeGreaterThan(0);
    const model = new MockLanguageModelV3({
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      }),
    });
    for (const evalCase of cases) {
      const outcome = await runEvalCase(evalCase, model);
      expect(outcome.error, evalCase.id).toBeUndefined();
      expect(outcome.assertions.length, evalCase.id).toBeGreaterThan(0);
    }
  });
});
