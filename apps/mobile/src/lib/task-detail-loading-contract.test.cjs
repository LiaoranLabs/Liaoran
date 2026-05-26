const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile task detail waits for task collection loading before showing not found", () => {
  const detail = readFileSync(resolve(mobileRoot, "app/tasks/[id].tsx"), "utf8");

  assert.match(detail, /import \{ Redirect, router, useLocalSearchParams \} from "expo-router"/);
  assert.match(detail, /const taskId = typeof id === "string" \? id : undefined/);
  assert.match(detail, /const \{ data: task, isLoading \} = useTask\(taskId\)/);

  const missingIdIndex = detail.indexOf("if (!taskId) {");
  const loadingIndex = detail.indexOf("if (isLoading) {");
  const notFoundIndex = detail.indexOf("if (!task) {");

  assert.ok(missingIdIndex >= 0, "missing task id should not spin forever");
  assert.match(
    detail.slice(missingIdIndex, loadingIndex),
    /<Redirect href="\/" \/>/,
  );
  assert.ok(loadingIndex >= 0, "task detail should render a loading state first");
  assert.ok(
    notFoundIndex > loadingIndex,
    "not found state should only be reachable after loading state",
  );
  assert.match(
    detail.slice(loadingIndex, notFoundIndex),
    /<ActivityIndicator \/>/,
  );
});
