import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  LabelSyncRow,
  ProjectSyncRow,
  TaskSyncRow,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb } from "./store.ts";

const NOW = "2026-07-13T00:00:00.000Z";
const PROJECT_1 = "11111111-1111-4111-8111-111111111111";
const PROJECT_2 = "22222222-2222-4222-8222-222222222222";
const TASK_1 = "44444444-4444-4444-8444-444444444444";

function projectRow(
  id: string,
  name = id,
): ProjectSyncRow {
  return {
    id,
    name,
    description: null,
    backgroundUrl: null,
    pmAgentId: null,
    archivedAt: null,
    status: "active",
    supportNotes: null,
    isSequential: null,
    isFocused: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function labelRow(name: string): LabelSyncRow {
  return {
    name,
    kind: "label",
    color: null,
    orderNum: null,
    rev: null,
    revBy: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function taskRow(id: string, projectId: string): TaskSyncRow {
  return {
    id,
    title: id,
    status: "inbox",
    kind: "user",
    description: null,
    priority: null,
    energyLevel: null,
    timeEstimate: null,
    isFocusedToday: null,
    dueDate: null,
    startDate: null,
    reviewAt: null,
    completedAt: null,
    recurrence: null,
    attachments: null,
    checklist: null,
    projectId,
    sectionId: null,
    parentTaskId: null,
    assigneeId: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    rev: null,
    revBy: null,
    archivedAt: null,
    deletedAt: null,
    purgedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function emptyBootstrapRows() {
  return {
    projects: [],
    sections: [],
    tasks: [],
    labels: [],
    task_labels: [],
    comments: [],
    notifications: [],
  };
}

test("destructively cuts over the old local_* layout without changing schema version", async () => {
  const adapter = createNodeSqliteTestAdapter();
  await adapter.open();
  await adapter.execRaw(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE local_sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE local_pending_ops (
      op_id TEXT PRIMARY KEY,
      op_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO projects (id, name) VALUES ('legacy', 'Legacy');
    INSERT INTO local_sync_meta (key, value) VALUES ('schema_version', '6');
    INSERT INTO local_pending_ops (op_id, op_json, created_at)
      VALUES ('old-op', '{}', '${NOW}');
  `);

  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  assert.equal(db.getSchemaVersion(), "6");
  assert.equal(db.getWatermark(), 0);
  assert.equal(db.isBootstrapRequired(), true);
  assert.deepEqual(db.getPendingChanges(), []);
  assert.deepEqual(db.listProjects(), []);
  const tableNames = await adapter.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const names = new Set(tableNames.map((row) => row.name));
  assert.equal(names.has("local_sync_meta"), false);
  assert.equal(names.has("local_pending_ops"), false);
  assert.equal(names.has("sync_meta"), true);
  assert.equal(names.has("sync_ops"), true);
  await db.close();
});

test("destructively resets an intermediate v6 projection schema", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const initial = createSqliteLocalDb({ adapter });
  await initial.restore();
  await initial.replaceFromBootstrap({
    expectedWatermark: 0,
    head: 7,
    rows: emptyBootstrapRows(),
  });
  await adapter.execRaw(
    "ALTER TABLE tasks ADD COLUMN intermediate_only TEXT",
  );

  const reopened = createSqliteLocalDb({ adapter });
  await reopened.restore();

  assert.equal(reopened.getSchemaVersion(), "6");
  assert.equal(reopened.getWatermark(), 0);
  assert.equal(reopened.isBootstrapRequired(), true);
  const taskColumns = await adapter.select<{ name: string }>(
    "PRAGMA table_info(tasks)",
  );
  assert.equal(
    taskColumns.some((column) => column.name === "intermediate_only"),
    false,
  );
  await reopened.close();
});

test("atomically enqueues complete entity rows with their local projection", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  const first = await db.enqueueLocalChanges(
    [
      {
        sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
        params: [PROJECT_1, "One", "active"],
      },
    ],
    NOW,
  );
  const second = await db.enqueueLocalChanges(
    [
      {
        sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
        params: [PROJECT_2, "Two", "active"],
      },
    ],
    NOW,
  );

  assert.ok(first[0]!.seq < second[0]!.seq);
  assert.deepEqual(
    db.getPendingChanges().map((row) => [row.change.op, row.change.entity]),
    [
      ["put", "projects"],
      ["put", "projects"],
    ],
  );
  assert.equal(db.getPendingChanges(1)[0]?.syncKey.includes(PROJECT_1), true);
  assert.deepEqual(
    db.listProjects().map((project) => project.id),
    [PROJECT_1, PROJECT_2],
  );
  const stored = await adapter.select<{
    sync_key: string;
    payload_json: string;
  }>("SELECT sync_key, payload_json FROM sync_ops ORDER BY seq");
  assert.equal(stored[0]?.sync_key.includes(PROJECT_1), true);
  assert.equal("opId" in JSON.parse(stored[0]!.payload_json), false);
  assert.equal(stored[0]?.payload_json.includes('"entity_state"'), true);

  await assert.rejects(() =>
    db.enqueueLocalChanges(
      [
        {
          sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
          params: [PROJECT_1, "Duplicate", "active"],
        },
      ],
      NOW,
    ),
  );
  assert.deepEqual(
    db.getPendingChanges().map((row) => row.change.entity),
    ["projects", "projects"],
  );
  assert.equal(db.listProjects()[0]?.name, "One");
  const restored = createSqliteLocalDb({ adapter });
  await restored.restore();
  assert.equal(restored.getPendingChanges().length, 2);
  await restored.close();
});

test("settles only an exact immutable Push capture", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  assert.equal(
    await db.replaceFromBootstrap({
      expectedWatermark: 0,
      head: 0,
      rows: emptyBootstrapRows(),
    }),
    "applied",
  );
  assert.equal(db.isBootstrapRequired(), false);
  const [first] = await db.enqueueLocalChanges(
    [
      {
        sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
        params: [PROJECT_1, "First", "active"],
      },
    ],
    NOW,
  );
  assert.ok(first);
  const [pending] = await db.enqueueLocalChanges(
    [
      {
        sql: "UPDATE projects SET name = ? WHERE id = ?",
        params: ["Latest", PROJECT_1],
      },
    ],
    NOW,
  );
  assert.ok(pending);

  assert.equal(
    await db.settlePushAttempt(
      [first],
    ),
    "stale",
  );
  assert.equal(db.getPendingChanges().length, 1);
  assert.equal(db.isBootstrapRequired(), false);

  assert.equal(
    await db.settlePushAttempt([pending]),
    "applied",
  );
  assert.deepEqual(db.getPendingChanges(), []);
  assert.equal(db.isBootstrapRequired(), false);
  assert.equal(db.listProjects()[0]?.name, "Latest");
  await db.close();
});

test("applies a gap-tolerant Pull page atomically in dependency phases", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await db.replaceFromBootstrap({
    expectedWatermark: 0,
    head: 0,
    rows: emptyBootstrapRows(),
  });

  const result = await db.applyPullPage({
    expectedWatermark: 0,
    nextSince: 10,
    changes: [
      {
        seq: 2,
        change: {
          op: "put",
          entity: "task_labels",
          row: { taskId: TASK_1, labelName: "urgent" },
        },
      },
      {
        seq: 4,
        change: { op: "put", entity: "labels", row: labelRow("urgent") },
      },
      {
        seq: 8,
        change: {
          op: "put",
          entity: "tasks",
          row: taskRow(TASK_1, PROJECT_1),
        },
      },
      {
        seq: 10,
        change: {
          op: "put",
          entity: "projects",
          row: projectRow(PROJECT_1, "Remote"),
        },
      },
    ],
  });

  assert.equal(result, "applied");
  assert.equal(db.getWatermark(), 10);
  assert.equal(db.listProjects()[0]?.name, "Remote");
  assert.deepEqual(
    db.listTasks()[0]?.labels?.map((label) => label.name),
    ["urgent"],
  );

  await db.enqueueLocalChanges(
    [
      {
        sql: "UPDATE projects SET name = ? WHERE id = ?",
        params: ["Local", PROJECT_1],
      },
    ],
    NOW,
  );
  assert.equal(
    await db.applyPullPage({
      expectedWatermark: 10,
      nextSince: 20,
      changes: [
        {
          seq: 20,
          change: { op: "delete", entity: "projects", key: [PROJECT_1] },
        },
      ],
    }),
    "stale",
  );
  assert.equal(db.getWatermark(), 10);
  assert.equal(db.listProjects().length, 1);
  await db.close();
});

test("a full-row soft-delete Put clears nullable state without deleting the row", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await db.replaceFromBootstrap({
    expectedWatermark: 0,
    head: 1,
    rows: {
      ...emptyBootstrapRows(),
      projects: [
        { ...projectRow(PROJECT_1, "Soft delete"), description: "stale" },
      ],
    },
  });

  assert.equal(
    await db.applyPullPage({
      expectedWatermark: 1,
      nextSince: 2,
      changes: [
        {
          seq: 2,
          change: {
            op: "put",
            entity: "projects",
            row: {
              ...projectRow(PROJECT_1, "Soft delete"),
              description: null,
              deletedAt: NOW,
            },
          },
        },
      ],
    }),
    "applied",
  );
  const stored = await adapter.select<{
    id: string;
    description: string | null;
    deleted_at: string | null;
  }>("SELECT id, description, deleted_at FROM projects WHERE id = ?", [
    PROJECT_1,
  ]);
  assert.deepEqual({ ...stored[0] }, {
    id: PROJECT_1,
    description: null,
    deleted_at: NOW,
  });
  await db.close();
});

test("typed bootstrap replacement treats absence as authoritative", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await db.replaceFromBootstrap({
    expectedWatermark: 0,
    head: 3,
    rows: {
      ...emptyBootstrapRows(),
      projects: [projectRow(PROJECT_1, "Old")],
    },
  });

  assert.equal(
    await db.replaceFromBootstrap({
      expectedWatermark: 3,
      head: 42,
      rows: {
        ...emptyBootstrapRows(),
        projects: [projectRow(PROJECT_2, "New")],
      },
    }),
    "applied",
  );
  assert.equal(db.getWatermark(), 42);
  assert.equal(db.isBootstrapRequired(), false);
  assert.deepEqual(
    db.listProjects().map((project) => project.id),
    [PROJECT_2],
  );
  await db.close();
});
