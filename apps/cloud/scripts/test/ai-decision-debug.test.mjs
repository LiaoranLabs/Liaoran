import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../ai-decision-debug.ts", import.meta.url));
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const save = (file, value) => writeFile(file, JSON.stringify(value));
const answer = { type: "choice", choice: "skip", probabilities: { skip: 0.97, run: 0.02, uncertain: 0.01 }, confidence: 0.95 };
const question = { type: "choice", instructions: "Custom prompt", criteria: { run: "Required", skip: "No work", uncertain: "Unknown" } };

async function fixture(run, status = 200, environment = {}) {
  const directory = await mkdtemp(join(tmpdir(), "liaoran-decision-test-"));
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      success: true,
      result: { state: "Completed", result: {
        model: "clef-test-response", usage: { input_tokens: 100, output_tokens: 20 },
        answers: Object.fromEntries(Object.keys(requests.at(-1).body.questions).map((key) => [key, answer])),
      } },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const binding = {
    provider: "cloudflare", model: "@cf/cloudflare/clef", apiKey: "test-secret-not-in-artifacts",
    baseUrl: `http://127.0.0.1:${server.address().port}/client/v4/accounts/test/ai`,
  };
  const call = (...args) => exec(process.execPath, [cli, ...args], {
    env: { ...process.env, AI_DECISION_SKIP_THRESHOLD: "0.72", ...environment, AI_PROVIDER: JSON.stringify({ normal: binding, decision: binding }) },
    timeout: 15_000,
  });
  try { await run({ directory, requests, binding, call }); }
  finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

test("replay preserves recorded state/model, replaces only questions, and never stores credentials", () => fixture(async ({ directory, requests, binding, call }) => {
  const { apiKey, ...requestBinding } = binding;
  const input = { state: { task: { title: "test", description: "完整描述".repeat(5000) }, comments: [{ text: "原始评论" }] }, questions: { patrol: question } };
  const source = join(directory, "request.json");
  const questions = join(directory, "questions.json");
  const output = join(directory, "replay");
  await save(source, { request: { ...requestBinding, model: "@cf/cloudflare/clef-flash", input }, response: { old: true } });
  await save(questions, { alternative: question });
  const { stdout } = await call("replay", "--request", source, "--questions", questions, "--repeat", "2", "--out", output);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url, "/client/v4/accounts/test/ai/run/@cf/cloudflare/clef-flash");
    assert.equal(request.headers.authorization, `Bearer ${apiKey}`);
    assert.deepEqual(request.body, { model: "clef-flash", state: input.state, questions: { alternative: question } });
  }
  const artifact = await json(join(output, "replay-1.json"));
  assert.deepEqual(artifact.request.input.state, input.state);
  assert.equal(artifact.response.model, "clef-test-response");
  assert.equal(JSON.stringify(artifact).includes(apiKey), false);
  assert.equal(stdout.includes(apiKey), false);
  assert.equal((await stat(join(output, "replay-1.json"))).mode & 0o777, 0o600);
  assert.deepEqual((await json(source)).request.input, input);
  await assert.rejects(call("replay", "--request", source, "--out", output), /EEXIST/);
  assert.equal(requests.length, 2);
}));

test("replay refuses to send credentials to a different saved API root", () => fixture(async ({ directory, requests, binding, call }) => {
  const { apiKey, ...requestBinding } = binding;
  const source = join(directory, "request.json");
  await save(source, { request: { ...requestBinding, baseUrl: "https://example.com/stolen-key", input: { state: {}, questions: { patrol: question } } } });
  await assert.rejects(call("replay", "--request", source, "--out", join(directory, "out")), /differs from AI_PROVIDER/);
  assert.equal(requests.length, 0);
}));

test("eval compares a candidate and production policy; report works offline", () => fixture(async ({ directory, requests, call }) => {
  const cases = join(directory, "cases.json");
  const questions = join(directory, "questions.json");
  const output = join(directory, "eval");
  await save(cases, [{ id: "empty_task", expected: "skip", state: {
    task: { title: "test" },
    tasks: [{ id: "unrelated", title: "Other scheduled task" }],
    dueBeforeNextOccurrence: ["unrelated"],
  } }]);
  await save(questions, { candidate: question });
  await call("eval", "--cases", cases, "--questions", questions, "--out", output);
  assert.equal(requests[0].url, "/client/v4/accounts/test/ai/run/@cf/cloudflare/clef");
  assert.deepEqual(requests[0].body.state, { task: { title: "test" } });
  assert.deepEqual(Object.keys(requests[0].body.questions), ["patrol", "candidate"]);
  const summary = await json(join(output, "summary.json"));
  assert.deepEqual(summary.find((row) => row.question === "patrol" && row.policy === "production thresholds"), {
    question: "patrol", policy: "production thresholds", total: 1, correct: 1, unnecessaryRuns: 0, missedRuns: 0, failures: 0, skipThreshold: 0.72,
  });
  assert.equal(summary.find((row) => row.question === "candidate" && row.policy === "skip >= 0.95").correct, 1);
  const report = join(directory, "report.json");
  await exec(process.execPath, [cli, "report", "--results", join(output, "results.json"), "--out", report], { env: { ...process.env, AI_PROVIDER: "", AI_DECISION_SKIP_THRESHOLD: "0.72" } });
  assert.deepEqual(await json(report), summary);
  assert.equal(requests.length, 1);
}));

test("eval, replay and offline reports use the configured threshold", () => fixture(async ({ directory, requests, binding, call }) => {
  const cases = join(directory, "cases.json");
  const output = join(directory, "eval");
  await save(cases, [{ id: "strict", expected: "run", state: {} }]);
  await call("eval", "--cases", cases, "--out", output);
  const [record] = await json(join(output, "results.json"));
  assert.equal(record.skipThreshold, 0.98);
  assert.equal(record.currentPolicyAction, "run");
  const summary = await json(join(output, "summary.json"));
  const production = summary.find((row) => row.policy === "production thresholds");
  assert.equal(production.skipThreshold, 0.98);
  assert.equal(production.correct, 1);
  const report = join(directory, "report.json");
  await call("report", "--results", join(output, "results.json"), "--out", report);
  assert.deepEqual(await json(report), summary);

  const { apiKey, ...requestBinding } = binding;
  const source = join(directory, "request.json");
  const replay = join(directory, "replay");
  await save(source, { request: { ...requestBinding, input: { state: {}, questions: { patrol: question } } } });
  await call("replay", "--request", source, "--out", replay);
  assert.equal((await json(join(replay, "results.json")))[0].currentPolicyAction, "run");
  assert.equal(requests.length, 2);

  const relaxed = join(directory, "relaxed.json");
  await exec(process.execPath, [cli, "report", "--results", join(output, "results.json"), "--out", relaxed], {
    env: { ...process.env, AI_PROVIDER: "", AI_DECISION_SKIP_THRESHOLD: "0.65" },
  });
  assert.equal((await json(relaxed)).find((row) => row.policy === "production thresholds").missedRuns, 1);
  assert.equal(requests.length, 2);
}, 200, { AI_DECISION_SKIP_THRESHOLD: "0.98" }));

test("failed inference retains its request/error and is not retried", () => fixture(async ({ directory, requests, call }) => {
  const cases = join(directory, "cases.json");
  const output = join(directory, "failed");
  await save(cases, [{ id: "failed", expected: "skip", state: { task: { title: "test" } } }]);
  await assert.rejects(call("eval", "--cases", cases, "--out", output), { code: 1 });
  const [record] = await json(join(output, "results.json"));
  assert.match(record.error, /HTTP 503/);
  assert.equal(record.request.input.state.task.title, "test");
  assert.equal(record.response, undefined);
  assert.equal((await json(join(output, "summary.json")))[0].failures, 1);
  assert.equal(requests.length, 1);
}, 503));
