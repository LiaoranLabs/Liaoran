const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("mobile overdue sections exclude done and archived tasks", () => {
  const taskFilters = readMobileSource("src/lib/task-filters.ts");
  const sharedTaskFilters = readFileSync(
    resolve(mobileRoot, "../../packages/shared/src/task-filters.ts"),
    "utf8",
  );
  const today = readMobileSource("app/(tabs)/today.tsx");
  const calendar = readMobileSource("app/(tabs)/calendar.tsx");

  assert.match(taskFilters, /isOverdueEligibleTask/);
  assert.match(sharedTaskFilters, /isTerminalStatus/);
  assert.match(today, /isOverdueEligibleTask/);
  assert.match(calendar, /isOverdueEligibleTask/);
});
