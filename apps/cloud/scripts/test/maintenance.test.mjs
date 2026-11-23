import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const { runMaintenance } = load("cloud/src/lib/maintenance.ts");

function captureWarnings(t) {
  const lines = [];
  t.mock.method(console, "warn", (line) => lines.push(JSON.parse(line)));
  t.mock.method(console, "error", (line) => lines.push({ unexpected: line }));
  return lines;
}

test("maintenance passes when every task succeeds or is skipped", async (t) => {
  const lines = captureWarnings(t);
  await runMaintenance({ first: Promise.resolve(1), skipped: null });
  assert.deepEqual(lines, []);
});

test("maintenance finishes every task, logs each failure and names the failed tasks", async (t) => {
  const lines = captureWarnings(t);
  let slowFinished = false;
  const slow = new Promise((resolve) => setTimeout(resolve, 20)).then(() => {
    slowFinished = true;
  });
  const cleanup = new AggregateError([new Error("team one"), "team two"], "Organization cleanup failed");
  const prices = new Error("1 model price sources failed");

  await assert.rejects(
    runMaintenance({
      "model-prices": Promise.reject(prices),
      slow,
      "organization-deletions": Promise.reject(cleanup),
    }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.message, "Scheduled maintenance failed: model-prices, organization-deletions");
      assert.deepEqual(error.errors, [prices, cleanup]);
      return true;
    },
  );

  assert.equal(slowFinished, true);
  assert.deepEqual(lines, [
    { level: "warn", tag: "maintenance", msg: "scheduled task failed", task: "model-prices", error: "1 model price sources failed" },
    {
      level: "warn", tag: "maintenance", msg: "scheduled task failed", task: "organization-deletions",
      error: "Organization cleanup failed", errors: ["team one", "team two"],
    },
  ]);
});
