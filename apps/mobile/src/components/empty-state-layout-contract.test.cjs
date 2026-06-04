const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile task empty states share one stable card height and list inset", () => {
  const emptyStateSource = readFileSync(
    resolve(mobileRoot, "src/components/empty-state.tsx"),
    "utf8",
  );
  const taskProjectListSource = readFileSync(
    resolve(mobileRoot, "src/components/task-project-list-screen.tsx"),
    "utf8",
  );
  const todaySource = readFileSync(
    resolve(mobileRoot, "app/(tabs)/today.tsx"),
    "utf8",
  );

  assert.match(emptyStateSource, /min-h-64/);
  assert.match(emptyStateSource, /justify-center/);
  assert.match(taskProjectListSource, /EMPTY_STATE_LIST_CONTAINER_CLASS/);
  assert.match(todaySource, /EMPTY_STATE_LIST_CONTAINER_CLASS/);
  assert.doesNotMatch(todaySource, /className="px-4 pt-4"/);
});
