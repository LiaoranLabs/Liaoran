const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("mobile TaskRow renders project and section scope with spaced separator", () => {
  const source = readMobileSource("src/components/task-row.tsx");

  assert.match(source, /useProjects/);
  assert.match(source, /useSections/);
  assert.match(source, /function TaskProjectScopeChip/);
  assert.match(source, /testID="task-row-project-scope-chip"/);
  assert.match(source, /testID="task-row-project-scope-separator"/);
  assert.match(source, /className="[^"]*\bmx-1\b/);
  assert.match(source, /projectScopeLabel/);
  assert.match(source, /sectionTitle/);
  assert.match(source, /hasMeta[\s\S]*projectScopeLabel/);
});
