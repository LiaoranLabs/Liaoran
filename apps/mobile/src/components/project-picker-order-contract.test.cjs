const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("project picker renders projects in the shared project order", () => {
  const source = readMobileSource("src/components/project-picker-sheet.tsx");
  const sortIndex = source.indexOf("sortProjectsByOrder(projects ?? [])");
  const dataIndex = source.indexOf("data={projectOptions}");

  assert.ok(sortIndex > -1, "project picker should use shared project order");
  assert.ok(dataIndex > sortIndex, "FlatList should render the ordered options");
  assert.doesNotMatch(source, /data=\{\[null,\s*\.\.\.\(projects \?\? \[\]\)\]/);
});
