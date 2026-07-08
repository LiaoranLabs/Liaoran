import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncStatusStore } from "../offline/sync-status.ts";
import { createLocalFirstClient, type LocalFirstClient } from "./client.ts";
import {
  createLocalTask,
  deleteLocalTask,
  detachLocalLabelFromTask,
  syncLocalTaskLabels,
  updateLocalTask,
} from "./actions.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb } from "./store.ts";
import type { LocalDb } from "./types.ts";

function createImmediateClient(db: LocalDb): LocalFirstClient {
  return createLocalFirstClient({
    db,
    sync: {
      status: createSyncStatusStore(),
      async pull() {},
      async enqueueStatements(statements) {
        await db.execute(statements);
      },
      requestDrain() {},
      async drain() {},
      reconcile() {},
      notifyWsConnected() {},
      async start() {},
      async clear() {
        await db.clear();
      },
      stop() {},
      subscribeRefetch() {
        return () => {};
      },
    },
  });
}

async function createTaskClient() {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await db.execute([
    {
      sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
      params: ["project-1", "Project", "active"],
    },
    {
      sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
      params: ["project-2", "Other Project", "active"],
    },
    {
      sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
      params: ["section-1", "project-1", "Section", 1],
    },
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: ["task-1", "Task", "inbox", "user"],
    },
  ]);

  return { db, client: createImmediateClient(db) };
}

test("updateLocalTask promotes an inbox task to next when assigning a project", async () => {
  const { db, client } = await createTaskClient();

  const task = await updateLocalTask(client, "task-1", {
    projectId: "project-1",
    sectionId: null,
  });

  assert.equal(task.projectId, "project-1");
  assert.equal(task.status, "next");
  assert.equal(db.listTasks()[0]?.status, "next");

  await db.close();
});

test("updateLocalTask clears section when changing or clearing project", async () => {
  const { db, client } = await createTaskClient();
  await updateLocalTask(client, "task-1", {
    projectId: "project-1",
    sectionId: "section-1",
    status: "next",
  });

  const moved = await updateLocalTask(client, "task-1", {
    projectId: "project-2",
  });
  assert.equal(moved.projectId, "project-2");
  assert.equal(moved.sectionId, null);

  await updateLocalTask(client, "task-1", {
    sectionId: "section-1",
  });
  const cleared = await updateLocalTask(client, "task-1", {
    projectId: null,
  });
  assert.equal(cleared.projectId, null);
  assert.equal(cleared.sectionId, null);

  await db.close();
});

test("updateLocalTask clears stale lifecycle fields when moving back to next", async () => {
  const { db, client } = await createTaskClient();
  await db.execute([
    {
      sql: "UPDATE tasks SET status = ?, blocker_reason = ?, review_at = ?, completed_at = ? WHERE id = ?",
      params: [
        "blocked",
        "Waiting on review",
        "2026-06-30T00:00:00.000Z",
        "2026-06-29T00:00:00.000Z",
        "task-1",
      ],
    },
  ]);

  const task = await updateLocalTask(client, "task-1", { status: "next" });

  assert.equal(task.status, "next");
  assert.equal(task.blockerReason, null);
  assert.equal(task.reviewAt, null);
  assert.equal(task.completedAt, null);

  await db.close();
});

test("updateLocalTask stamps completedAt when marked done", async () => {
  const { db, client } = await createTaskClient();
  const before = Date.now();

  const task = await updateLocalTask(client, "task-1", { status: "done" });

  assert.equal(task.status, "done");
  const completedAt = task.completedAt;
  assert.ok(completedAt, "completedAt should be set on done");
  assert.ok(completedAt.getTime() >= before);

  await db.close();
});

test("updateLocalTask stamps archivedAt when archived and clears it on restore", async () => {
  const { db, client } = await createTaskClient();
  const before = Date.now();

  const archived = await updateLocalTask(client, "task-1", {
    status: "archived",
  });
  assert.equal(archived.status, "archived");
  const archivedAt = archived.archivedAt;
  assert.ok(archivedAt, "archivedAt should be set on archive");
  assert.ok(archivedAt.getTime() >= before);

  const restored = await updateLocalTask(client, "task-1", { status: "inbox" });
  assert.equal(restored.status, "inbox");
  assert.equal(restored.archivedAt, null);

  await db.close();
});

test("updateLocalTask bumps updatedAt", async () => {
  const { db, client } = await createTaskClient();
  await db.execute([
    {
      sql: "UPDATE tasks SET updated_at = ? WHERE id = ?",
      params: ["2000-01-01T00:00:00.000Z", "task-1"],
    },
  ]);
  const before = Date.now();

  const task = await updateLocalTask(client, "task-1", { title: "Renamed" });

  assert.equal(task.title, "Renamed");
  assert.ok(task.updatedAt, "updatedAt should be set");
  assert.ok(task.updatedAt.getTime() >= before);

  await db.close();
});

test("updateLocalTask keeps due date on someday and clears reviewAt", async () => {
  const { db, client } = await createTaskClient();
  await db.execute([
    {
      sql: "UPDATE tasks SET status = ?, due_date = ?, recurrence = ?, blocker_reason = ?, completed_at = ? WHERE id = ?",
      params: [
        "next",
        "2026-06-30T00:00:00.000Z",
        JSON.stringify({ rule: "weekly", strategy: "fluid" }),
        "Waiting",
        "2026-06-29T00:00:00.000Z",
        "task-1",
      ],
    },
  ]);

  const someday = await updateLocalTask(client, "task-1", {
    status: "someday",
    dueDate: new Date("2026-07-03T00:00:00.000Z"),
    recurrence: { rule: "daily", strategy: "fluid" },
    reviewAt: new Date("2026-07-01T00:00:00.000Z"),
  });
  assert.equal(someday.status, "someday");
  assert.equal(someday.dueDate?.toISOString(), "2026-07-03T00:00:00.000Z");
  assert.equal(someday.recurrence, null);
  assert.equal(someday.blockerReason, null);
  assert.equal(someday.completedAt, null);
  assert.equal(someday.reviewAt, null);

  const scheduled = await updateLocalTask(client, "task-1", {
    dueDate: new Date("2026-07-02T00:00:00.000Z"),
  });
  assert.equal(scheduled.status, "someday");
  assert.equal(scheduled.reviewAt, null);
  assert.equal(scheduled.dueDate?.toISOString(), "2026-07-02T00:00:00.000Z");

  await db.close();
});

test("updateLocalTask does not override explicit status or project clearing", async () => {
  const { db, client } = await createTaskClient();

  const explicit = await updateLocalTask(client, "task-1", {
    projectId: "project-1",
    status: "someday",
  });
  assert.equal(explicit.status, "someday");

  const cleared = await updateLocalTask(client, "task-1", {
    projectId: null,
  });
  assert.equal(cleared.projectId, null);
  assert.equal(cleared.status, "someday");

  await db.close();
});

test("deleteLocalTask soft-deletes the task and keeps synced dependents", async () => {
  const { db, client } = await createTaskClient();
  const taskId = "11111111-1111-4111-8111-111111111111";
  const commentId = "22222222-2222-4222-8222-222222222222";
  const notificationId = "33333333-3333-4333-8333-333333333333";
  await db.execute([
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: [taskId, "Soft delete task", "inbox", "user"],
    },
    {
      sql: "INSERT INTO labels (name, kind) VALUES (?, ?)",
      params: ["urgent", "label"],
    },
    {
      sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?)",
      params: [taskId, "urgent"],
    },
    {
      sql: "INSERT INTO comments (id, task_id, user_id, text) VALUES (?, ?, ?, ?)",
      params: [commentId, taskId, "user-1", "Note"],
    },
    {
      sql: "INSERT INTO notifications (id, kind, task_id, created_at) VALUES (?, ?, ?, ?)",
      params: [
        notificationId,
        "task_assigned",
        taskId,
        "2026-06-30T00:00:00.000Z",
      ],
    },
  ]);

  await deleteLocalTask(client, taskId);
  assert.equal(
    db.listTasks().some((task) => task.id === taskId),
    false,
  );
  await db.execute([
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: ["task-2", "Task again", "inbox", "user"],
    },
  ]);

  assert.equal(
    db.listTasks().some((task) => task.id === "task-2"),
    true,
  );
  assert.equal(db.listCommentsForTask(taskId).length, 1);
  assert.equal(db.listNotifications().length, 1);

  await db.close();
});

test("createLocalTask stores contexts as context label rows", async () => {
  const { db, client } = await createTaskClient();

  const task = await createLocalTask(client, {
    title: "Context task",
    contexts: ["home"],
  });

  assert.equal("contexts" in task, false);
  assert.deepEqual(
    task.labels?.map((label) => ({ name: label.name, kind: label.kind })),
    [{ name: "@home", kind: "context" }],
  );

  await db.close();
});

test("detachLocalLabelFromTask allows deleting labels that are no longer attached", async () => {
  const { db, client } = await createTaskClient();

  await detachLocalLabelFromTask(client, "task-1", "urgent");

  await db.close();
});

test("syncLocalTaskLabels removes current contexts from task label rows", async () => {
  const { db, client } = await createTaskClient();
  await db.execute([
    {
      sql: "INSERT INTO labels (name, kind) VALUES (?, ?)",
      params: ["@home", "context"],
    },
    {
      sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?)",
      params: ["task-1", "@home"],
    },
  ]);

  await syncLocalTaskLabels(client, "task-1", [], "context");

  assert.deepEqual(db.listTasks()[0]?.labels, []);

  await db.close();
});
