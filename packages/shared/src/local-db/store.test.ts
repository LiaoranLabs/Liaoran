import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildClientSyncOp,
  buildSequencedSyncOp,
  GENESIS_SYNC_HASH,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import {
  buildInsertStatement,
  canonicalizeInsertStatement,
} from "./sql.ts";
import { createSqliteLocalDb } from "./store.ts";

test("sqlite local db stores entity rows, sync cursor, and pending ops in SQLite", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  await db.execute([
    {
      sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
      params: ["project-1", "SQLite Project", "active"],
    },
  ]);
  await db.setSyncCursor(
    7,
    "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  );
  const pending = await buildClientSyncOp({
    opId: "pending-1",
    clientId: "test",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: {
      statements: [
        {
          sql: "UPDATE projects SET name = ? WHERE id = ?",
          params: ["Queued", "project-1"],
        },
      ],
    },
    createdAt: "2026-06-28T00:00:00.000Z",
  });
  await db.addPendingOp(pending);

  const restored = createSqliteLocalDb({ adapter });
  await restored.restore();

  assert.equal(restored.listProjects()[0]?.name, "SQLite Project");
  assert.equal(restored.getWatermark(), 7);
  assert.equal(
    restored.getHeadHash(),
    "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  );
  assert.equal(restored.getPendingOps()[0]?.opId, "pending-1");

  await restored.close();
});

test("sqlite local db applies sequenced SQL through the adapter without parsing SQL", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  const op = await buildSequencedSyncOp({
    seq: 1,
    parentHash: GENESIS_SYNC_HASH,
    applied: true,
    op: await buildClientSyncOp({
      opId: "remote-1",
      clientId: "remote",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      payload: {
        statements: [
          {
            sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
            params: ["section-1", "project-1", "Inbox", 10],
          },
        ],
      },
      createdAt: "2026-06-28T00:00:00.000Z",
    }),
  });

  await db.applySequencedOp(op);

  assert.deepEqual(
    db.listSections().map((section) => ({
      id: section.id,
      projectId: section.projectId,
      title: section.title,
      orderNum: section.orderNum,
    })),
    [
      {
        id: "section-1",
        projectId: "project-1",
        title: "Inbox",
        orderNum: 10,
      },
    ],
  );

  await db.close();
});

test("sqlite local db applies canonicalized label inserts and task label links idempotently", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();

  // Mirrors the sync-runtime execution boundary: generated inserts are
  // plain and get canonicalized into upserts right before local apply.
  await db.execute(
    [
      buildInsertStatement("tasks", {
        id: "task-label-target",
        title: "Label target",
        status: "inbox",
        kind: "user",
      }),
      buildInsertStatement("labels", {
        name: "local-label",
        kind: "label",
        color: "red",
      }),
      buildInsertStatement("task_labels", {
        taskId: "task-label-target",
        labelName: "local-label",
      }),
    ].map(canonicalizeInsertStatement),
  );

  await db.execute(
    [
      buildInsertStatement("labels", {
        name: "local-label",
        kind: "label",
        color: "blue",
      }),
      buildInsertStatement("task_labels", {
        taskId: "task-label-target",
        labelName: "local-label",
      }),
    ].map(canonicalizeInsertStatement),
  );

  assert.deepEqual(
    db.listLabels().map((label) => ({
      name: label.name,
      color: label.color,
    })),
    [{ name: "local-label", color: "blue" }],
  );
  assert.deepEqual(
    db.listTasks()[0]?.labels?.map((label) => label.name),
    ["local-label"],
  );

  await db.close();
});

test("sqlite local db labels are global rows without project scope", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  const columns = await adapter.select<{ name: string }>(
    "PRAGMA table_info(labels)",
  );

  assert.equal(
    columns.some((column) => column.name === "project_id"),
    false,
  );

  await db.close();
});

test("sqlite local db exposes task label links even when the label row is missing", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();

  await db.execute([
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: ["task-orphan-label", "Orphan label", "inbox", "user"],
    },
    {
      sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?)",
      params: ["task-orphan-label", "c"],
    },
    {
      sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?)",
      params: ["task-orphan-label", "@missing-context"],
    },
  ]);

  assert.deepEqual(
    db.listTasks()[0]?.labels?.map((label) => ({
      name: label.name,
      kind: label.kind,
      color: label.color,
    })),
    [
      { name: "c", kind: "label", color: null },
      { name: "@missing-context", kind: "context", color: null },
    ],
  );

  await db.close();
});

test("sqlite local db still rejects duplicate task inserts", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();

  await db.execute([
    {
      sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
      params: ["duplicate-task", "Original", "inbox", "user"],
    },
  ]);

  await assert.rejects(
    () =>
      db.execute([
        {
          sql: "INSERT INTO tasks (id, title, status, kind) VALUES (?, ?, ?, ?)",
          params: ["duplicate-task", "Duplicate", "inbox", "user"],
        },
      ]),
    /constraint|primary|unique/i,
  );

  assert.equal(db.listTasks()[0]?.title, "Original");

  await db.close();
});

test("sqlite local db serializes concurrent writes on one adapter", async () => {
  const base = createNodeSqliteTestAdapter();
  let activeTransaction = false;
  const adapter = {
    ...base,
    async transaction<T>(run: () => Promise<T>) {
      if (activeTransaction) {
        throw new Error("overlapping transaction");
      }
      activeTransaction = true;
      try {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return await base.transaction(run);
      } finally {
        activeTransaction = false;
      }
    },
  };
  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  await Promise.all([
    db.execute([
      {
        sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
        params: ["project-a", "A", "active"],
      },
    ]),
    db.execute([
      {
        sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
        params: ["project-b", "B", "active"],
      },
    ]),
  ]);

  assert.deepEqual(
    db.listProjects().map((project) => project.id).sort(),
    ["project-a", "project-b"],
  );

  await db.close();
});

test("sqlite local db resets stale schema versions before restoring data", async () => {
  const adapter = createNodeSqliteTestAdapter();
  await adapter.open();
  await adapter.execRaw(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'inbox',
      kind TEXT NOT NULL DEFAULT 'user',
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE local_sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE local_pending_ops (
      op_id TEXT PRIMARY KEY,
      op_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO tasks (id, title, status, kind, created_at, updated_at)
      VALUES ('stale-task', 'Stale task', 'inbox', 'user', '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');
    INSERT INTO local_sync_meta (key, value) VALUES ('schema_version', '2');
    INSERT INTO local_sync_meta (key, value) VALUES ('watermark', '5');
    INSERT INTO local_sync_meta (key, value) VALUES ('head_hash', 'sha256:3333333333333333333333333333333333333333333333333333333333333333');
    INSERT INTO local_pending_ops (op_id, op_json, created_at)
      VALUES ('pending-stale', '{}', '2026-06-28T00:00:00.000Z');
  `);

  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  assert.equal(db.getWatermark(), 0);
  assert.equal(db.getHeadHash(), GENESIS_SYNC_HASH);
  assert.deepEqual(db.getPendingOps(), []);
  assert.deepEqual(db.listTasks(), []);

  await db.execute([
    {
      sql: "INSERT INTO tasks (id, title, status, kind, time_estimate) VALUES (?, ?, ?, ?, ?)",
      params: ["task-current", "Current schema", "inbox", "user", "15m"],
    },
  ]);
  assert.equal(db.listTasks()[0]?.id, "task-current");

  await db.close();
});

test("sqlite local db keeps tables stamped with a newer schema version", async () => {
  const adapter = createNodeSqliteTestAdapter();
  await adapter.open();
  // A server-forced bootstrap on an older app build leaves the tables at the
  // dump's (newer) version — reopening with this build must not drop them.
  await adapter.execRaw(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'inbox',
      kind TEXT NOT NULL DEFAULT 'user',
      future_column TEXT,
      project_id TEXT,
      section_id TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE local_sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO tasks (id, title, status, kind, created_at, updated_at)
      VALUES ('newer-task', 'Newer schema task', 'inbox', 'user', '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');
    INSERT INTO local_sync_meta (key, value) VALUES ('schema_version', '7');
    INSERT INTO local_sync_meta (key, value) VALUES ('watermark', '5');
    INSERT INTO local_sync_meta (key, value) VALUES ('head_hash', 'sha256:3333333333333333333333333333333333333333333333333333333333333333');
  `);

  const db = createSqliteLocalDb({ adapter });
  await db.restore();

  assert.equal(db.getSchemaVersion(), "7");
  assert.equal(db.getWatermark(), 5);
  assert.equal(db.listTasks()[0]?.id, "newer-task");

  await db.close();
});

test("sqlite local db stamps a newer dump schema version and keeps it across restore", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createSqliteLocalDb({ adapter });
  await db.restore();
  assert.equal(db.getSchemaVersion(), "6");

  const baselineHash =
    "sha256:4444444444444444444444444444444444444444444444444444444444444444";
  await db.importSqlDump(
    [
      "CREATE TABLE `projects` (`id` TEXT PRIMARY KEY, `name` TEXT NOT NULL, `status` TEXT NOT NULL, `created_at` TEXT, `updated_at` TEXT);",
      "INSERT INTO `projects` (`id`, `name`, `status`, `created_at`, `updated_at`) VALUES ('project-7', 'Newer Dump', 'active', '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
    ].join("\n"),
    { watermark: 3, headHash: baselineHash, schemaVersion: "7" },
  );
  assert.equal(db.getSchemaVersion(), "7");

  const restored = createSqliteLocalDb({ adapter });
  await restored.restore();
  assert.equal(restored.getSchemaVersion(), "7");
  assert.equal(restored.listProjects()[0]?.id, "project-7");
  await restored.close();
});

test("sqlite local db ignores an older dump schema version", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();

  await db.importSqlDump(
    [
      "CREATE TABLE `projects` (`id` TEXT PRIMARY KEY, `name` TEXT NOT NULL, `status` TEXT NOT NULL, `created_at` TEXT, `updated_at` TEXT);",
      "INSERT INTO `projects` (`id`, `name`, `status`, `created_at`, `updated_at`) VALUES ('project-3', 'Older Dump', 'active', '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
    ].join("\n"),
    {
      watermark: 3,
      headHash:
        "sha256:5555555555555555555555555555555555555555555555555555555555555555",
      schemaVersion: "3",
    },
  );

  assert.equal(db.getSchemaVersion(), "6");
  await db.close();
});

test("sqlite local db imports a SQLite dump and tails later sequenced ops", async () => {
  const db = createSqliteLocalDb({ adapter: createNodeSqliteTestAdapter() });
  await db.restore();
  await db.execute([
    {
      sql: "INSERT INTO projects (id, name, status) VALUES (?, ?, ?)",
      params: ["stale-project", "Stale", "active"],
    },
  ]);

  const baselineHash =
    "sha256:2222222222222222222222222222222222222222222222222222222222222222";
  await db.importSqlDump(
    [
      "CREATE TABLE `projects` (`id` TEXT PRIMARY KEY, `name` TEXT NOT NULL, `status` TEXT NOT NULL, `created_at` TEXT, `updated_at` TEXT);",
      "INSERT INTO `projects` (`id`, `name`, `status`, `created_at`, `updated_at`) VALUES ('project-1', 'Dump Project', 'active', '2026-06-28T00:00:00.000Z', '2026-06-28T00:00:00.000Z');",
    ].join("\n"),
    { watermark: 3, headHash: baselineHash },
  );

  assert.deepEqual(
    db.listProjects().map((project) => project.id),
    ["project-1"],
  );
  assert.equal(db.getWatermark(), 3);
  assert.equal(db.getHeadHash(), baselineHash);

  const op = await buildSequencedSyncOp({
    seq: 4,
    parentHash: baselineHash,
    applied: true,
    op: await buildClientSyncOp({
      opId: "remote-after-dump",
      clientId: "remote",
      entity: "sql",
      entityId: "user-db",
      kind: "exec",
      payload: {
        statements: [
          {
            sql: "INSERT INTO sections (id, project_id, title, order_num) VALUES (?, ?, ?, ?)",
            params: ["section-1", "project-1", "After Dump", 1],
          },
        ],
      },
      createdAt: "2026-06-28T00:00:01.000Z",
    }),
  });

  await db.applySequencedOp(op);

  assert.equal(db.listSections()[0]?.title, "After Dump");
  await db.close();
});
