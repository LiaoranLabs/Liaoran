import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommentAuthor } from "../schemas/index.ts";
import { SYNC_ENTITY_ROW_SCHEMAS } from "../sync/entity-schema.ts";
import {
  emptyEntityRows,
  isVisibleLabelRow,
  isVisibleProjectRow,
  labelsForTask,
  parseJson,
  rowsFor,
  rowToComment,
  rowToLabel,
  rowToProject,
  rowToSection,
  rowToTask,
  taskLabelLookup,
  toBool,
} from "./projection.ts";
import {
  labelRow,
  NOW,
  projectRow,
  PROJECT_1,
  PROJECT_2,
  taskRow,
  TASK_1,
} from "./sync-test-helpers.ts";

test("canonical row conversion preserves nullable flags, fields and dates", () => {
  for (const flag of [null, 0, 1] as const) {
    const expected = flag === null ? null : flag === 1;
    const project = rowToProject(
      SYNC_ENTITY_ROW_SCHEMAS.projects.parse({
        ...projectRow(PROJECT_1),
        isSequential: flag,
        isFocused: flag,
      }),
    );
    const section = rowToSection(
      SYNC_ENTITY_ROW_SCHEMAS.sections.parse({
        id: PROJECT_2,
        projectId: PROJECT_1,
        title: "Section",
        isCollapsed: flag,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    const task = rowToTask(
      SYNC_ENTITY_ROW_SCHEMAS.tasks.parse({
        ...taskRow(TASK_1, PROJECT_1),
        isFocusedToday: flag,
      }),
    );
    assert.equal(project.isSequential, expected);
    assert.equal(project.isFocused, expected);
    assert.equal(section.isCollapsed, expected);
    assert.equal(task.isFocusedToday, expected);
    assert.equal(project.role, "admin");
    for (const view of [project, section, task]) {
      assert.equal(view.description, null);
      assert.equal(view.archivedAt, null);
      assert.deepEqual(view.createdAt, new Date(NOW));
      assert.deepEqual(view.updatedAt, new Date(NOW));
    }
    assert.equal(task.checklist, null);
    assert.equal(task.recurrence, null);
    assert.equal(task.sectionId, null);
    assert.deepEqual(task.labels, []);
  }
  const label = rowToLabel(labelRow("Label"));
  assert.equal(label.kind, "label");
  assert.equal(label.color, null);
  assert.equal(label.orderNum, null);
});

test("canonical validation prevents invalid flags while projection retains its existing tolerance", () => {
  for (const flag of [true, "1", 2]) {
    assert.equal(
      SYNC_ENTITY_ROW_SCHEMAS.projects.safeParse({
        ...projectRow(PROJECT_1),
        isSequential: flag,
      }).success,
      false,
    );
    assert.equal(
      SYNC_ENTITY_ROW_SCHEMAS.tasks.safeParse({
        ...taskRow(TASK_1, PROJECT_1),
        isFocusedToday: flag,
      }).success,
      false,
    );
  }
  for (const flag of [true, 1, "1"]) assert.equal(toBool(flag), true);
  for (const flag of [false, 0, "0", 2]) assert.equal(toBool(flag), false);
  assert.equal(toBool(null), null);
  assert.equal(toBool(undefined), null);
  const { description: _description, ...partial } = projectRow(PROJECT_1);
  const canonical = SYNC_ENTITY_ROW_SCHEMAS.projects.parse(partial);
  assert.equal(canonical.description, null);
  assert.equal(rowToProject(canonical).description, null);
});

test("task projection decodes JSON fields without mutating rows or supplied labels", () => {
  const jsonFields = {
    recurrence: { rule: "daily", strategy: "strict" },
    trigger: { event: "task.created", source: "capture" },
    attachments: [{ id: "file", kind: "file", title: "File", uri: "/file" }],
    checklist: [{ id: "item", title: "Step", isCompleted: false }],
    blockedBy: [PROJECT_2],
    blocks: [PROJECT_1],
    orderNums: { inbox: 12 },
  };
  const row = SYNC_ENTITY_ROW_SCHEMAS.tasks.parse({
    ...taskRow(TASK_1, PROJECT_1),
    ...Object.fromEntries(
      Object.entries(jsonFields).map(([field, value]) => [
        field,
        JSON.stringify(value),
      ]),
    ),
    dueDate: NOW,
  });
  const labels = [rowToLabel(labelRow("Label"))];
  const beforeRow = structuredClone(row);
  const beforeLabels = structuredClone(labels);
  const task = rowToTask(row, labels);
  for (const field of Object.keys(jsonFields) as (keyof typeof jsonFields)[])
    assert.deepEqual(task[field], jsonFields[field]);
  assert.deepEqual(task.dueDate, new Date(NOW));
  assert.deepEqual(task.labels, labels);
  task.checklist![0]!.title = "Changed view";
  task.labels![0]!.name = "Changed label view";
  assert.deepEqual(row, beforeRow);
  assert.deepEqual(labels, beforeLabels);
});

test("invalid JSON remains invalid instead of becoming a null task field", () => {
  for (const invalid of ["{", "123", '"text"']) {
    const row = SYNC_ENTITY_ROW_SCHEMAS.tasks.parse({
      ...taskRow(TASK_1, PROJECT_1),
      checklist: invalid,
    });
    assert.throws(() => rowToTask(row));
  }
  assert.equal(parseJson("{"), "{");
  assert.equal(parseJson(null), null);
  assert.equal(parseJson(undefined), null);
  const decoded = { already: "decoded" };
  assert.equal(parseJson(decoded), decoded);
});

test("visibility and label lookup preserve deleted labels, orphans and link order", () => {
  assert.equal(isVisibleProjectRow(projectRow(PROJECT_1)), true);
  assert.equal(
    isVisibleProjectRow({ ...projectRow(PROJECT_1), status: "delete" }),
    false,
  );
  assert.equal(
    isVisibleProjectRow({ ...projectRow(PROJECT_1), deletedAt: NOW }),
    false,
  );
  const visible = labelRow("Visible");
  const deleted = { ...labelRow("Deleted"), deletedAt: NOW };
  assert.equal(isVisibleLabelRow(visible), true);
  assert.equal(isVisibleLabelRow(deleted), false);
  const rows = emptyEntityRows();
  rowsFor(rows, "labels").set(visible.name, visible);
  rowsFor(rows, "labels").set(deleted.name, deleted);
  for (const name of ["@home", "Visible", "Deleted", "Orphan", ""])
    rowsFor(rows, "task_labels").set(JSON.stringify([TASK_1, name]), {
      taskId: TASK_1,
      labelName: name,
    });
  const labels = labelsForTask(taskLabelLookup(rows), TASK_1);
  assert.deepEqual(
    labels.map(({ name, kind }) => ({ name, kind })),
    [
      { name: "@home", kind: "context" },
      { name: "Visible", kind: "label" },
      { name: "Orphan", kind: "label" },
    ],
  );
  assert.deepEqual(labels[0]!.createdAt, new Date(0));
  assert.deepEqual(labels[1], rowToLabel(visible));
  assert.deepEqual(labelsForTask(taskLabelLookup(rows), "other-task"), []);
  assert.deepEqual(
    rowToTask(taskRow(TASK_1, PROJECT_1), labels).labels,
    labels,
  );
});

test("comments preserve optimistic authors while cache projections default to no author", () => {
  const author: CommentAuthor = {
    id: "user",
    name: "User",
    avatarUrl: null,
    isBot: false,
  };
  const row = SYNC_ENTITY_ROW_SCHEMAS.comments.parse({
    id: PROJECT_2,
    taskId: TASK_1,
    userId: author.id,
    text: "Comment",
    createdAt: NOW,
    updatedAt: NOW,
  });
  assert.equal(rowToComment(row).author, null);
  assert.equal(rowToComment(row).agentTaskId, null);
  assert.deepEqual(rowToComment(row, author).author, author);
  assert.throws(() => rowToComment(row, { ...author, name: "" }));
});
