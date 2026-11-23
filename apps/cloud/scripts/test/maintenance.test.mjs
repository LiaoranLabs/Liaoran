import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const { runMaintenance } = load("cloud/src/lib/maintenance.ts");

function captureWarnings(t) {
  const lines = [];
  t.mock.method(console, "warn", (line) => lines.push(JSON.parse(line)));
  return lines;
}

test("maintenance passes without an alert when every task succeeds or is skipped", async (t) => {
  const lines = captureWarnings(t);
  const alerts = [];
  await runMaintenance({ first: Promise.resolve(1), skipped: null }, async (...alert) => alerts.push(alert));
  assert.deepEqual(lines, []);
  assert.deepEqual(alerts, []);
});

test("maintenance finishes every task, then alerts once and names the failed tasks", async (t) => {
  const lines = captureWarnings(t);
  let slowFinished = false;
  const slow = new Promise((resolve) => setTimeout(resolve, 20)).then(() => {
    slowFinished = true;
  });
  const cleanup = new AggregateError([new Error("team one"), "team two"], "Organization cleanup failed");
  const prices = new Error("1 model price sources failed");
  const alerts = [];

  await assert.rejects(
    runMaintenance(
      {
        "model-prices": Promise.reject(prices),
        slow,
        "organization-deletions": Promise.reject(cleanup),
      },
      async (subject, details) => alerts.push({ subject, details, slowFinished }),
    ),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.message, "Scheduled maintenance failed: model-prices, organization-deletions");
      assert.deepEqual(error.errors, [prices, cleanup]);
      return true;
    },
  );

  assert.deepEqual(alerts, [
    {
      subject: "Scheduled maintenance failed: model-prices, organization-deletions",
      details: [
        "model-prices: 1 model price sources failed",
        "organization-deletions: Organization cleanup failed\nteam one\nteam two",
      ],
      slowFinished: true,
    },
  ]);
  assert.deepEqual(lines, [
    { level: "warn", tag: "maintenance", msg: "scheduled task failed", task: "model-prices", error: "1 model price sources failed", errors: [] },
    {
      level: "warn", tag: "maintenance", msg: "scheduled task failed", task: "organization-deletions",
      error: "Organization cleanup failed", errors: ["team one", "team two"],
    },
  ]);
});

test("maintenance reports the task failure even when the alert cannot be sent", async (t) => {
  const lines = captureWarnings(t);
  await assert.rejects(
    runMaintenance({ "model-health": Promise.reject(new Error("no answer")) }, async () => {
      throw new Error("mail down");
    }),
    { message: "Scheduled maintenance failed: model-health" },
  );
  assert.deepEqual(lines.at(-1), { level: "warn", tag: "maintenance", msg: "alert failed", error: "mail down" });
});
