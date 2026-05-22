const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile highlights tasks awaiting agent review", () => {
  const row = readFileSync(
    resolve(mobileRoot, "src/components/task-row.tsx"),
    "utf8",
  );
  const section = readFileSync(
    resolve(mobileRoot, "src/components/task-agent-section.tsx"),
    "utf8",
  );
  const terminal = readFileSync(
    resolve(mobileRoot, "app/agents/tasks/[agentTaskId]/terminal.tsx"),
    "utf8",
  );
  const ackHook = readFileSync(
    resolve(mobileRoot, "src/lib/use-clarify-review.ts"),
    "utf8",
  );
  const normalizer = readFileSync(
    resolve(mobileRoot, "src/lib/normalize-task-contexts.ts"),
    "utf8",
  );
  const detail = readFileSync(
    resolve(mobileRoot, "app/tasks/[id].tsx"),
    "utf8",
  );
  const labels = readFileSync(
    resolve(mobileRoot, "src/lib/task-labels.ts"),
    "utf8",
  );

  assert.match(row, /isAwaitingReviewTask/);
  assert.match(row, /const awaitingReview = isAwaitingReviewTask\(task\)/);
  assert.match(row, /normalizeTaskContexts\(task\.contexts\)/);
  assert.match(row, /border-l-4/);
  assert.match(row, /border-l-review/);
  assert.match(row, /border-l-transparent/);
  assert.match(row, /border-review-border bg-review/);
  assert.match(row, /text-review-foreground/);
  assert.match(row, /task\.list\.reviewReady/);

  assert.match(section, /isAwaitingReviewTask/);
  assert.match(section, /useAutoAckTaskOnMount\(awaitingReview \? task\.id : null\)/);
  assert.match(section, /border-review-border bg-review/);
  assert.match(section, /task\.detail\.liaoran\.reviewReady/);
  assert.match(section, /task\.detail\.liaoran\.viewRun/);
  assert.match(section, /agentTaskId: reviewRunId/);

  assert.match(terminal, /useAutoAckTaskOnMount\(row\?\.taskId\)/);
  assert.match(ackHook, /\/tasks\/\$\{taskId\}\/ack-review/);
  assert.match(normalizer, /JSON\.parse\(trimmed\)/);
  assert.match(normalizer, /Array\.isArray\(parsed\)/);
  assert.match(detail, /const taskContexts = normalizeTaskContexts\(task\.contexts\)/);
  assert.match(detail, /contexts=\{taskContexts\}/);
  assert.match(labels, /normalizeTaskContexts\(task\.contexts\)/);
});
