import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInsertStatement, canonicalizeInsertStatement } from "./sql.ts";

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

test("canonicalizeInsertStatement upserts entity rows at the execution boundary", () => {
  const statement = canonicalizeInsertStatement(
    buildInsertStatement("tasks", {
      id: "task-1",
      title: "Updated",
      status: "inbox",
      kind: "user",
    }),
  );

  assert.equal(
    statement.sql,
    "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, status = excluded.status, kind = excluded.kind",
  );
  assert.deepEqual(statement.params, ["task-1", "Updated", "inbox", "user"]);
});

test("canonicalizeInsertStatement only touches inserts into synced tables", () => {
  const nonSyncInsert = {
    sql: "INSERT INTO user_oplog (op_id, payload) VALUES (?, ?)",
    params: ["op-1", "{}"],
  };
  const update = {
    sql: "UPDATE tasks SET title = ? WHERE id = ?",
    params: ["Renamed", "task-1"],
  };
  const del = {
    sql: "DELETE FROM labels WHERE name = ?",
    params: ["urgent"],
  };
  const insertSelect = {
    sql: "INSERT INTO tasks (id, title) SELECT id, title FROM tasks",
    params: [],
  };

  // Untouched statements come back as the same object reference.
  assert.equal(canonicalizeInsertStatement(nonSyncInsert), nonSyncInsert);
  assert.equal(canonicalizeInsertStatement(update), update);
  assert.equal(canonicalizeInsertStatement(del), del);
  assert.equal(canonicalizeInsertStatement(insertSelect), insertSelect);
});

test("canonicalizeInsertStatement emits do-nothing upserts for pure link rows", () => {
  const statement = canonicalizeInsertStatement(
    buildInsertStatement("task_labels", {
      taskId: "task-1",
      labelName: "urgent",
    }),
  );

  assert.equal(
    statement.sql,
    "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?) ON CONFLICT(task_id, label_name) DO NOTHING",
  );
  assert.deepEqual(statement.params, ["task-1", "urgent"]);
});
