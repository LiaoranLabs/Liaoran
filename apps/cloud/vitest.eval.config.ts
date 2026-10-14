import { loadAiEnvironment } from "./scripts/lib/ai-environment.mjs";
import { createCloudTestConfig } from "./vitest.config";

const local = process.env.AGENT_EVAL_LOCAL === "1";
const aiEnv = await loadAiEnvironment(local);

export default createCloudTestConfig({
  include: ["test/evals/**/*.eval.test.ts"],
  globalSetup: ["test/evals/report-server.ts"],
  testTimeout: 15 * 60_000,
  bindings: {
    AI_PROVIDER: aiEnv.AGENT_EVAL_AI_PROVIDER ?? aiEnv.AI_PROVIDER ?? "",
    AGENT_EVAL: process.env.AGENT_EVAL ?? "",
    AGENT_EVAL_RUNS: process.env.AGENT_EVAL_RUNS ?? "3",
    AGENT_EVAL_CASES: process.env.AGENT_EVAL_CASES ?? "",
  },
});
