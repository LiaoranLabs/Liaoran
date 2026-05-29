const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("task detail date suffixes use the shared due-date formatter", () => {
  const source = readFileSync(resolve(mobileRoot, "app/tasks/[id].tsx"), "utf8");

  assert.match(
    source,
    /variant === "scheduled"[\s\S]*?formatDueDate\(task\.dueDate,\s*\{\s*locale\s*\}\)/,
  );
  assert.match(
    source,
    /variant === "someday"[\s\S]*?formatDueDate\(task\.reviewAt,\s*\{\s*locale\s*\}\)/,
  );
  assert.doesNotMatch(source, /function formatScheduled/);
});
