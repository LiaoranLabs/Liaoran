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

function loadSharedModule(fileName) {
  const source = readRepo(`packages/shared/src/${fileName}`);
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  new Function("exports", "module", "require", outputText)(
    mod.exports,
    mod,
    (specifier) => loadSharedModule(specifier.replace(/^\.\//, "")),
  );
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
  const { sortTasksByKeys } = loadSharedModule("task-sort.ts");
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

test("awaiting-review tasks stay first under every selected sort key", () => {
  const { sortTasksByKeys, TASK_SORT_OPTIONS } = loadSharedModule("task-sort.ts");
  const reviewedAt = new Date("2026-05-02T00:00:00Z");
  const touchedAt = new Date("2026-05-03T00:00:00Z");
  const rows = [
    task({
      id: "regular",
      title: "Alpha",
      status: "inbox",
      priority: "urgent",
      energyLevel: "high",
      dueDate: new Date("2026-05-01T00:00:00Z"),
      createdAt: touchedAt,
      updatedAt: touchedAt,
    }),
    task({
      id: "pending",
      title: "Zulu",
      status: "done",
      priority: "low",
      energyLevel: "low",
      dueDate: new Date("2026-05-10T00:00:00Z"),
      agentLastRunId: "run-1",
      agentLastTouchedAt: touchedAt,
      agentReviewedAt: reviewedAt,
    }),
    task({
      id: "reviewed",
      title: "Beta",
      agentLastRunId: "run-2",
      agentLastTouchedAt: touchedAt,
      agentReviewedAt: touchedAt,
    }),
  ];

  for (const { key } of TASK_SORT_OPTIONS) {
    assert.equal(sortTasksByKeys(rows, [key])[0].id, "pending", key);
  }
  assert.deepEqual(
    sortTasksByKeys(rows, ["priority", "due"]).map((row) => row.id),
    ["pending", "regular", "reviewed"],
  );
});

test("without sort keys, review pinning preserves the order within each group", () => {
  const { sortTasksByKeys } = loadSharedModule("task-sort.ts");
  const rows = [
    task({ id: "regular-1" }),
    task({ id: "pending-1", agentLastRunId: "run-1" }),
    task({ id: "regular-2" }),
    task({ id: "pending-2", agentLastRunId: "run-2" }),
  ];

  for (const keys of [undefined, []]) {
    assert.deepEqual(
      sortTasksByKeys(rows, keys).map((row) => row.id),
      ["pending-1", "pending-2", "regular-1", "regular-2"],
    );
  }
  assert.deepEqual(rows.map((row) => row.id), [
    "regular-1",
    "pending-1",
    "regular-2",
    "pending-2",
  ]);
});
