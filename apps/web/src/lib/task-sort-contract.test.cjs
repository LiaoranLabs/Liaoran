const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const webRoot = resolve(__dirname, "../..");
const repoRoot = resolve(webRoot, "../..");

function readRepo(path) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

function loadTaskSortModule() {
  const source = readRepo("packages/shared/src/task-sort.ts");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  new Function("exports", "module", outputText)(mod.exports, mod);
  return mod.exports;
}

function task(overrides) {
  return {
    id: "task",
    title: "Task",
    status: "next",
    priority: null,
    energyLevel: null,
    dueDate: null,
    reviewAt: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...overrides,
  };
}

test("task sort helper applies multiple selected sort keys in order", () => {
  const { sortTasksByKeys } = loadTaskSortModule();
  const rows = [
    task({
      id: "low-sooner",
      title: "Beta",
      priority: "low",
      dueDate: new Date("2026-05-02T00:00:00Z"),
    }),
    task({
      id: "urgent-later",
      title: "Gamma",
      priority: "urgent",
      dueDate: new Date("2026-05-05T00:00:00Z"),
    }),
    task({
      id: "urgent-sooner",
      title: "Alpha",
      priority: "urgent",
      dueDate: new Date("2026-05-01T00:00:00Z"),
    }),
  ];

  assert.deepEqual(
    sortTasksByKeys(rows, ["priority", "due"]).map((row) => row.id),
    ["urgent-sooner", "urgent-later", "low-sooner"],
  );
  assert.deepEqual(
    sortTasksByKeys(rows, ["title"]).map((row) => row.id),
    ["urgent-sooner", "low-sooner", "urgent-later"],
  );
});
