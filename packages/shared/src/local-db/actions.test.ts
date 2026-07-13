import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncStatusStore } from "../offline/sync-status.ts";
import {
  createLocalProject,
  createLocalTask,
  updateLocalTask,
} from "./actions.ts";
import { createLocalFirstClient } from "./client.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb } from "./store.ts";
import type { LocalFirstSyncRuntime } from "./sync-runtime.ts";
import type { LocalDb, LocalSqlStatement } from "./types.ts";

const NOW = "2026-07-13T00:00:00.000Z";
const TASK_ID = "11111111-1111-4111-8111-111111111111";

function createQueuedClient(
  db: LocalDb,
  mutateStatements: (
    statements: readonly LocalSqlStatement[],
  ) => readonly LocalSqlStatement[] = (statements) => statements,
) {
  const optimisticBatches: LocalSqlStatement[][] = [];
  const sync: LocalFirstSyncRuntime = {
    status: createSyncStatusStore(),
    async pull() {},
    async enqueueChanges(statements) {
      optimisticBatches.push([...statements]);
      const pending = await db.enqueueLocalChanges(
        mutateStatements(statements),
        NOW,
      );
      return pending.map((row) => row.change);
    },
    requestDrain() {},
    async drain() {},
    reconcile() {},
    notifyWsConnected() {},
    async start() {},
    stop() {},
    async clear() {
      await db.clear();
    },
    subscribeRefetch() {
      return () => {};
    },
  };
  return {
    client: createLocalFirstClient({ db, sync }),
    optimisticBatches,
  };
}

test("project action queues one complete Project Put", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const { client, optimisticBatches } = createQueuedClient(db);

  const project = await createLocalProject(client, {
    name: "Direct project",
    description: "No command layer",
  });

  assert.match(optimisticBatches[0]?.[0]?.sql ?? "", /^INSERT INTO projects/);
  const pending = db.getPendingChanges();
  assert.equal(pending.length, 1);
  const change = pending[0]?.change;
  assert.equal(change?.op, "put");
  assert.equal(change?.entity, "projects");
  if (change?.op === "put" && change.entity === "projects") {
    assert.equal(change.row.id, project.id);
    assert.equal(change.row.name, "Direct project");
    assert.equal(change.row.description, "No command layer");
    assert.equal(change.row.backgroundUrl, null);
  }
  assert.equal(pending[0]?.payloadJson.includes("sql"), false);
  assert.equal(pending[0]?.payloadJson.includes("opId"), false);
  assert.equal(db.listProjects()[0]?.id, project.id);
  await db.close();
});

test("task creation derives complete Task, Label, and TaskLabel facts atomically", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const { client } = createQueuedClient(db);

  const task = await createLocalTask(client, {
    id: TASK_ID,
    title: "Direct facts",
    labelNames: ["urgent", "urgent"],
    contexts: ["home"],
  });

  const pending = db.getPendingChanges();
  assert.equal(pending.length, 5);
  assert.deepEqual(
    pending.map((row) => row.change.entity).sort(),
    ["labels", "labels", "task_labels", "task_labels", "tasks"],
  );
  assert.equal(pending.every((row) => row.change.op === "put"), true);
  assert.deepEqual(
    task.labels?.map((label) => ({ name: label.name, kind: label.kind })),
    [
      { name: "urgent", kind: "label" },
      { name: "@home", kind: "context" },
    ],
  );
  await db.close();
});

test("a local SQL failure rolls back both projection and direct facts", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const { client } = createQueuedClient(db, (statements) => [
    ...statements,
    {
      sql: "INSERT INTO table_that_does_not_exist (id) VALUES (?)",
      params: ["x"],
    },
  ]);

  await assert.rejects(() =>
    createLocalProject(client, { name: "Must roll back" }),
  );

  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.getPendingChanges(), []);
  await db.close();
});

test("recurring completion coalesces to the complete next-occurrence Task Put", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const { client } = createQueuedClient(db);
  const occurrence = new Date("2026-07-20T09:00:00.000Z");
  await createLocalTask(client, {
    id: TASK_ID,
    title: "Recurring",
    dueDate: occurrence,
    recurrence: { rule: "weekly", strategy: "fluid" },
  });

  await updateLocalTask(client, TASK_ID, { status: "done" });

  const taskChanges = db
    .getPendingChanges()
    .filter((row) => row.change.entity === "tasks");
  assert.equal(taskChanges.length, 1);
  const change = taskChanges[0]!.change;
  assert.equal(change.op, "put");
  if (change.op === "put" && change.entity === "tasks") {
    assert.equal(change.row.title, "Recurring");
    assert.equal(change.row.status, "next");
    assert.equal(change.row.dueDate, "2026-07-27T09:00:00.000Z");
  }
  await db.close();
});

test("derived task placement is captured as one complete replacement Put", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const { client, optimisticBatches } = createQueuedClient(db);
  await createLocalTask(client, { id: TASK_ID, title: "Move me" });
  optimisticBatches.length = 0;
  const projectId = "22222222-2222-4222-8222-222222222222";

  const updated = await updateLocalTask(client, TASK_ID, { projectId });

  assert.equal(optimisticBatches.length, 1);
  const pending = db.getPendingChanges();
  assert.equal(pending.length, 1);
  const change = pending[0]!.change;
  assert.equal(change.op, "put");
  if (change.op === "put" && change.entity === "tasks") {
    assert.equal(change.row.title, "Move me");
    assert.equal(change.row.projectId, projectId);
    assert.equal(change.row.sectionId, null);
    assert.equal(change.row.status, "next");
  }
  assert.equal(updated.projectId, projectId);
  assert.equal(updated.sectionId, null);
  assert.equal(updated.status, "next");
  await db.close();
});
