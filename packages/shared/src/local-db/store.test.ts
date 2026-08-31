import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CanonicalEntityChange,
  LabelSyncRow,
  ProjectSyncRow,
  TaskSyncRow,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createSqliteLocalDb, LOCAL_DB_SCHEMA_VERSION } from "./store.ts";
import type { LocalDb } from "./types.ts";

const NOW = "2026-07-13T00:00:00.000Z";
const PROJECT_1 = "11111111-1111-4111-8111-111111111111";
const PROJECT_2 = "22222222-2222-4222-8222-222222222222";
const TASK_1 = "44444444-4444-4444-8444-444444444444";
const GENERATION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GENERATION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function projectRow(id: string, name = id): ProjectSyncRow {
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
    trigger: null,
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

async function publishBootstrap(
  db: LocalDb,
  head: number,
  changes: readonly CanonicalEntityChange[] = [],
  generation = GENERATION_A,
): Promise<void> {
  if (!db.isBootstrapRequired()) {
    assert.equal(
      await db.restartBootstrap({
        expectedWatermark: db.getWatermark(),
        expectedGeneration: db.getGeneration(),
      }),
      "applied",
    );
  }
  assert.equal(db.getBootstrapWatermark(), null);
  if (changes.length > head) {
    throw new Error("Bootstrap test rows exceed head");
  }
  const firstSeq = head - changes.length + 1;
  const first = await db.applyBootstrapPullPage({
    expectedWatermark: 0,
    generation,
    nextSince: head,
    changes: changes.map((change, index) => ({
      seq: firstSeq + index,
      change,
    })),
  });
  if (head === 0 && changes.length === 0) {
    assert.equal(first, "published");
    return;
  }
  assert.equal(first, "staged");
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: head,
      generation,
      nextSince: head,
      changes: [],
    }),
    "published",
  );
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

  assert.equal(db.getSchemaVersion(), LOCAL_DB_SCHEMA_VERSION);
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

test("destructively resets an outdated projection schema", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const initial = createSqliteLocalDb({ adapter });
  await initial.restore();
  await publishBootstrap(initial, 7);
  await adapter.execRaw("ALTER TABLE tasks ADD COLUMN intermediate_only TEXT");

  const reopened = createSqliteLocalDb({ adapter });
  await reopened.restore();

  assert.equal(reopened.getSchemaVersion(), LOCAL_DB_SCHEMA_VERSION);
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

test("unload clears in-memory account data without deleting its SQLite replica", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges(
    [
      {
        op: "put",
        entity: "projects",
        row: projectRow(PROJECT_1, "Persisted"),
      },
    ],
    NOW,
  );
  const revision = db.getRevision();

  await db.unload();

  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.getPendingChanges(), []);
  assert.equal(db.getWatermark(), 0);
  assert.equal(db.getGeneration(), null);
  assert.equal(db.getRevision(), revision + 1);

  await db.restore();
  assert.equal(db.listProjects()[0]?.name, "Persisted");
  assert.equal(db.getPendingChanges().length, 1);
  await db.close();
});

test("a failed adapter close still makes the unloaded account invisible", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges(
    [
      {
        op: "put",
        entity: "projects",
        row: projectRow(PROJECT_1, "Account A"),
      },
    ],
    NOW,
  );
  const revision = db.getRevision();
  const close = adapter.close.bind(adapter);
  adapter.close = async () => {
    throw new Error("injected close failure");
  };

  await assert.rejects(() => db.unload(), /injected close failure/);

  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.getPendingChanges(), []);
  assert.equal(db.getEntityRow("projects", [PROJECT_1]), null);
  assert.equal(db.getWatermark(), 0);
  assert.equal(db.getGeneration(), null);
  assert.equal(db.isBootstrapRequired(), true);
  assert.equal(db.getRevision(), revision + 1);

  adapter.close = close;
  await db.close();
});

test("atomically enqueues complete entity rows with their local projection", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  const first = await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "One") }],
    NOW,
  );
  const second = await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_2, "Two") }],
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

  const [replacement] = await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Latest") }],
    "2026-07-13T00:00:01.000Z",
  );
  assert.ok(replacement!.seq > first[0]!.seq);
  assert.deepEqual(
    db.getPendingChanges().map((row) => row.change.entity),
    ["projects", "projects"],
  );
  assert.equal(db.listProjects()[0]?.name, "Latest");

  await assert.rejects(
    () =>
      db.enqueueLocalChanges([
        { op: "put", entity: "projects", row: projectRow(PROJECT_1, "A") },
        { op: "put", entity: "projects", row: projectRow(PROJECT_1, "B") },
      ]),
    /unique entity keys/,
  );
  assert.equal(db.listProjects()[0]?.name, "Latest");
  const restored = createSqliteLocalDb({ adapter });
  await restored.restore();
  assert.equal(restored.getPendingChanges().length, 2);
  await restored.close();
});

test("canonical row lists and queued facts are stable by encoded entity key", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();

  const queued = await db.enqueueLocalChanges([
    { op: "put", entity: "projects", row: projectRow(PROJECT_2, "Two") },
    { op: "put", entity: "projects", row: projectRow(PROJECT_1, "One") },
  ]);

  assert.deepEqual(
    queued.map((pending) =>
      pending.change.op === "put" && pending.change.entity === "projects"
        ? pending.change.row.id
        : null,
    ),
    [PROJECT_1, PROJECT_2],
  );
  assert.deepEqual(
    db.listEntityRows("projects").map((row) => row.id),
    [PROJECT_1, PROJECT_2],
  );
  await db.close();
});

test("an oversized local fact transaction writes neither projection nor outbox", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const commentId = "33333333-3333-4333-8333-333333333333";

  await assert.rejects(
    () =>
      db.enqueueLocalChanges([
        {
          op: "put",
          entity: "comments",
          row: {
            id: commentId,
            taskId: TASK_1,
            userId: PROJECT_1,
            agentTaskId: null,
            text: "x".repeat(1_000_000),
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      ]),
    /exceeds the Push size limit/,
  );
  assert.equal(db.getEntityRow("comments", [commentId]), null);
  assert.deepEqual(db.getPendingChanges(), []);
  await db.close();
});

test("suppresses writes identical to the current replica state", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await publishBootstrap(db, 1, [
    { op: "put", entity: "projects", row: projectRow(PROJECT_1, "Synced") },
  ]);

  // Identical to the pulled server state: nothing to sync.
  assert.deepEqual(
    await db.enqueueLocalChanges(
      [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Synced") }],
      NOW,
    ),
    [],
  );
  // Deleting a row the replica does not have is equally a no-op.
  assert.deepEqual(
    await db.enqueueLocalChanges(
      [{ op: "delete", entity: "projects", key: [PROJECT_2] }],
      NOW,
    ),
    [],
  );
  assert.deepEqual(db.getPendingChanges(), []);

  // A real change enqueues; repeating it verbatim keeps the pending op's
  // seq stable so an in-flight push settle still matches its capture.
  const [pending] = await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Edited") }],
    NOW,
  );
  assert.ok(pending);
  assert.deepEqual(
    await db.enqueueLocalChanges(
      [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Edited") }],
      NOW,
    ),
    [],
  );
  assert.equal(db.getPendingChanges().length, 1);
  assert.equal(db.getPendingChanges()[0]?.seq, pending!.seq);
  assert.equal(await db.settlePushAttempt([pending!]), "applied");
  assert.deepEqual(db.getPendingChanges(), []);
  await db.close();
});

test("settles only an exact immutable Push capture", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await publishBootstrap(db, 0);
  assert.equal(db.isBootstrapRequired(), false);
  const [first] = await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "First") }],
    NOW,
  );
  assert.ok(first);
  const [pending] = await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Latest") }],
    NOW,
  );
  assert.ok(pending);

  assert.equal(await db.settlePushAttempt([first]), "stale");
  assert.equal(db.getPendingChanges().length, 1);
  assert.equal(db.isBootstrapRequired(), false);

  assert.equal(await db.settlePushAttempt([pending]), "applied");
  assert.deepEqual(db.getPendingChanges(), []);
  assert.equal(db.isBootstrapRequired(), false);
  assert.equal(db.listProjects()[0]?.name, "Latest");
  await db.close();
});

test("applies a gap-tolerant Pull page atomically in dependency phases", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await publishBootstrap(db, 0);

  const result = await db.applyPullPage({
    expectedWatermark: 0,
    generation: GENERATION_A,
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
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Local") }],
    NOW,
  );
  assert.equal(
    await db.applyPullPage({
      expectedWatermark: 10,
      generation: GENERATION_A,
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

test("ordinary Pull updates exact cache entries without reloading entity tables", async () => {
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
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await publishBootstrap(db, 0);
  selectedSql.length = 0;

  assert.equal(
    await db.applyPullPage({
      expectedWatermark: 0,
      generation: GENERATION_A,
      nextSince: 1,
      changes: [
        {
          seq: 1,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow(PROJECT_1, "Pulled"),
          },
        },
      ],
    }),
    "applied",
  );

  assert.equal(db.getEntityRow("projects", [PROJECT_1])?.name, "Pulled");
  assert.equal(
    selectedSql.some((sql) =>
      /\bFROM\s+"?(projects|sections|tasks|labels|task_labels|comments)"?\b/i.test(
        sql,
      ),
    ),
    false,
  );
  await db.close();
});

test("a full-row soft-delete Put clears nullable state without deleting the row", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await publishBootstrap(db, 1, [
    {
      op: "put",
      entity: "projects",
      row: { ...projectRow(PROJECT_1, "Soft delete"), description: "stale" },
    },
  ]);

  assert.equal(
    await db.applyPullPage({
      expectedWatermark: 1,
      generation: GENERATION_A,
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
  assert.deepEqual(
    { ...stored[0] },
    {
      id: PROJECT_1,
      description: null,
      deleted_at: NOW,
    },
  );
  await db.close();
});

test("domain lists hide soft-deleted projects and labels while canonical rows remain", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await db.enqueueLocalChanges([
    {
      op: "put",
      entity: "projects",
      row: {
        ...projectRow(PROJECT_1, "Hidden project"),
        status: "delete",
        deletedAt: NOW,
      },
    },
    {
      op: "put",
      entity: "tasks",
      row: taskRow(TASK_1, PROJECT_1),
    },
    {
      op: "put",
      entity: "labels",
      row: { ...labelRow("hidden"), deletedAt: NOW },
    },
    {
      op: "put",
      entity: "task_labels",
      row: { taskId: TASK_1, labelName: "hidden" },
    },
  ]);

  assert.deepEqual(db.listProjects(), []);
  assert.deepEqual(db.listLabels(), []);
  assert.deepEqual(db.listTasks()[0]?.labels, []);
  assert.equal(db.getEntityRow("projects", [PROJECT_1])?.status, "delete");
  assert.equal(db.getEntityRow("labels", ["hidden"])?.deletedAt, NOW);
  await db.close();
});

test("Pull-staged bootstrap replacement treats absence as authoritative", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await publishBootstrap(db, 3, [
    {
      op: "put",
      entity: "projects",
      row: projectRow(PROJECT_1, "Old"),
    },
  ]);

  await publishBootstrap(
    db,
    42,
    [
      {
        op: "put",
        entity: "projects",
        row: projectRow(PROJECT_2, "New"),
      },
    ],
    GENERATION_B,
  );
  assert.equal(db.getWatermark(), 42);
  assert.equal(db.isBootstrapRequired(), false);
  assert.deepEqual(
    db.listProjects().map((project) => project.id),
    [PROJECT_2],
  );
  await db.close();
});

test("staged bootstrap pages survive restore without changing the live projection", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await publishBootstrap(db, 3, [
    {
      op: "put",
      entity: "projects",
      row: projectRow(PROJECT_1, "Live"),
    },
  ]);
  assert.equal(
    await db.restartBootstrap({
      expectedWatermark: 3,
      expectedGeneration: GENERATION_A,
    }),
    "applied",
  );
  const revision = db.getRevision();

  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_B,
      nextSince: 8,
      changes: [
        {
          seq: 8,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow(PROJECT_2, "Staged"),
          },
        },
      ],
    }),
    "staged",
  );
  assert.equal(db.getRevision(), revision);
  assert.equal(db.getWatermark(), 3);
  assert.equal(db.getGeneration(), GENERATION_A);
  assert.equal(db.getBootstrapWatermark(), 8);
  assert.equal(db.getBootstrapGeneration(), GENERATION_B);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: PROJECT_1, name: "Live" }],
  );

  const restored = createSqliteLocalDb({ adapter });
  await restored.restore();
  assert.equal(restored.getWatermark(), 3);
  assert.equal(restored.getGeneration(), GENERATION_A);
  assert.equal(restored.getBootstrapWatermark(), 8);
  assert.equal(restored.getBootstrapGeneration(), GENERATION_B);
  assert.deepEqual(
    restored.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: PROJECT_1, name: "Live" }],
  );
  assert.equal(
    await restored.applyBootstrapPullPage({
      expectedWatermark: 8,
      generation: GENERATION_B,
      nextSince: 8,
      changes: [],
    }),
    "published",
  );
  assert.equal(restored.getWatermark(), 8);
  assert.equal(restored.getGeneration(), GENERATION_B);
  assert.equal(restored.getBootstrapWatermark(), null);
  assert.equal(restored.getBootstrapGeneration(), null);
  assert.deepEqual(
    restored.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: PROJECT_2, name: "Staged" }],
  );
  await restored.close();
});

test("a failed final bootstrap publish rolls back live data, staging, and watermarks", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await publishBootstrap(db, 3, [
    {
      op: "put",
      entity: "projects",
      row: projectRow(PROJECT_1, "Live"),
    },
  ]);
  assert.equal(
    await db.restartBootstrap({
      expectedWatermark: 3,
      expectedGeneration: GENERATION_A,
    }),
    "applied",
  );
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_B,
      nextSince: 8,
      changes: [
        {
          seq: 8,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow(PROJECT_2, "Staged"),
          },
        },
      ],
    }),
    "staged",
  );

  const exec = adapter.exec.bind(adapter);
  let failFinalPublish = true;
  adapter.exec = async (statements) => {
    const publishIndex = statements.findIndex((statement) =>
      statement.sql.startsWith('INSERT INTO "projects"'),
    );
    if (failFinalPublish && publishIndex >= 0) {
      await exec(statements.slice(0, publishIndex));
      throw new Error("injected final publish failure");
    }
    await exec(statements);
  };

  await assert.rejects(
    () =>
      db.applyBootstrapPullPage({
        expectedWatermark: 8,
        generation: GENERATION_B,
        nextSince: 8,
        changes: [],
      }),
    /injected final publish failure/,
  );
  assert.equal(db.getWatermark(), 3);
  assert.equal(db.getGeneration(), GENERATION_A);
  assert.equal(db.getBootstrapWatermark(), 8);
  assert.equal(db.getBootstrapGeneration(), GENERATION_B);
  assert.equal(db.isBootstrapRequired(), true);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: PROJECT_1, name: "Live" }],
  );
  const staged = await adapter.select<{ id: string; name: string }>(
    "SELECT id, name FROM sync_bootstrap_projects",
  );
  assert.deepEqual(
    staged.map((row) => ({ ...row })),
    [{ id: PROJECT_2, name: "Staged" }],
  );

  failFinalPublish = false;
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 8,
      generation: GENERATION_B,
      nextSince: 8,
      changes: [],
    }),
    "published",
  );
  assert.equal(db.getWatermark(), 8);
  assert.equal(db.getGeneration(), GENERATION_B);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: PROJECT_2, name: "Staged" }],
  );
  await db.close();
});

test("pending local work prevents a staged bootstrap confirmation from publishing", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 0,
      generation: GENERATION_A,
      nextSince: 4,
      changes: [
        {
          seq: 4,
          change: {
            op: "put",
            entity: "projects",
            row: projectRow(PROJECT_1, "Remote"),
          },
        },
      ],
    }),
    "staged",
  );
  await db.enqueueLocalChanges([
    { op: "put", entity: "projects", row: projectRow(PROJECT_2, "Local") },
  ]);

  assert.equal(
    await db.applyBootstrapPullPage({
      expectedWatermark: 4,
      generation: GENERATION_A,
      nextSince: 4,
      changes: [],
    }),
    "stale",
  );
  assert.equal(db.getBootstrapWatermark(), 4);
  assert.equal(db.isBootstrapRequired(), true);
  assert.deepEqual(
    db.listProjects().map(({ id, name }) => ({ id, name })),
    [{ id: PROJECT_2, name: "Local" }],
  );
  await db.close();
});

test("list reads return cached identities until a write bumps the revision", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_1, "Stable") }],
    NOW,
  );

  const projects = db.listProjects();
  assert.equal(db.listProjects(), projects);
  assert.equal(db.listTasks(), db.listTasks());
  assert.equal(db.listSections(), db.listSections());
  assert.equal(db.listLabels(), db.listLabels());

  await db.enqueueLocalChanges(
    [{ op: "put", entity: "projects", row: projectRow(PROJECT_2, "Fresh") }],
    NOW,
  );
  const updated = db.listProjects();
  assert.notEqual(updated, projects);
  assert.equal(updated.length, 2);
  await db.close();
});
