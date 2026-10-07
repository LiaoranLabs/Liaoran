import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { parseArgs } from "node:util";
import pg from "pg";
import { z } from "zod";
import { requireAiBinding } from "../src/lib/ai-config.ts";
import type { AiBinding } from "../src/lib/ai-provider/types.ts";
import {
  buildDecisionInput, DECISION_RULES_VERSION, DecisionAnswerSchema,
  DecisionRequestSchema, evaluateDecision, shouldSkipRecurringTask,
  readDecisionSkipThreshold,
  type DecisionDebugRecord,
} from "../src/lib/decision.ts";
import { loadAiEnvironment } from "./lib/ai-environment.mjs";
import { connectionStringFor } from "./lib/postgres-connection.mjs";
import { summarizeExperiments } from "./lib/decision-report.ts";

const CasesSchema = z.array(z.object({
  id: z.string().regex(/^[a-z0-9_-]+$/),
  expected: z.enum(["run", "skip"]),
  state: z.unknown(),
}));
const QuestionsSchema = z.record(z.string(), z.unknown());
const readJson = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const saveJson = (path: string, data: unknown, exclusive = false) =>
  writeFile(path, JSON.stringify(data, null, 2) + "\n", {
    flag: exclusive ? "wx" : "w", mode: 0o600,
  });

type Experiment = DecisionDebugRecord & {
  caseId: string;
  expected?: "run" | "skip";
  iteration: number;
  createdAt: string;
  rulesVersion?: string;
  currentPolicyAction?: "run" | "skip";
  skipThreshold?: number;
  latencyMs?: number;
};

async function evaluate(record: Experiment, binding: AiBinding, directory: string, skipThreshold: number) {
  // Never send configured credentials to a URL copied from an untrusted artifact.
  if (record.request.provider !== binding.provider || record.request.baseUrl !== binding.baseUrl)
    throw new Error("Saved provider/API root differs from AI_PROVIDER.decision; configure the matching destination before replay");
  const path = join(directory, `${record.caseId}-${record.iteration}.json`);
  record.skipThreshold = skipThreshold;
  await saveJson(path, record, true); // Keep the request even if this process stops.
  const started = performance.now();
  try {
    record.response = await evaluateDecision(
      { ...binding, model: record.request.model }, record.request.input,
    );
    const answers = (record.response as { answers?: Record<string, unknown> }).answers ?? {};
    const baseline = DecisionAnswerSchema.safeParse(answers.patrol);
    if ("patrol" in record.request.input.questions)
      record.currentPolicyAction = baseline.success && shouldSkipRecurringTask(baseline.data, skipThreshold) ? "skip" : "run";
    console.log(JSON.stringify({ caseId: record.caseId, iteration: record.iteration, expected: record.expected, answers, skipThreshold, currentPolicyAction: record.currentPolicyAction }));
  } catch (error) {
    record.error = (error instanceof Error ? error.message : String(error))
      .replaceAll(binding.apiKey, "[redacted]");
    console.log(JSON.stringify({ caseId: record.caseId, iteration: record.iteration, error: record.error }));
  }
  record.latencyMs = Math.round(performance.now() - started);
  await saveJson(path, record);
  return record;
}

async function exportDecision(local: boolean, tenant: string, decisionId: string, output: string) {
  const client = new pg.Client({
    connectionString: await connectionStringFor(local), connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL ROLE liaoran_app");
    await client.query("SELECT set_config('app.tenant_key', $1, true)", [tenant]);
    const { rows: [row] } = await client.query(
      `SELECT id, task_id AS "taskId", trigger_at AS "triggerAt", input_hash AS "inputHash",
              rules_version AS "rulesVersion", provider, model, response_model AS "responseModel",
              status, action, answer, reason, cost_usd AS "costUsd",
              created_at AS "createdAt", completed_at AS "completedAt", debug
       FROM ai_decisions WHERE tenant_key = $1 AND id = $2`,
      [tenant, decisionId],
    );
    await client.query("ROLLBACK");
    if (!row) throw new Error("Decision not found for this tenant");
    if (!row.debug?.request)
      throw new Error("No request was captured for this decision; its historical input cannot be reconstructed from input_hash. Set AI_DECISION_DEBUG=1 to capture new decisions.");
    const { debug, ...decision } = row;
    await saveJson(resolve(output), { ...debug, decision }, true);
    console.log(`Exported recorded request to ${resolve(output)}`);
  } finally {
    await client.end();
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      local: { type: "boolean", default: false },
      cases: { type: "string" }, questions: { type: "string" },
      request: { type: "string" }, tenant: { type: "string" }, decision: { type: "string" },
      out: { type: "string" }, repeat: { type: "string", default: "1" },
      results: { type: "string", multiple: true },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(`Usage:
  ai-decision-debug.ts export --tenant ID --decision ID --out FILE [--local]
  ai-decision-debug.ts replay --request FILE --out DIR [--questions FILE] [--repeat N] [--local]
  ai-decision-debug.ts eval --cases FILE --out DIR [--questions FILE] [--repeat N] [--local]
  ai-decision-debug.ts report --results FILE [--results FILE ...] --out FILE

export only reads PostgreSQL. replay/eval call the configured decision model directly;
provider charges apply, but these commands never run Agents, modify task schedules,
or write application billing/decision rows. Each request and response is saved.
--questions replaces replay questions, or adds variants beside the current prompt in eval.
--local reads .dev.vars; otherwise use AI_PROVIDER and DATABASE_URL from the shell.
AI_DECISION_SKIP_THRESHOLD controls routing in eval, replay and offline report (default 0.72).`);
    return;
  }
  const command = positionals[0];
  if (!values.out) throw new Error("--out is required; see --help");
  if (command === "report") {
    if (!values.results?.length) throw new Error("report requires --results");
    const results = (await Promise.all(values.results.map(readJson))).flat();
    const skipThreshold = readDecisionSkipThreshold(await loadAiEnvironment(values.local));
    const summary = summarizeExperiments(results, skipThreshold);
    await saveJson(resolve(values.out), summary, true);
    console.table(summary);
    return;
  }
  if (command === "export") {
    if (!values.tenant || !values.decision) throw new Error("export requires --tenant and --decision");
    await exportDecision(values.local, values.tenant, values.decision, values.out);
    return;
  }
  if (command !== "eval" && command !== "replay") throw new Error("Choose export, replay or eval; see --help");
  const repeat = Number(values.repeat);
  if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error("repeat must be a positive integer");
  const questions = values.questions ? QuestionsSchema.parse(await readJson(values.questions)) : undefined;
  const environment = await loadAiEnvironment(values.local);
  const binding = requireAiBinding(environment, "decision");
  const skipThreshold = readDecisionSkipThreshold(environment);
  const directory = resolve(values.out);
  await mkdir(directory, { recursive: true });
  const results: Experiment[] = [];
  if (command === "eval") {
    if (!values.cases) throw new Error("eval requires --cases");
    const cases = CasesSchema.parse(await readJson(values.cases));
    for (const sample of cases) {
      for (let iteration = 1; iteration <= repeat; iteration++) {
        const input = buildDecisionInput(sample.state);
        Object.assign(input.questions, questions);
        results.push(await evaluate({
          caseId: sample.id, expected: sample.expected, iteration,
          createdAt: new Date().toISOString(), rulesVersion: DECISION_RULES_VERSION,
          request: { provider: binding.provider, model: binding.model, baseUrl: binding.baseUrl, input },
        }, binding, directory, skipThreshold));
      }
    }
  } else {
    if (!values.request) throw new Error("replay requires --request");
    const saved = await readJson(values.request);
    const request = DecisionRequestSchema.parse(saved.request);
    if (questions) request.input.questions = questions;
    for (let iteration = 1; iteration <= repeat; iteration++) {
      results.push(await evaluate({
        caseId: "replay", iteration, createdAt: new Date().toISOString(), request,
      }, binding, directory, skipThreshold));
    }
  }
  await saveJson(join(directory, "results.json"), results);
  const summary = summarizeExperiments(results, skipThreshold);
  if (summary.length) {
    await saveJson(join(directory, "summary.json"), summary);
    console.table(summary);
  }
  console.log(`Saved ${results.length} requests and responses to ${directory}`);
  if (results.some((result) => result.error)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
