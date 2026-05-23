const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const cloudRoot = resolve(__dirname, "..");

function read(path) {
  return readFileSync(resolve(cloudRoot, path), "utf8");
}

test("task-detail Liaoran can run on completed tasks while auto-create stays open-only", () => {
  const source = read("src/routes/auto-liaoran.ts");

  assert.match(source, /source === "auto-create"/);
  assert.match(source, /isTerminalStatus\(status\)/);
  assert.doesNotMatch(
    source,
    /source === "auto-create" \|\| source === "task-detail"[\s\S]*isTerminalStatus\(status\)/,
  );
});

test("queueClarify resumes the existing task Liaoran agent_task row", () => {
  const source = read("src/services/task-workflow.ts");
  const start = source.indexOf("export async function queueClarify");
  const end = source.indexOf("export async function requeueAgentTaskForChat", start);
  const body = source.slice(start, end);

  assert.match(body, /eq\(schema\.agentTasks\.taskId, params\.targetTaskId\)/);
  assert.match(body, /eq\(schema\.agentTasks\.agentId, params\.agentId\)/);
  assert.match(body, /eq\(schema\.agentTasks\.kind, params\.kind\)/);
  assert.match(body, /orderBy\(desc\(schema\.agentTasks\.createdAt\)\)/);
  assert.match(body, /update\(schema\.agentTasks\)/);
  assert.match(body, /completedAt: null/);
  assert.match(body, /return \{ ok: true, taskId: existing\.id \}/);
});
