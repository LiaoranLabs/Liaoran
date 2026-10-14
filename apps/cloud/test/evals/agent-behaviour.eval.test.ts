import { env } from "cloudflare:test";
import { describe, expect, inject, it } from "vitest";

import { serverConfiguredModel } from "../../src/lib/ai-providers";
import { runEvalCase, type EvalCase } from "./harness";

const evalEnv = env as unknown as Record<string, string | undefined>;
const selected = new Set(
  (evalEnv.AGENT_EVAL_CASES ?? "").split(",").map((id) => id.trim()).filter(Boolean),
);
const cases = Object.values(
  import.meta.glob<EvalCase>("./cases/*.json", { eager: true, import: "default" }),
).filter((evalCase) => selected.size === 0 || selected.has(evalCase.id));
const runs = Math.max(1, Number(evalEnv.AGENT_EVAL_RUNS ?? 3));

async function report(payload: Record<string, unknown>) {
  await fetch(inject("agentEvalReportUrl"), {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

describe.skipIf(evalEnv.AGENT_EVAL !== "1")("agent behaviour", () => {
  for (const evalCase of cases) {
    it(evalCase.id, async () => {
      const model = serverConfiguredModel(env);
      const failed: string[] = [];
      let passes = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let costUsd = 0;
      for (let iteration = 1; iteration <= runs; iteration += 1) {
        const outcome = await runEvalCase(evalCase, model);
        await report({ file: `${evalCase.id}-${iteration}.json`, data: outcome });
        if (outcome.pass) passes += 1;
        failed.push(
          ...outcome.assertions
            .filter((assertion) => !assertion.pass)
            .map((assertion) => `#${iteration} ${assertion.name}`),
        );
        inputTokens += outcome.usage.inputTokens;
        outputTokens += outcome.usage.outputTokens;
        costUsd += outcome.usage.costUsd ?? 0;
      }
      await report({
        summaryRow: {
          case: evalCase.id,
          passed: `${passes}/${runs}`,
          inputTokens,
          outputTokens,
          costUsd: Number(costUsd.toFixed(6)),
        },
      });
      expect(failed, `${passes}/${runs} runs passed`).toEqual([]);
    });
  }
});
