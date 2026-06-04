const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("header search reveal enables native pull refresh only after search is visible", () => {
  const source = readMobileSource("src/lib/use-header-search-reveal.ts");

  assert.match(source, /const refreshEnabled = open \|\| searchActive/);
  assert.match(source, /bounces: refreshEnabled/);
  assert.match(
    source,
    /overScrollMode: refreshEnabled \? "auto" : "never"/,
  );
  assert.match(source, /refreshEnabled,/);
});

test("task list refresh refetches the task-facing collections", () => {
  const source = readMobileSource("src/lib/use-task-list-refresh.ts");

  for (const collection of ["tasks", "projects", "labels", "sections"]) {
    assert.match(source, new RegExp(`${collection}Collection\\.utils\\.refetch`));
  }
  assert.match(source, /Promise\.all/);
  assert.match(source, /refreshingRef/);
});

test("search-revealed task lists wire native RefreshControl", () => {
  const listSources = [
    "app/(tabs)/today.tsx",
    "app/(tabs)/calendar.tsx",
    "src/components/task-project-list-screen.tsx",
  ];

  for (const path of listSources) {
    const source = readMobileSource(path);
    assert.match(source, /RefreshControl/);
    assert.match(source, /useTaskListRefresh/);
    assert.match(source, /refreshControl=\{/);
    assert.match(source, /searchReveal\.refreshEnabled/);
    assert.match(source, /refreshing=\{listRefresh\.refreshing\}/);
    assert.match(source, /onRefresh=\{listRefresh\.onRefresh\}/);
  }
});
