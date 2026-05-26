const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const webRoot = resolve(__dirname, "../..");

function readWeb(path) {
  return readFileSync(resolve(webRoot, path), "utf8");
}

function loadTaskSortModule() {
  const source = readWeb("src/lib/task-sort.ts");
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

test("web task list and kanban surfaces expose frontend-only multi-sort", () => {
  const list = readWeb("src/components/filters/filtered-task-list-view.tsx");
  const taskListPage = readWeb("src/components/task-list-page.tsx");
  const projectDetail = readWeb("src/pages/project-detail.tsx");
  const toolbar = readWeb("src/components/filters/task-filter-toolbar.tsx");
  const board = readWeb("src/components/projects/kanban-board.tsx");
  const column = readWeb("src/components/projects/kanban-column.tsx");
  const card = readWeb("src/components/projects/kanban-card.tsx");

  assert.match(list, /TaskSortMenu/);
  assert.match(list, /searchAccessory=\{/);
  assert.match(list, /sortTasksByKeys/);
  assert.match(list, /sortKeys\?: TaskSortKey\[\]/);
  assert.match(list, /dragDisabled=\{sortActive\}/);

  assert.match(taskListPage, /TaskSortMenu/);
  assert.match(projectDetail, /TaskSortMenu/);
  assert.match(projectDetail, /searchAccessory=\{/);
  assert.match(projectDetail, /sortKeys=\{taskSortKeys\}/);
  assert.match(toolbar, /searchAccessory\?: ReactNode/);
  assert.match(toolbar, /\{searchAccessory\}/);

  assert.match(board, /sortTasksByKeys/);
  assert.match(board, /sortKeys\?: TaskSortKey\[\]/);
  assert.match(board, /taskDragDisabled=\{sortActive\}/);
  assert.match(column, /taskDragDisabled\?: boolean/);
  assert.match(card, /dragDisabled\?: boolean/);
});
