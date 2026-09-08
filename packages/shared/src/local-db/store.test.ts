import assert from "node:assert/strict";
import { test } from "node:test";
import type { Transaction } from "@liaoran/sync/core";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createLocalDb } from "./store.ts";
import { REPLICA_FORMAT_VERSION, SqliteSyncStorage } from "./sync-storage.ts";
import {
  getReplicaDocument,
  putReplicaDocument,
  readReplicaOutbox,
  readReplicaState,
} from "./storage-test-helper.ts";
import { toSyncModelRow } from "../sync/engine/protocol.ts";
import {
  projectRow,
  labelRow,
  snapshot,
  PROJECT_1,
  PROJECT_2,
  GENERATION_A,
  GENERATION_B,
  deferred,
} from "./sync-test-helpers.ts";
import type { CanonicalEntityChange } from "../sync/oplog.ts";

const put = (id = PROJECT_1, name = "Project"): CanonicalEntityChange => ({
  op: "put",
  entity: "projects",
  row: projectRow(id, name),
});
function transaction(id: string, group = "group"): Transaction {
  return {
    clientTxId: id,
    clientId: "client",
    modelName: "projects",
    modelId: PROJECT_1,
    action: "U",
    payload: { name: id },
    state: "queued",
    atomicGroupId: group,
    atomicGroupSize: 2,
  };
}
test("legacy caches are rebuilt even with pending edits, then current edits survive reopening", async () => {
  const adapter = createNodeSqliteTestAdapter();
  await adapter.open();
  await adapter.execRaw(
    `CREATE TABLE projects (id TEXT PRIMARY KEY);
     CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id));
     CREATE TABLE sync_ops (id TEXT);
     CREATE TABLE local_pending_ops (id TEXT);
     CREATE TABLE sync_bootstrap_tasks (id TEXT);
     CREATE VIEW "old\"\"view" AS SELECT id FROM tasks;
     CREATE TRIGGER old_insert AFTER INSERT ON tasks BEGIN INSERT INTO sync_ops VALUES (NEW.id); END;
     INSERT INTO projects VALUES ('old-project');
     INSERT INTO tasks VALUES ('old-task', 'old-project');
     INSERT INTO local_pending_ops VALUES ('old-edit')`,
  );
  const db = createLocalDb({ adapter });
  await db.restore();
  assert.deepEqual(
    await adapter.select(
      "SELECT name FROM sqlite_master WHERE name IN ('projects','tasks','sync_ops','local_pending_ops','sync_bootstrap_tasks','old_insert','old\"view')",
    ),
    [],
  );
  assert.equal(
    (await adapter.select("PRAGMA foreign_keys"))[0]?.foreign_keys,
    1,
  );
  assert.deepEqual(db.listProjects(), []);
  assert.equal(db.getWatermark(), 0);
  assert.equal(db.getGeneration(), null);
  assert.equal((await readReplicaOutbox(adapter)).length, 0);
  assert.equal(
    (await readReplicaState(adapter)).format_version,
    REPLICA_FORMAT_VERSION,
  );
  await db.enqueueLocalChanges([put(PROJECT_1, "New edit")]);
  const clientId = (await readReplicaState(adapter)).client_id;
  const transactions = await readReplicaOutbox(adapter);
  await db.close();
  await db.restore();
  assert.equal((await readReplicaState(adapter)).client_id, clientId);
  assert.deepEqual(await readReplicaOutbox(adapter), transactions);
  assert.equal(db.listProjects()[0]?.name, "New edit");
  await db.close();
});

test("a mismatched sync protocol rebuilds the replica and its outbox", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges([put()]);
  const clientId = (await readReplicaState(adapter)).client_id;
  await adapter.exec([
    {
      sql: "UPDATE replica_state SET protocol_version='old' WHERE singleton=1",
    },
  ]);
  await db.close();
  // A newly loaded app version creates a new SDK instance over the old file.
  const restarted = createLocalDb({ adapter });
  await restarted.restore();
  assert.notEqual((await readReplicaState(adapter)).client_id, clientId);
  assert.deepEqual(await readReplicaOutbox(adapter), []);
  assert.deepEqual(restarted.listProjects(), []);
  assert.equal((await readReplicaState(adapter)).bootstrap_complete, 0);
  await restarted.close();
});

test("failed cache reconstruction rolls back and restores foreign key enforcement", async () => {
  const adapter = createNodeSqliteTestAdapter();
  await adapter.open();
  await adapter.execRaw(
    "CREATE TABLE sync_ops (id TEXT); INSERT INTO sync_ops VALUES ('old-edit')",
  );
  const exec = adapter.exec.bind(adapter);
  adapter.exec = async (statements) => {
    if (
      statements.some(({ sql }) =>
        sql.startsWith("CREATE TABLE IF NOT EXISTS replica_"),
      )
    )
      throw new Error("disk full");
    await exec(statements);
  };
  const db = createLocalDb({ adapter });
  await assert.rejects(db.restore(), /disk full/);
  assert.deepEqual(
    (await adapter.select("SELECT id FROM sync_ops")).map(({ id }) => id),
    ["old-edit"],
  );
  assert.equal(
    (await adapter.select("PRAGMA foreign_keys"))[0]?.foreign_keys,
    1,
  );
  adapter.exec = exec;
  await db.restore();
  assert.deepEqual(
    await adapter.select(
      "SELECT name FROM sqlite_master WHERE name='sync_ops'",
    ),
    [],
  );
  await db.close();
});
test("actual SDK restores offline multi-model atomic groups without writing optimistic base", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges([
    put(),
    { op: "put", entity: "labels", row: labelRow("offline") },
  ]);
  const txs = await readReplicaOutbox(adapter);
  assert.equal(txs.length, 2);
  assert.equal(txs[0]?.atomicGroupId, txs[1]?.atomicGroupId);
  assert.equal(txs[0]?.atomicGroupSize, 2);
  assert.equal(
    (await adapter.select("SELECT * FROM replica_documents")).length,
    0,
  );
  assert.equal(db.listProjects()[0]?.name, "Project");
  assert.equal(db.listLabels()[0]?.name, "offline");
  const clientId = (await readReplicaState(adapter)).client_id;
  await db.close();
  const restarted = createLocalDb({ adapter });
  await restarted.restore();
  assert.equal((await readReplicaState(adapter)).client_id, clientId);
  assert.deepEqual(
    (await readReplicaOutbox(adapter)).map((tx) => tx.clientTxId),
    txs.map((tx) => tx.clientTxId),
  );
  assert.equal(restarted.listProjects()[0]?.name, "Project");
  assert.equal(restarted.listLabels()[0]?.name, "offline");
  await restarted.close();
});
test("failed atomic outbox insert publishes no partial optimistic changes", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const exec = adapter.exec.bind(adapter);
  adapter.exec = async (statements) => {
    if (
      statements.some((row) => row.sql.includes("INSERT INTO replica_batches"))
    ) {
      await exec(statements.slice(0, 1));
      throw new Error("disk full");
    }
    await exec(statements);
  };
  await assert.rejects(
    db.enqueueLocalChanges([put(), put(PROJECT_2, "Second")]),
    /disk full/,
  );
  assert.equal((await readReplicaOutbox(adapter)).length, 0);
  assert.deepEqual(db.listProjects(), []);
  await db.close();
});

test("oversized offline edits reject the complete action before changing the outbox or projection", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  t.after(() => db.close());
  await db.restore();
  await db.enqueueLocalChanges([put(PROJECT_1, "Keep")]);
  const queued = await readReplicaOutbox(adapter);
  const stored = await adapter.select("SELECT * FROM replica_batches");
  const row = db.getEntityRow("projects", [PROJECT_1])!;
  await assert.rejects(
    db.enqueueLocalChanges([
      { op: "put", entity: "labels", row: labelRow("new-label") },
      {
        op: "put",
        entity: "projects",
        row: { ...row, description: "📁".repeat(250_000) },
      },
    ]),
    /1000000-byte request limit/,
  );
  assert.deepEqual(await readReplicaOutbox(adapter), queued);
  assert.deepEqual(
    await adapter.select("SELECT * FROM replica_batches"),
    stored,
  );
  assert.deepEqual(db.getEntityRow("projects", [PROJECT_1]), row);
  assert.deepEqual(db.listLabels(), []);
  // Rejected creates must also release their reservation for a later valid action.
  await db.enqueueLocalChanges([
    { op: "put", entity: "labels", row: labelRow("new-label") },
  ]);
  assert.equal((await readReplicaOutbox(adapter)).at(-1)?.action, "I");
  await db.close();
  await db.restore();
  assert.equal(db.listProjects()[0]?.description, null);
  assert.equal(db.listLabels()[0]?.name, "new-label");
});

test("too many offline mutations reject without persisting any part of the action", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  t.after(() => db.close());
  await db.restore();
  const changes: CanonicalEntityChange[] = Array.from(
    { length: 10_001 },
    (_, index) => ({
      op: "delete",
      entity: "labels",
      key: ["label-" + index],
    }),
  );
  await assert.rejects(
    db.enqueueLocalChanges(changes),
    /between 1 and 10000 transactions/,
  );
  assert.deepEqual(await readReplicaOutbox(adapter), []);
  assert.deepEqual(await adapter.select("SELECT * FROM replica_batches"), []);
  assert.deepEqual(db.listLabels(), []);
});

test("concurrent known-row changes retain independent field intent", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges([put()]);
  const row = db.getEntityRow("projects", [PROJECT_1])!;
  await Promise.all([
    db.enqueueLocalChanges([
      { op: "put", entity: "projects", row: { ...row, name: "Title" } },
    ]),
    db.enqueueLocalChanges([
      {
        op: "put",
        entity: "projects",
        row: { ...row, description: "Description" },
      },
    ]),
  ]);
  assert.equal(db.listProjects()[0]?.name, "Title");
  assert.equal(db.listProjects()[0]?.description, "Description");
  assert.deepEqual((await readReplicaOutbox(adapter)).at(-1)?.payload, {
    description: "Description",
  });
  await db.close();
});
test("concurrent creates of the same row classify subsequent intent as an SDK update", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  await Promise.all([
    db.enqueueLocalChanges([put()]),
    db.enqueueLocalChanges([put(PROJECT_1, "Latest")]),
  ]);
  assert.deepEqual(
    (await readReplicaOutbox(adapter)).map((tx) => tx.action),
    ["I", "U"],
  );
  assert.equal(db.listProjects()[0]?.name, "Latest");
  await db.close();
});

test("ordered same-key edits stay in one SDK group and restore their final value", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const created = await db.enqueueLocalChanges([
    put(PROJECT_1, "A"),
    put(PROJECT_1, "B"),
  ]);
  assert.deepEqual(
    created.map((change) =>
      change.op === "put" && change.entity === "projects"
        ? change.row.name
        : null,
    ),
    ["A", "B"],
  );
  assert.deepEqual(
    (await readReplicaOutbox(adapter)).map((tx) => tx.action),
    ["I", "U"],
  );
  assert.equal(db.listProjects()[0]?.name, "B");
  const updated = await db.enqueueLocalChanges([
    put(PROJECT_1, "B"),
    put(PROJECT_1, "C"),
    put(PROJECT_1, "B"),
  ]);
  assert.deepEqual(
    updated.map((change) =>
      change.op === "put" && change.entity === "projects"
        ? change.row.name
        : null,
    ),
    ["C", "B"],
  );
  const transactions = await readReplicaOutbox(adapter);
  assert.deepEqual(
    transactions.slice(-2).map((tx) => tx.payload),
    [{ name: "C" }, { name: "B" }],
  );
  assert.equal(
    transactions.at(-1)?.atomicGroupId,
    transactions.at(-2)?.atomicGroupId,
  );
  await db.close();
  const restored = createLocalDb({ adapter });
  await restored.restore();
  assert.equal(restored.listProjects()[0]?.name, "B");
  await restored.close();
});
test("many title edits do not duplicate a large description into outbox history", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  const row = {
    ...projectRow(PROJECT_1),
    description: "x".repeat(900_000),
  };
  await db.enqueueLocalChanges([{ op: "put", entity: "projects", row }]);
  for (let index = 0; index < 100; index++)
    await db.enqueueLocalChanges([
      {
        op: "put",
        entity: "projects",
        row: { ...row, name: String(index) },
      },
    ]);
  const bytes = await adapter.select<{ size: number }>(
    "SELECT sum(length(transactions_json)) AS size FROM replica_batches",
  );
  assert.ok(bytes[0]!.size < 1_000_000);
  assert.deepEqual((await readReplicaOutbox(adapter)).at(-1)?.payload, {
    name: "99",
  });
  await db.close();
});
test("a small field edit on a large canonical row is validated as a patch, not a full-row upload", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  const row = { ...projectRow(PROJECT_1), description: "x".repeat(1_100_000) };
  await storage.open();
  await putReplicaDocument(
    storage,
    "projects",
    toSyncModelRow("projects", row),
  );
  await storage.close();
  const db = createLocalDb({ adapter });
  t.after(() => db.close());
  await db.restore();
  await db.enqueueLocalChanges([
    { op: "put", entity: "projects", row: { ...row, name: "Small edit" } },
  ]);
  assert.deepEqual((await readReplicaOutbox(adapter))[0]?.payload, {
    name: "Small edit",
  });
  assert.equal(db.listProjects()[0]?.description, row.description);
  assert.equal(db.listProjects()[0]?.name, "Small edit");
});
test("receipt state persists until the whole atomic group is covered in its generation", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  await storage.addToOutboxBatch([transaction("a"), transaction("b")]);
  await storage.updateOutboxBatch([
    {
      clientTxId: "a",
      updates: {
        state: "awaitingSync",
        syncGeneration: GENERATION_A,
        syncIdNeededForCompletion: "8",
      },
    },
  ]);
  await storage.commitSyncBatch([], {
    lastSyncId: "8",
    generation: GENERATION_A,
  });
  assert.equal((await storage.getOutbox()).length, 2);
  await storage.updateOutboxBatch([
    {
      clientTxId: "b",
      updates: {
        state: "awaitingSync",
        syncGeneration: GENERATION_B,
        syncIdNeededForCompletion: "8",
      },
    },
  ]);
  assert.equal((await storage.getOutbox()).length, 2);
  await storage.updateOutboxBatch([
    { clientTxId: "b", updates: { syncGeneration: GENERATION_A } },
  ]);
  assert.equal((await storage.getOutbox()).length, 0);
  await storage.close();
});
test("SQLite rollback keeps canonical base, cursor and receipt atomic", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  await storage.setMeta({ lastSyncId: "1", generation: GENERATION_A });
  await storage.addToOutboxBatch([transaction("a"), transaction("b")]);
  await storage.updateOutboxBatch(
    ["a", "b"].map((clientTxId) => ({
      clientTxId,
      updates: {
        state: "awaitingSync",
        syncGeneration: GENERATION_A,
        syncIdNeededForCompletion: "2",
      },
    })),
  );
  const exec = adapter.exec.bind(adapter);
  adapter.exec = async (statements) => {
    if (statements.some((row) => row.sql.startsWith("UPDATE replica_state")))
      throw new Error("meta failure");
    await exec(statements);
  };
  await assert.rejects(
    storage.commitSyncBatch(
      [
        {
          type: "put",
          modelName: "projects",
          data: toSyncModelRow("projects", projectRow(PROJECT_1)),
        },
      ],
      { lastSyncId: "2" },
    ),
    /meta failure/,
  );
  assert.equal((await storage.getAll("projects")).length, 0);
  assert.equal((await storage.getMeta()).lastSyncId, "1");
  assert.equal((await storage.getOutbox()).length, 2);
  adapter.exec = exec;
  await storage.close();
});
test("streamed snapshot remains invisible until rows and final metadata commit", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  await putReplicaDocument(
    storage,
    "projects",
    toSyncModelRow("projects", projectRow(PROJECT_1, "Old")),
  );
  const gate = deferred();
  const reached = deferred();
  const iterator = (async function* () {
    yield {
      modelName: "projects",
      data: toSyncModelRow("projects", projectRow(PROJECT_2, "New")),
    };
    reached.resolve();
    await gate.promise;
    return {
      lastSyncId: "9",
      generation: GENERATION_A,
    };
  })();
  const job = storage.replaceBootstrap(iterator, () => true);
  await reached.promise;
  assert.equal(
    (await getReplicaDocument<{ name: string }>(storage, "projects", PROJECT_1))
      ?.name,
    "Old",
  );
  assert.equal(await getReplicaDocument(storage, "projects", PROJECT_2), null);
  gate.resolve();
  await job;
  assert.equal(await getReplicaDocument(storage, "projects", PROJECT_1), null);
  assert.equal((await storage.getMeta()).lastSyncId, "9");
  assert.equal((await storage.getMeta()).generation, GENERATION_A);
  assert.equal((await storage.getMeta()).bootstrapComplete, true);
  await storage.close();
});
test("failed and cancelled bootstrap preserve confirmed rows and pending edits", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  await putReplicaDocument(
    storage,
    "projects",
    toSyncModelRow("projects", projectRow(PROJECT_1, "Old")),
  );
  await storage.addToOutboxBatch([transaction("a"), transaction("b")]);
  const broken = (async function* () {
    yield {
      modelName: "projects",
      data: toSyncModelRow("projects", projectRow(PROJECT_2)),
    };
    throw new Error("truncated");
  })();
  await assert.rejects(
    storage.replaceBootstrap(broken, () => true),
    /truncated/,
  );
  assert.equal((await storage.getAll("projects")).length, 1);
  assert.equal((await storage.getOutbox()).length, 2);
  await assert.rejects(
    storage.replaceBootstrap(snapshot([]), () => false),
    /cancelled/,
  );
  assert.equal((await storage.getAll("projects")).length, 1);
  await storage.close();
});
test("bootstrap replacement preserves old-generation receipts rather than falsely confirming them", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  await storage.addToOutboxBatch([transaction("a"), transaction("b")]);
  await storage.updateOutboxBatch(
    ["a", "b"].map((clientTxId) => ({
      clientTxId,
      updates: {
        state: "awaitingSync",
        syncGeneration: GENERATION_A,
        syncIdNeededForCompletion: "1",
      },
    })),
  );
  await storage.replaceBootstrap(snapshot([], GENERATION_B, "20"), () => true);
  assert.equal((await storage.getOutbox()).length, 2);
  assert.equal((await storage.getMeta()).generation, GENERATION_B);
  await storage.close();
});
test("clear and unload remove account projection and do not reuse previous outbox", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const db = createLocalDb({ adapter });
  await db.restore();
  await db.enqueueLocalChanges([put()]);
  await db.clear();
  assert.deepEqual(db.listProjects(), []);
  await db.restore();
  assert.equal(db.getPendingOperationCount(), 0);
  await db.enqueueLocalChanges([put(PROJECT_2)]);
  await db.unload();
  assert.deepEqual(db.listProjects(), []);
});

test("a stale writer cannot overwrite another writer's confirmed cursor or generation", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  await storage.commitSyncBatch([], {
    lastSyncId: "7",
    generation: GENERATION_A,
  });
  await assert.rejects(
    storage.commitSyncBatch(
      [
        {
          type: "put",
          modelName: "projects",
          data: toSyncModelRow("projects", projectRow(PROJECT_1)),
        },
      ],
      { lastSyncId: "8" },
      { lastSyncId: "6", generation: GENERATION_A },
    ),
    { code: "BOOTSTRAP_REQUIRED" },
  );
  assert.equal((await storage.getAll("projects")).length, 0);
  assert.equal((await storage.getMeta()).lastSyncId, "7");
  await assert.rejects(
    storage.commitSyncBatch(
      [],
      { lastSyncId: "8" },
      {
        lastSyncId: "7",
        generation: GENERATION_B,
      },
    ),
    { code: "BOOTSTRAP_REQUIRED" },
  );
  await storage.close();
});

test("an older streamed snapshot cannot replace another writer's newer confirmed base", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  const gate = deferred();
  const reached = deferred();
  const stream = (async function* () {
    yield {
      modelName: "projects",
      data: toSyncModelRow("projects", projectRow(PROJECT_1, "Old")),
    };
    reached.resolve();
    await gate.promise;
    return {
      lastSyncId: "1",
      generation: GENERATION_A,
    };
  })();
  const result = storage.replaceBootstrap(stream, () => true);
  await reached.promise;
  await storage.commitSyncBatch(
    [
      {
        type: "put",
        modelName: "projects",
        data: toSyncModelRow("projects", projectRow(PROJECT_1, "New")),
      },
    ],
    { lastSyncId: "2", generation: GENERATION_A },
  );
  gate.resolve();
  await assert.rejects(result, { code: "BOOTSTRAP_REQUIRED" });
  assert.equal(
    (await getReplicaDocument<{ name: string }>(storage, "projects", PROJECT_1))
      ?.name,
    "New",
  );
  await storage.close();
});
