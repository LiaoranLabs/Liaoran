import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInsertStatement, buildUpsertStatement } from "./sql.ts";

test("buildInsertStatement emits plain inserts without upsert clauses", () => {
  const statement = buildInsertStatement("tasks", {
    id: "task-1",
    title: "Updated",
    status: "inbox",
    kind: "user",
  });

  assert.equal(
    statement.sql,
    "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
  );
  assert.deepEqual(statement.params, ["task-1", "Updated", "inbox", "user"]);
});

test("buildUpsertStatement upserts entity rows on the primary key", () => {
  const statement = buildUpsertStatement("tasks", {
    id: "task-1",
    title: "Updated",
    status: "inbox",
    kind: "user",
  });

  assert.equal(
    statement.sql,
    "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, status = excluded.status, kind = excluded.kind",
  );
  assert.deepEqual(statement.params, ["task-1", "Updated", "inbox", "user"]);
});

test("buildUpsertStatement emits do-nothing upserts for pure link rows", () => {
  const statement = buildUpsertStatement("task_labels", {
    taskId: "task-1",
    labelName: "urgent",
  });

  assert.equal(
    statement.sql,
    "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?) ON CONFLICT(task_id, label_name) DO NOTHING",
  );
  assert.deepEqual(statement.params, ["task-1", "urgent"]);
});

test("local SQL builders reject properties outside the Drizzle table", () => {
  assert.throws(
    () =>
      buildInsertStatement("projects", {
        id: "project-1",
        name: "Project",
        "name) VALUES (?); DROP TABLE projects; --": "unsafe",
      }),
    /Unknown projects\./,
  );
});
