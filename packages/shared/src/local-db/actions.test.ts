import {
  changeTaskRecurrence,
  taskDueDate,
  taskScheduleFromPicker,
} from "../task-schedule.ts";
import { deviceTimezone } from "../util/timezone.ts";
import { buildTaskStatusPatch } from "../util/task-status-patch.ts";
import { formatTaskStatusFeedback } from "../util/task-status-feedback.ts";
import { syncTaskFromSource } from "../util/task-source.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSyncStatusStore } from "../offline/sync-status.ts";
import {
  archiveLocalSection,
  attachLocalLabelToTask,
  createLocalComment,
  createLocalProject,
  createLocalSection,
  createLocalTask,
  getLocalTask,
  deleteLocalProject,
  ensureLocalLabel,
  renameLocalLabel,
  updateLocalProject,
  updateLocalTask,
} from "./actions.ts";
import { createLocalFirstClient } from "./client.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createLocalDb } from "./store.ts";
import { readReplicaOutbox } from "./storage-test-helper.ts";
import type { LocalFirstSyncRuntime } from "./sync-runtime.ts";
import type { CanonicalEntityChange } from "../sync/oplog.ts";
import type { LocalDb, LocalSqliteAdapter } from "./types.ts";
import { keyFromModelId, syncModelName } from "../sync/engine/protocol.ts";
import type { SyncEntityTypes } from "../sync/oplog.ts";

async function pendingChanges(
  db: LocalDb,
  adapter: LocalSqliteAdapter,
): Promise<{ change: CanonicalEntityChange; payloadJson: string }[]> {
  return (await readReplicaOutbox(adapter)).map((tx) => {
    const entity = syncModelName(tx.modelName);
    const key = keyFromModelId(entity, tx.modelId);
    const change =
      tx.action === "D"
        ? { op: "delete", entity, key }
        : {
            op: "put",
            entity,
            row: db.getEntityRow(
              entity,
              key as SyncEntityTypes[typeof entity]["key"],
            ),
          };
    return {
      change: change as CanonicalEntityChange,
      payloadJson: JSON.stringify(tx.payload),
    };
  });
}

const NOW = "2026-07-13T00:00:00.000Z";
const TASK_ID = "11111111-1111-4111-8111-111111111111";

test("event schedules preserve their trigger through local updates, sync and restore", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  try {
    const task = await createLocalTask(client, {
      title: "Triage new tasks",
      status: "next",
      assigneeId: "agent",
      trigger: { event: "task.created", enabled: true },
    });
    const trigger = { event: "task.updated", enabled: true } as const;
    const updated = await updateLocalTask(client, task.id, { trigger });
    assert.deepEqual(updated.trigger, trigger);
    assert.equal(updated.dueDate, null);
    assert.equal(updated.recurrence, null);
    const row = db.getEntityRow("tasks", [task.id]);
    assert.ok(row?.trigger);
    assert.deepEqual(JSON.parse(row.trigger), trigger);
    const pending = await readReplicaOutbox(adapter);
    assert.ok(pending.some((entry) => JSON.stringify(entry.payload).includes("task.updated")));
    await db.restore();
    assert.deepEqual(getLocalTask(client, task.id)?.trigger, trigger);
  } finally {
    await db.close();
  }
});

test("task alarm settings survive persistence and sync, and clearing the clock disables them", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  try {
    const task = await createLocalTask(client, {
      title: "Wake-up reminder", dueDate: new Date("2035-06-02T09:00:00Z"),
      time: "09:00", timezone: "UTC", alarmEnabled: true,
    });
    assert.equal(task.alarmEnabled, true);
    assert.equal(db.getEntityRow("tasks", [task.id])!.alarmEnabled, 1);
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, true);
    assert.equal((await pendingChanges(db, adapter)).at(-1)!.change.op, "put");
    await updateLocalTask(client, task.id, { description: "Edited instructions" });
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, true);
    await updateLocalTask(client, task.id, { time: null });
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, false);
    await updateLocalTask(client, task.id, { time: "10:00" });
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, false);
    await updateLocalTask(client, task.id, { alarmEnabled: true });
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, true);
    await updateLocalTask(client, task.id, { dueDate: null });
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, false);
    await db.restore();
    assert.equal(getLocalTask(client, task.id)!.alarmEnabled, false);
  } finally { await db.close(); }
});

test("syncing upstream content preserves task state, metadata and other tasks", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  try {
    const other = await createLocalTask(client, { title: "Other task" });
    const otherBefore = db.getEntityRow("tasks", [other.id]);
    for (const status of ["waiting", "someday", "done", "archived"] as const) {
      const task = await createLocalTask(client, {
        title: "Edited title",
        description: "Edited instructions",
        status,
        assigneeId: "custom-agent",
        dueDate: new Date("2035-06-02T09:00:00Z"),
        time: "09:00",
        timezone: "UTC",
        recurrence: { rule: "weekly", strategy: "fluid" },
      });
      await updateLocalTask(client, task.id, {
        checklist: [
          { id: "old-step", title: "Edited step", isCompleted: true },
        ],
        agentLastRunId: "previous-run",
        agentLastTouchedAt: new Date(NOW),
        agentReviewedAt: new Date(NOW),
        blockerReason: "Waiting for user",
        projectId: "custom-project",
      });
      const before = db.getEntityRow("tasks", [task.id])!;
      const source = {
        title: "Latest upstream title",
        description: "Latest instructions",
        checklist: [
          { id: "source-step", title: "Source step", isCompleted: false },
        ],
        // Even if future responses include these, syncing must stay content-only.
        status: "next",
        assigneeId: "default-agent",
      };
      let requests = 0;
      const api = {
        async get<T>(path: string): Promise<T> {
          assert.equal(path, `/tasks/${task.id}/source`);
          requests += 1;
          return { source } as T;
        },
      };
      await syncTaskFromSource(client, api, task.id);
      const after = db.getEntityRow("tasks", [task.id])!;
      assert.deepEqual(after, {
        ...before,
        title: source.title,
        description: source.description,
        checklist: JSON.stringify(source.checklist),
        updatedAt: after.updatedAt,
      });
      source.title = "A newer upstream title";
      await syncTaskFromSource(client, api, task.id);
      assert.equal(db.getEntityRow("tasks", [task.id])!.title, source.title);
      assert.equal(requests, 2);
    }
    assert.deepEqual(db.getEntityRow("tasks", [other.id]), otherBefore);
  } finally {
    await adapter.close();
  }
});

test("a source with a built-in schedule replaces the task's schedule but keeps its state", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  try {
    const task = await createLocalTask(client, {
      title: "Hourly assistant",
      status: "someday",
      assigneeId: "agent",
      dueDate: new Date("2035-06-02T09:00:00Z"),
      time: "09:00",
      timezone: "UTC",
      recurrence: { rule: "interval", intervalMinutes: 60, strategy: "fluid" },
    });
    const trigger = { event: "task.created", enabled: true } as const;
    const api = {
      async get<T>(): Promise<T> {
        return {
          source: {
            title: "Event assistant",
            description: "Runs when a task is created",
            checklist: null,
            trigger,
            dueDate: null,
            time: null,
            timezone: null,
            recurrence: null,
          },
        } as T;
      },
    };
    const synced = await syncTaskFromSource(client, api, task.id);
    assert.deepEqual(synced.trigger, trigger);
    assert.equal(synced.dueDate, null);
    assert.equal(synced.time, null);
    assert.equal(synced.recurrence, null);
    assert.equal(synced.status, "someday");
    assert.equal(synced.assigneeId, "agent");
  } finally {
    await adapter.close();
  }
});

test("unavailable or invalid task sources leave the task untouched", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  try {
    const task = await createLocalTask(client, { title: "Keep my edits" });
    const before = db.getEntityRow("tasks", [task.id]);
    for (const response of [null, { source: null }, { source: { title: 42 } }]) {
      const api = {
        async get<T>(): Promise<T> {
          if (!response) throw new Error("Network unavailable");
          return response as T;
        },
      };
      await assert.rejects(syncTaskFromSource(client, api, task.id));
      assert.deepEqual(db.getEntityRow("tasks", [task.id]), before);
    }
  } finally {
    await adapter.close();
  }
});

test("recurrence and date edits preserve paused status and its reason", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  for (const status of ["blocked", "waiting"] as const) {
    for (const timezone of ["Pacific/Auckland", null]) {
      const task = await createLocalTask(client, {
        title: "Paused scheduled task",
        status,
        dueDate: new Date("2026-09-24T21:15:00Z"),
        time: timezone ? "09:15" : null,
        timezone,
      });
      await updateLocalTask(client, task.id, {
        blockerReason: "Paused by user",
      });
      await updateLocalTask(
        client,
        task.id,
        changeTaskRecurrence(task, { rule: "weekly", strategy: "fluid" }),
      );
      const stored = db.getEntityRow("tasks", [task.id])!;
      assert.equal(stored.status, status);
      assert.equal(stored.blockerReason, "Paused by user");
      assert.equal(stored.dueDate, task.dueDate!.toISOString());
      assert.equal(stored.timezone, timezone);
      await updateLocalTask(
        client,
        task.id,
        taskScheduleFromPicker(new Date(2026, 8, 26, 9)),
      );
      assert.equal(db.getEntityRow("tasks", [task.id])!.status, status);
      assert.equal(
        db.getEntityRow("tasks", [task.id])!.blockerReason,
        "Paused by user",
      );
    }
  }
  await adapter.close();
});

test("date, time and timezone edits preserve every task status and its metadata", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  const statuses = [
    "inbox",
    "next",
    "in_progress",
    "waiting",
    "blocked",
    "someday",
    "reference",
    "done",
    "archived",
  ] as const;
  try {
    for (const status of statuses) {
      const task = await createLocalTask(client, {
        title: "Keep my status",
        status,
        dueDate: taskDueDate("2026-09-24", "09:00", "Asia/Shanghai"),
        time: "09:00",
        timezone: "Asia/Shanghai",
      });
      await updateLocalTask(client, task.id, {
        blockerReason: ["blocked", "waiting"].includes(status)
          ? "Needs a reply"
          : null,
        reviewAt: status === "waiting" ? new Date(NOW) : null,
        completedAt: status === "done" ? new Date(NOW) : null,
        archivedAt: status === "archived" ? new Date(NOW) : null,
      });
      const before = db.getEntityRow("tasks", [task.id])!;
      for (const patch of [
        { dueDate: new Date(2026, 8, 26, 9) },
        { time: "10:30" },
        { timezone: "Pacific/Auckland" },
        { time: null },
        { dueDate: null },
        { dueDate: new Date(2026, 8, 27, 9) },
      ]) {
        await updateLocalTask(client, task.id, patch);
        const stored = db.getEntityRow("tasks", [task.id])!;
        for (const key of [
          "status",
          "blockerReason",
          "reviewAt",
          "completedAt",
          "archivedAt",
        ] as const) {
          assert.equal(
            stored[key],
            before[key],
            `${status}: ${key} after ${JSON.stringify(patch)}`,
          );
        }
      }
    }
  } finally {
    await adapter.close();
  }
});

function createQueuedClient(db: LocalDb) {
  const canonicalBatches: CanonicalEntityChange[][] = [];
  const sync: LocalFirstSyncRuntime = {
    status: createSyncStatusStore(),
    async pull() {},
    async enqueueChanges(changes) {
      canonicalBatches.push([...changes]);
      return db.enqueueLocalChanges(changes);
    },
    requestDrain() {},
    reconcile() {},
    notifyWsConnected() {},
    async start() {},
    stop() {},
    async clear() {
      await db.clear();
    },
  };
  return {
    client: createLocalFirstClient({ db, sync }),
    canonicalBatches,
  };
}

test("project action queues one complete Project Put", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);

  const project = await createLocalProject(client, {
    name: "Direct project",
    description: "No command layer",
  });

  assert.deepEqual(canonicalBatches[0], [
    {
      op: "put",
      entity: "projects",
      row: db.getEntityRow("projects", [project.id]),
    },
  ]);
  const pending = await pendingChanges(db, adapter);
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

test("project status delete is a soft-delete Put that preserves dependents", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);
  const project = await createLocalProject(client, { name: "Soft project" });
  const section = await createLocalSection(client, {
    projectId: project.id,
    title: "Preserved section",
  });
  await createLocalTask(client, {
    id: TASK_ID,
    title: "Preserved task",
    projectId: project.id,
    sectionId: section.id,
  });
  canonicalBatches.length = 0;

  const deleted = await updateLocalProject(client, project.id, {
    status: "delete",
  });

  assert.equal(deleted.status, "delete");
  const row = db.getEntityRow("projects", [project.id]);
  assert.equal(row?.status, "delete");
  assert.notEqual(row?.deletedAt, null);
  assert.deepEqual(db.listProjects(), []);
  assert.equal(
    db.getEntityRow("sections", [section.id])?.projectId,
    project.id,
  );
  assert.equal(db.getEntityRow("tasks", [TASK_ID])?.projectId, project.id);
  assert.equal(canonicalBatches.length, 1);
  assert.deepEqual(
    canonicalBatches[0]?.map((change) => [change.op, change.entity]),
    [["put", "projects"]],
  );
  await assert.rejects(
    () => updateLocalProject(client, project.id, { name: "Hidden update" }),
    /Project not found/,
  );
  await db.close();
});

test("project update merges hidden canonical columns and archived compatibility", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  const project = await createLocalProject(client, { name: "Columns" });

  const archived = await updateLocalProject(client, project.id, {
    backgroundUrl: "https://example.test/background.png",
    pmAgentId: "agent-1",
    archived: true,
  });

  let row = db.getEntityRow("projects", [project.id]);
  assert.equal(row?.backgroundUrl, "https://example.test/background.png");
  assert.equal(row?.pmAgentId, "agent-1");
  assert.equal(row?.status, "archived");
  assert.notEqual(row?.archivedAt, null);
  assert.equal(archived.status, "archived");

  const active = await updateLocalProject(client, project.id, {
    backgroundUrl: null,
    pmAgentId: null,
    archived: false,
  });
  row = db.getEntityRow("projects", [project.id]);
  assert.equal(row?.backgroundUrl, null);
  assert.equal(row?.pmAgentId, null);
  assert.equal(row?.status, "active");
  assert.equal(row?.archivedAt, null);
  assert.equal(active.status, "active");
  await db.close();
});

test("task creation derives complete Task, Label, and TaskLabel facts atomically", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);

  const task = await createLocalTask(client, {
    id: TASK_ID,
    title: "Direct facts",
    labelNames: ["urgent", "urgent"],
    contexts: ["home"],
  });

  const pending = await pendingChanges(db, adapter);
  assert.equal(pending.length, 5);
  assert.deepEqual(pending.map((row) => row.change.entity).sort(), [
    "labels",
    "labels",
    "task_labels",
    "task_labels",
    "tasks",
  ]);
  assert.equal(
    pending.every((row) => row.change.op === "put"),
    true,
  );
  assert.deepEqual(
    task.labels
      ?.map((label) => ({ name: label.name, kind: label.kind }))
      .sort((left, right) => left.name.localeCompare(right.name)),
    [
      { name: "@home", kind: "context" },
      { name: "urgent", kind: "label" },
    ],
  );
  await db.close();
});

test("action results match local selectors while preserving optimistic comment authors", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  t.after(() => db.close());
  await db.restore();
  const { client } = createQueuedClient(db);
  const created = await createLocalProject(client, {
    name: "Shared conversion",
  });
  const project = await updateLocalProject(client, created.id, {
    isFocused: false,
    isSequential: true,
    description: null,
  });
  assert.deepEqual(project, db.listProjects()[0]);
  const section = await createLocalSection(client, {
    projectId: project.id,
    title: "Section",
    description: null,
  });
  assert.deepEqual(section, db.listSections()[0]);
  const createdTask = await createLocalTask(client, {
    id: TASK_ID,
    title: "Task",
    projectId: project.id,
    sectionId: section.id,
    labelNames: ["urgent"],
  });
  const task = await updateLocalTask(client, createdTask.id, {
    isFocusedToday: false,
  });
  assert.deepEqual(task, db.listTasks()[0]);
  assert.deepEqual(task.labels, db.listLabels());

  const author = {
    id: "user-1",
    name: "Author",
    avatarUrl: null,
    isBot: false,
  };
  const comment = await createLocalComment(client, {
    taskId: TASK_ID,
    text: "Keep the optimistic author",
    userId: author.id,
    author,
  });
  assert.deepEqual(comment.author, author);
  assert.deepEqual(db.listCommentsForTask(TASK_ID), [
    { ...comment, author: null },
  ]);
});

test("ensure label recreates a hidden canonical label as a visible Put", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges([
    {
      op: "put",
      entity: "labels",
      row: {
        name: "hidden",
        kind: "label",
        color: "#000000",
        orderNum: null,
        rev: null,
        revBy: null,
        deletedAt: NOW,
        purgedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    },
  ]);
  const { client, canonicalBatches } = createQueuedClient(db);

  const label = await ensureLocalLabel(client, "hidden", "label");

  assert.equal(label.name, "hidden");
  assert.equal(db.getEntityRow("labels", ["hidden"])?.deletedAt, null);
  assert.deepEqual(
    db.listLabels().map((row) => row.name),
    ["hidden"],
  );
  assert.equal(canonicalBatches[0]?.[0]?.op, "put");
  await db.close();
});

test("a local SQLite failure rolls back both projection and direct facts", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  const exec = adapter.exec.bind(adapter);
  adapter.exec = async (statements) => {
    const outboxIndex = statements.findIndex((statement) =>
      statement.sql.includes("INSERT INTO replica_batches"),
    );
    if (outboxIndex >= 0) {
      await exec(statements.slice(0, outboxIndex));
      throw new Error("injected outbox failure");
    }
    await exec(statements);
  };

  await assert.rejects(
    () => createLocalProject(client, { name: "Must roll back" }),
    /injected outbox failure/,
  );

  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(await readReplicaOutbox(adapter), []);
  await db.close();
});

test("recurring completion queues a patch after the immutable create", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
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

  const taskChanges = (await pendingChanges(db, adapter)).filter(
    (row) => row.change.entity === "tasks",
  );
  assert.equal(taskChanges.length, 2);
  assert.equal((await readReplicaOutbox(adapter))[1]?.action, "U");
  const change = taskChanges[1]!.change;
  assert.equal(change.op, "put");
  if (change.op === "put" && change.entity === "tasks") {
    assert.equal(change.row.title, "Recurring");
    assert.equal(change.row.status, "next");
    assert.equal(change.row.dueDate, "2026-07-27T09:00:00.000Z");
  }
  await db.close();
});

test(
  "overdue daily tasks advance one day per completion and remain open",
  async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: new Date("2026-11-11T04:00:00Z"),
    });
    const db = createLocalDb({ adapter: createNodeSqliteTestAdapter() });
    await db.restore();
    const { client, canonicalBatches } = createQueuedClient(db);

    try {
      for (const time of [null, "09:00"]) {
        const timezone = "Asia/Singapore";
        const recurrence = { rule: "daily", strategy: "fluid" } as const;
        let task = await createLocalTask(client, {
          title: "Overdue daily task",
          status: "next",
          dueDate: taskDueDate("2026-11-09", time, timezone),
          time,
          timezone,
          recurrence,
        });

        for (const day of ["2026-11-10", "2026-11-11", "2026-11-12"]) {
          const patch = buildTaskStatusPatch(task, "done");
          assert.equal(patch.status, "next");
          assert.equal(
            patch.dueDate?.toISOString(),
            taskDueDate(day, time, timezone).toISOString(),
          );

          task = await updateLocalTask(client, task.id, { status: "done" });

          assert.equal(task.status, "next");
          assert.equal(task.dueDate?.toISOString(), patch.dueDate?.toISOString());
          assert.equal(task.completedAt, null);
          assert.equal(task.time, time);
          assert.equal(task.timezone, timezone);
          assert.deepEqual(task.recurrence, recurrence);
          assert.deepEqual(
            formatTaskStatusFeedback("zh-CN", "done", "next", task),
            {
              message: "本次已完成",
              nextOccurrence: `下次 · ${day}${time ? ` · ${time}` : ""}`,
            },
          );
          assert.equal(
            formatTaskStatusFeedback("zh-CN", "next", "next", task),
            null,
          );
          const change = canonicalBatches.at(-1)?.[0];
          assert.equal(change?.op, "put");
          if (change?.op === "put" && change.entity === "tasks") {
            assert.equal(change.row.status, "next");
            assert.equal(change.row.dueDate, patch.dueDate?.toISOString());
            assert.equal(change.row.completedAt, null);
          }
        }

        await db.restore();
        assert.deepEqual(getLocalTask(client, task.id), task);
      }
    } finally {
      await db.close();
    }
  },
);

test("project assignment preserves inbox status in one complete replacement Put", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);
  await createLocalTask(client, { id: TASK_ID, title: "Move me" });
  canonicalBatches.length = 0;
  const projectId = "22222222-2222-4222-8222-222222222222";

  const updated = await updateLocalTask(client, TASK_ID, { projectId });

  assert.equal(canonicalBatches.length, 1);
  assert.equal(canonicalBatches[0]?.length, 1);
  assert.equal(canonicalBatches[0]?.[0]?.op, "put");
  const pending = await pendingChanges(db, adapter);
  assert.equal(pending.length, 2);
  const change = pending[1]!.change;
  assert.equal(change.op, "put");
  if (change.op === "put" && change.entity === "tasks") {
    assert.equal(change.row.title, "Move me");
    assert.equal(change.row.projectId, projectId);
    assert.equal(change.row.sectionId, null);
    assert.equal(change.row.status, "inbox");
  }
  assert.equal(updated.projectId, projectId);
  assert.equal(updated.sectionId, null);
  assert.equal(updated.status, "inbox");
  await db.close();
});

test("project changes preserve status unless the patch changes it explicitly", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  await createLocalTask(client, {
    id: TASK_ID,
    title: "Explicit status only",
    status: "inbox",
    projectId: "22222222-2222-4222-8222-222222222222",
  });

  const clearedInbox = await updateLocalTask(client, TASK_ID, {
    projectId: null,
  });
  assert.equal(clearedInbox.status, "inbox");

  const explicitNext = await updateLocalTask(client, TASK_ID, {
    projectId: "33333333-3333-4333-8333-333333333333",
    status: "next",
  });
  assert.equal(explicitNext.status, "next");

  const clearedNext = await updateLocalTask(client, TASK_ID, {
    projectId: null,
  });
  assert.equal(clearedNext.status, "next");

  const explicitInbox = await updateLocalTask(client, TASK_ID, {
    projectId: "22222222-2222-4222-8222-222222222222",
    status: "inbox",
  });
  assert.equal(explicitInbox.status, "inbox");
  assert.equal(explicitInbox.projectId, "22222222-2222-4222-8222-222222222222");
  assert.equal(explicitInbox.sectionId, null);
  await db.close();
});

test("concurrent full-row task updates preserve unrelated fields", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  await createLocalTask(client, { id: TASK_ID, title: "Before" });

  await Promise.all([
    updateLocalTask(client, TASK_ID, { title: "After" }),
    updateLocalTask(client, TASK_ID, { description: "Kept" }),
  ]);

  const row = db.getEntityRow("tasks", [TASK_ID]);
  assert.equal(row?.title, "After");
  assert.equal(row?.description, "Kept");
  assert.equal(
    (await pendingChanges(db, adapter)).filter(
      (pending) => pending.change.entity === "tasks",
    ).length,
    3,
  );
  await db.close();
});

test("section archive and task update serialize complete row construction", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  const project = await createLocalProject(client, { name: "Project" });
  const section = await createLocalSection(client, {
    projectId: project.id,
    title: "Section",
  });
  await createLocalTask(client, {
    id: TASK_ID,
    title: "Before",
    projectId: project.id,
    sectionId: section.id,
  });

  await Promise.all([
    updateLocalTask(client, TASK_ID, { description: "Preserved" }),
    archiveLocalSection(client, section.id),
  ]);

  const row = db.getEntityRow("tasks", [TASK_ID]);
  assert.equal(row?.description, "Preserved");
  assert.equal(row?.status, "archived");
  assert.notEqual(row?.archivedAt, null);
  await db.close();
});

test("concurrent label attaches preserve both links", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  await createLocalTask(client, { id: TASK_ID, title: "Labels" });

  await Promise.all([
    attachLocalLabelToTask(client, TASK_ID, "alpha"),
    attachLocalLabelToTask(client, TASK_ID, "beta"),
  ]);

  assert.deepEqual(
    db
      .listTasks()[0]
      ?.labels?.map((label) => label.name)
      .sort(),
    ["alpha", "beta"],
  );
  await db.close();
});

test("soft deletion is a complete Put and blocks ordinary task mutations", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);
  await createLocalTask(client, { id: TASK_ID, title: "Soft delete" });
  canonicalBatches.length = 0;
  const deletedAt = new Date("2026-07-13T01:00:00.000Z");

  await updateLocalTask(client, TASK_ID, { deletedAt });

  const row = db.getEntityRow("tasks", [TASK_ID]);
  assert.equal(row?.deletedAt, deletedAt.toISOString());
  assert.deepEqual(db.listTasks(), []);
  assert.equal(canonicalBatches[0]?.[0]?.op, "put");
  await assert.rejects(
    () => updateLocalTask(client, TASK_ID, { title: "Revived" }),
    /Task not found/,
  );
  await attachLocalLabelToTask(client, TASK_ID, "forbidden");
  assert.equal(db.getEntityRow("task_labels", [TASK_ID, "forbidden"]), null);
  assert.equal(
    db.getEntityRow("tasks", [TASK_ID])?.deletedAt,
    deletedAt.toISOString(),
  );
  await db.close();
});

test("project deletion emits the explicit dependent Delete footprint", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);
  const project = await createLocalProject(client, { name: "Cascade" });
  await createLocalTask(client, {
    id: TASK_ID,
    title: "Child",
    projectId: project.id,
    labelNames: ["urgent"],
  });
  const comment = await createLocalComment(client, {
    taskId: TASK_ID,
    text: "Remove me",
    userId: "user-1",
    author: null,
  });
  canonicalBatches.length = 0;

  await deleteLocalProject(client, project.id);

  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.listTasks(), []);
  assert.deepEqual(db.listCommentsForTask(TASK_ID), []);
  const footprint = canonicalBatches[0] ?? [];
  assert.equal(
    footprint.every((change) => change.op === "delete"),
    true,
  );
  assert.deepEqual(footprint.map((change) => change.entity).sort(), [
    "comments",
    "projects",
    "task_labels",
    "tasks",
  ]);
  assert.equal(
    footprint.some(
      (change) =>
        change.op === "delete" &&
        change.entity === "comments" &&
        change.key[0] === comment.id,
    ),
    true,
  );
  await db.close();
});

test("label rename emits old-key Deletes and new-key complete Puts", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);
  await createLocalTask(client, {
    id: TASK_ID,
    title: "Rename label",
    labelNames: ["old"],
  });
  canonicalBatches.length = 0;

  await renameLocalLabel(client, "old", "new");

  assert.deepEqual(
    db.listLabels().map((label) => label.name),
    ["new"],
  );
  assert.deepEqual(
    db.listTasks()[0]?.labels?.map((label) => label.name),
    ["new"],
  );
  assert.deepEqual(
    (canonicalBatches[0] ?? []).map((change) => [
      change.op,
      change.entity,
      change.op === "delete"
        ? change.key.join(":")
        : change.entity === "labels"
          ? change.row.name
          : change.entity === "task_labels"
            ? `${change.row.taskId}:${change.row.labelName}`
            : "",
    ]),
    [
      ["put", "labels", "new"],
      ["delete", "labels", "old"],
      ["put", "task_labels", `${TASK_ID}:new`],
      ["delete", "task_labels", `${TASK_ID}:old`],
    ],
  );
  await db.close();
});

test("one task update uses the exact cache row without scanning entity tables", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const selectedSql: string[] = [];
  const select = adapter.select.bind(adapter);
  adapter.select = async <T extends Record<string, unknown>>(
    sql: string,
    params = [],
  ): Promise<T[]> => {
    selectedSql.push(sql);
    return select<T>(sql, params);
  };
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client, canonicalBatches } = createQueuedClient(db);
  await createLocalTask(client, { id: TASK_ID, title: "Before" });
  const createdAt = db.getEntityRow("tasks", [TASK_ID])!.createdAt;
  selectedSql.length = 0;
  canonicalBatches.length = 0;

  await updateLocalTask(client, TASK_ID, { title: "After" });

  assert.equal(
    selectedSql.some((sql) =>
      /\bFROM\s+"?(tasks|projects|sections|labels|task_labels|comments)"?\b/i.test(
        sql,
      ),
    ),
    false,
  );
  const change = canonicalBatches[0]?.[0];
  assert.equal(change?.op, "put");
  assert.equal(change?.entity, "tasks");
  if (change?.op === "put" && change.entity === "tasks") {
    assert.equal(change.row.title, "After");
    assert.equal(change.row.createdAt, createdAt);
  }
  await db.close();
});

test("schedule fields survive queued sync writes and legacy tasks adopt a zone only on schedule edits", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  const dueDate = new Date("2026-09-23T01:00:00Z");
  const legacy = await createLocalTask(client, {
    title: "Legacy",
    dueDate,
    time: null,
    timezone: null,
  });
  await updateLocalTask(client, legacy.id, { title: "Renamed" });
  let stored = db.getEntityRow("tasks", [legacy.id])!;
  assert.equal(stored.timezone, null);
  assert.equal(stored.dueDate, dueDate.toISOString());

  const edited = taskScheduleFromPicker(
    new Date(2026, 8, 24, 9, 0),
    "Asia/Shanghai",
    "09:00",
  );
  await updateLocalTask(client, legacy.id, edited);
  stored = db.getEntityRow("tasks", [legacy.id])!;
  assert.equal(stored.time, "09:00");
  assert.equal(stored.timezone, "Asia/Shanghai");
  assert.equal(
    stored.dueDate,
    taskDueDate("2026-09-24", "09:00", "Asia/Shanghai").toISOString(),
  );
  const pending = await pendingChanges(db, adapter);
  assert.ok(
    pending.some(({ payloadJson }) =>
      payloadJson.includes('"timezone":"Asia/Shanghai"'),
    ),
  );
  await updateLocalTask(client, legacy.id, { dueDate: null });
  assert.equal(db.getEntityRow("tasks", [legacy.id])!.time, null);
  await adapter.close();
});

test("schedule updates without a timezone automatically use the device timezone", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const { client } = createQueuedClient(db);
  const dueDate = new Date("2026-09-23T21:15:00Z");
  const task = await createLocalTask(client, {
    title: "Scheduled elsewhere",
    dueDate,
    time: "09:15",
    timezone: "Pacific/Auckland",
  });
  await updateLocalTask(client, task.id, { title: "Renamed" });
  assert.equal(
    db.getEntityRow("tasks", [task.id])!.timezone,
    "Pacific/Auckland",
  );
  assert.equal(
    db.getEntityRow("tasks", [task.id])!.dueDate,
    dueDate.toISOString(),
  );

  await updateLocalTask(client, task.id, { time: "10:30" });
  const expected = new Date(dueDate);
  expected.setHours(10, 30, 0, 0);
  const stored = db.getEntityRow("tasks", [task.id])!;
  assert.equal(stored.timezone, deviceTimezone());
  assert.equal(stored.time, "10:30");
  assert.equal(stored.dueDate, expected.toISOString());

  const midnight = new Date(2026, 8, 25);
  await updateLocalTask(client, task.id, { dueDate: midnight, time: "00:00" });
  assert.equal(db.getEntityRow("tasks", [task.id])!.timezone, deviceTimezone());
  assert.equal(db.getEntityRow("tasks", [task.id])!.time, "00:00");
  assert.equal(
    db.getEntityRow("tasks", [task.id])!.dueDate,
    midnight.toISOString(),
  );
  await adapter.close();
});
