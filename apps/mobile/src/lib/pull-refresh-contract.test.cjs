const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

const taskTabRoutes = [
  "app/(tabs)/tasks.tsx",
  "app/(tabs)/today.tsx",
  "app/(tabs)/calendar.tsx",
];

test("task tab pull gestures refresh tasks and then open filters", () => {
  const helper = readFileSync(
    resolve(mobileRoot, "src/lib/use-pull-to-filter.ts"),
    "utf8",
  );
  const refreshIdx = helper.indexOf("await opts?.onRefresh?.()");
  const filterIdx = helper.indexOf("router.push");

  assert.ok(refreshIdx >= 0, "pull helper must await the supplied refresh");
  assert.ok(filterIdx > refreshIdx, "filter sheet must open after refresh");

  for (const route of taskTabRoutes) {
    const source = readFileSync(resolve(mobileRoot, route), "utf8");

    assert.match(source, /<RefreshControl\b/, `${route} must expose refresh`);
    assert.match(
      source,
      /usePullToFilter/,
      `${route} must route pull-down gestures through refresh+filter`,
    );
    assert.match(
      source,
      /onRefresh=\{onPullRefresh\}/,
      `${route} RefreshControl must use the combined refresh+filter handler`,
    );
  }
});

test("today and calendar tolerate serialized task dates", () => {
  const today = readFileSync(
    resolve(mobileRoot, "app/(tabs)/today.tsx"),
    "utf8",
  );
  const calendar = readFileSync(
    resolve(mobileRoot, "app/(tabs)/calendar.tsx"),
    "utf8",
  );
  const dateHelper = readFileSync(
    resolve(mobileRoot, "src/lib/task-dates.ts"),
    "utf8",
  );

  assert.match(dateHelper, /value instanceof Date \? value : new Date\(value\)/);
  assert.match(today, /function todayTaskInstance\(task: Task\): Task \| null/);
  assert.match(today, /task\.status === "someday"/);
  assert.match(today, /coerceTaskDate\(task\.reviewAt\)/);
  assert.match(today, /\.\.\.task, reviewAt, dueDate: reviewAt/);
  assert.match(today, /taskDateTime\(task\.dueDate\)/);
  assert.match(calendar, /coerceTaskDate\(t\.reviewAt\)/);
  assert.match(calendar, /coerceTaskDate\(t\.dueDate\)/);
  assert.doesNotMatch(today, /t\.dueDate\.getTime\(\)/);
});
