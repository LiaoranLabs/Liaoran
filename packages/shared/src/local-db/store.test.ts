import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildClientSyncOp,
  buildSequencedSyncOp,
  GENESIS_SYNC_HASH,
} from "../sync/oplog.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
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
