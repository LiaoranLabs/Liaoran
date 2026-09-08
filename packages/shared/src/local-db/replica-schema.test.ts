import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Transaction } from "@liaoran/sync/core";
import {
  SYNC_PROTOCOL_VERSION,
  toSyncModelRow,
} from "../sync/engine/protocol.ts";
import { createNodeSqliteTestAdapter } from "./node-sqlite-test-adapter.ts";
import { createLocalDb } from "./store.ts";
import { REPLICA_FORMAT_VERSION, SqliteSyncStorage } from "./sync-storage.ts";
import {
  getReplicaDocument,
  putReplicaDocument,
  readReplicaOutbox,
  readReplicaState,
} from "./storage-test-helper.ts";
import { createLocalFirstSyncRuntime } from "./sync-runtime.ts";
import {
  fakeSyncServer,
  projectRow,
  PROJECT_1,
  PROJECT_2,
  GENERATION_A,
  eventually,
  deferred,
} from "./sync-test-helpers.ts";

function mutation(id: string, batch: string, size = 2): Transaction {
  return {
    clientTxId: id,
    clientId: "client",
    atomicGroupId: batch,
    atomicGroupSize: size,
    modelName: "projects",
    modelId: PROJECT_1,
    action: "U",
    payload: { name: id },
    state: "queued",
  };
}

function mockSnapshotLocks(t: TestContext, beforeRequest = () => {}) {
  const held = new Set<string>();
  const requests: { name: string; ifAvailable: boolean }[] = [];
  const locks = {
    async request<T>(
      name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: { name: string } | null) => Promise<T>,
    ): Promise<T> {
      beforeRequest();
      requests.push({ name, ifAvailable: options.ifAvailable === true });
      if (held.has(name)) {
        assert.equal(
          options.ifAvailable,
          true,
          "Cleanup must not wait for an active lock",
        );
        return callback(null);
      }
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  };
  t.mock.getter(
    globalThis,
    "navigator",
    () => ({ locks }) as unknown as Navigator,
  );
  return { held, requests };
}

test("a replica has only documents, a typed singleton checkpoint, atomic batches and snapshot staging", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  assert.deepEqual(
    (
      await adapter.select<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
    ).map((row) => row.name),
    [
      "replica_batches",
      "replica_documents",
      "replica_snapshot",
      "replica_state",
    ],
  );
  assert.deepEqual(
    (
      await adapter.select<{ name: string }>("PRAGMA table_info(replica_state)")
    ).map((row) => row.name),
    [
      "singleton",
      "format_version",
      "protocol_version",
      "client_id",
      "generation",
      "cursor",
      "bootstrap_complete",
    ],
  );
  const meta = {
    clientId: "client",
    generation: GENERATION_A,
    lastSyncId: "9007199254740993",
    bootstrapComplete: true,
  };
  await storage.setMeta(meta);
  assert.deepEqual(await storage.getMeta(), meta);
  assert.deepEqual(
    (
      await adapter.select(
        "SELECT singleton,format_version,protocol_version,cursor,bootstrap_complete FROM replica_state",
      )
    ).map((row) => ({ ...row })),
    [
      {
        singleton: 1,
        format_version: REPLICA_FORMAT_VERSION,
        protocol_version: SYNC_PROTOCOL_VERSION,
        cursor: meta.lastSyncId,
        bootstrap_complete: 1,
      },
    ],
  );
  await assert.rejects(
    adapter.exec([
      {
        sql: "INSERT INTO replica_state(singleton,format_version,protocol_version,client_id) VALUES (2,1,'10','other')",
      },
    ]),
    /CHECK constraint/,
  );
  await storage.close();
});

test("unused checkpoint columns do not rebuild current caches or alter pending edits", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  const row = toSyncModelRow("projects", projectRow(PROJECT_1, "Confirmed"));
  await putReplicaDocument(storage, "projects", row);
  const pending = {
    ...mutation("legacy", "legacy-batch", 1),
    original: { name: "Confirmed" },
    createdAt: 1_800_000_000_000,
    retryCount: 2,
    lastError: "Offline",
    batchIndex: 0,
  };
  await storage.addToOutboxBatch([pending]);
  const meta = {
    clientId: "client",
    generation: GENERATION_A,
    lastSyncId: "7",
    bootstrapComplete: true,
  };
  await storage.setMeta(meta);
  await adapter.execRaw(
    "ALTER TABLE replica_state ADD COLUMN first_cursor TEXT; " +
      "ALTER TABLE replica_state ADD COLUMN last_sync_at INTEGER; " +
      "ALTER TABLE replica_state ADD COLUMN updated_at INTEGER; " +
      "UPDATE replica_state SET first_cursor='3',last_sync_at=123,updated_at=456",
  );
  const before = await Promise.all([
    adapter.select("SELECT * FROM replica_documents"),
    adapter.select("SELECT * FROM replica_state"),
    adapter.select("SELECT * FROM replica_batches"),
  ]);
  await storage.close();
  const restarted = new SqliteSyncStorage(adapter);
  await restarted.open();
  assert.deepEqual(await restarted.getMeta(), meta);
  assert.deepEqual(
    await Promise.all([
      adapter.select("SELECT * FROM replica_documents"),
      adapter.select("SELECT * FROM replica_state"),
      adapter.select("SELECT * FROM replica_batches"),
    ]),
    before,
  );
  await restarted.setMeta({ lastSyncId: "8" });
  await restarted.commitSyncBatch(
    [],
    { lastSyncId: "9" },
    {
      lastSyncId: "8",
      generation: GENERATION_A,
    },
  );
  await restarted.replaceBootstrap(
    (async function* () {
      yield { modelName: "projects", data: row };
      return { lastSyncId: "10", generation: GENERATION_A };
    })(),
    () => true,
  );
  assert.deepEqual(await restarted.getMeta(), { ...meta, lastSyncId: "10" });
  assert.deepEqual(await restarted.getAll("projects"), [row]);
  assert.deepEqual(await restarted.getOutbox(), [pending]);
  assert.deepEqual(
    (
      await adapter.select(
        "SELECT first_cursor,last_sync_at,updated_at FROM replica_state",
      )
    ).map((value) => ({ ...value })),
    [{ first_cursor: "3", last_sync_at: 123, updated_at: 456 }],
  );
  await restarted.close();
});

test("invalid typed bootstrap generations preserve confirmed rows and pending receipts", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  t.after(() => storage.close());
  const row = toSyncModelRow("projects", projectRow(PROJECT_1, "Confirmed"));
  await putReplicaDocument(storage, "projects", row);
  await storage.setMeta({
    generation: GENERATION_A,
    lastSyncId: "7",
    bootstrapComplete: true,
  });
  await storage.addToOutboxBatch([
    {
      ...mutation("pending", "pending-batch", 1),
      state: "awaitingSync",
      syncGeneration: GENERATION_A,
      syncIdNeededForCompletion: "9",
    },
  ]);
  const readReplica = () =>
    Promise.all([
      adapter.select("SELECT * FROM replica_documents"),
      adapter.select("SELECT * FROM replica_state"),
      adapter.select("SELECT * FROM replica_batches"),
    ]);
  const before = await readReplica();
  for (const generation of [
    undefined,
    "",
    "invalid",
    GENERATION_A.toUpperCase(),
    "a".repeat(31),
    "a".repeat(33),
  ]) {
    const iterator = (async function* () {
      yield {
        modelName: "projects",
        data: toSyncModelRow("projects", projectRow(PROJECT_2, "Unconfirmed")),
      };
      return { lastSyncId: "9", generation };
    })();
    await assert.rejects(
      storage.replaceBootstrap(iterator, () => true),
      /Bootstrap omitted its generation\/cursor/,
    );
    assert.deepEqual(await readReplica(), before);
    assert.deepEqual(
      await adapter.select("SELECT * FROM replica_snapshot"),
      [],
    );
  }
});

test("clearing validates the checkpoint before removing replica data", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  const row = toSyncModelRow("projects", projectRow(PROJECT_1));
  await putReplicaDocument(storage, "projects", row);
  const pending = mutation("pending", "batch", 1);
  await storage.addToOutboxBatch([pending]);
  await adapter.exec([{ sql: "DELETE FROM replica_state" }]);
  await assert.rejects(storage.clear(), /Local replica checkpoint is missing/);
  assert.deepEqual(await storage.getAll("projects"), [row]);
  assert.deepEqual(await storage.getOutbox(), [pending]);
  await storage.close();
});

test("storage format changes rebuild a cache even when its wire protocol is unchanged", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  await putReplicaDocument(
    storage,
    "projects",
    toSyncModelRow("projects", projectRow(PROJECT_1)),
  );
  await storage.addToOutboxBatch([mutation("old", "old-batch", 1)]);
  const clientId = (await storage.getMeta()).clientId;
  await adapter.exec([
    {
      sql: "UPDATE replica_state SET format_version=? WHERE singleton=1",
      params: [REPLICA_FORMAT_VERSION + 1],
    },
  ]);
  await storage.close();
  const restarted = new SqliteSyncStorage(adapter);
  await restarted.open();
  assert.notEqual((await restarted.getMeta()).clientId, clientId);
  assert.equal((await restarted.getMeta()).bootstrapComplete, false);
  assert.equal((await restarted.getAll("projects")).length, 0);
  assert.deepEqual(await restarted.getOutbox(), []);
  assert.deepEqual(
    (
      await adapter.select(
        "SELECT format_version,protocol_version FROM replica_state",
      )
    ).map((row) => ({ ...row })),
    [
      {
        format_version: REPLICA_FORMAT_VERSION,
        protocol_version: SYNC_PROTOCOL_VERSION,
      },
    ],
  );
  await restarted.close();
});

test("reopening reclaims abandoned snapshots without changing the confirmed replica or pending batches", async (t) => {
  t.mock.getter(globalThis, "navigator", () => ({}) as Navigator);
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  await putReplicaDocument(
    storage,
    "projects",
    toSyncModelRow("projects", projectRow(PROJECT_1, "Confirmed")),
  );
  await storage.setMeta({
    generation: GENERATION_A,
    lastSyncId: "7",
    bootstrapComplete: true,
  });
  await storage.addToOutboxBatch([
    mutation("a", "pending"),
    mutation("b", "pending"),
  ]);
  // A process can terminate after staging commits but before its cleanup runs.
  await adapter.exec(
    ["abandoned-a", "abandoned-b"].map((snapshotId) => ({
      sql: "INSERT INTO replica_snapshot(snapshot_id,entity,record_id,document_json) VALUES (?,'projects',?,?)",
      params: [
        snapshotId,
        PROJECT_2,
        JSON.stringify(toSyncModelRow("projects", projectRow(PROJECT_2))),
      ],
    })),
  );
  const before = await Promise.all([
    adapter.select("SELECT * FROM replica_documents"),
    adapter.select("SELECT * FROM replica_state"),
    adapter.select("SELECT * FROM replica_batches"),
  ]);
  await storage.close();
  assert.equal(
    (await adapter.select("SELECT * FROM replica_snapshot")).length,
    2,
  );

  const restarted = new SqliteSyncStorage(adapter);
  await restarted.open();
  assert.deepEqual(await adapter.select("SELECT * FROM replica_snapshot"), []);
  assert.deepEqual(
    await Promise.all([
      adapter.select("SELECT * FROM replica_documents"),
      adapter.select("SELECT * FROM replica_state"),
      adapter.select("SELECT * FROM replica_batches"),
    ]),
    before,
  );
  assert.equal(restarted.pendingCount, 2);
  assert.equal((await restarted.getMeta()).lastSyncId, "7");
  await restarted.close();
});

test("repeated open during bootstrap does not reclaim the active snapshot", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  await putReplicaDocument(
    storage,
    "projects",
    toSyncModelRow("projects", projectRow(PROJECT_1, "Confirmed")),
  );
  const first = toSyncModelRow("projects", {
    ...projectRow(PROJECT_1, "First snapshot row"),
    description: "x".repeat(500_000),
  });
  const second = toSyncModelRow("projects", projectRow(PROJECT_2, "Second"));
  const reached = deferred();
  const release = deferred();
  const iterator = (async function* () {
    yield { modelName: "projects", data: first };
    yield { modelName: "projects", data: second };
    // Reading the second row flushes the first row's full storage chunk.
    reached.resolve();
    await release.promise;
    return {
      lastSyncId: "9",
      generation: GENERATION_A,
    };
  })();
  const bootstrap = storage.replaceBootstrap(iterator, () => true);
  t.after(async () => {
    release.resolve();
    await bootstrap.catch(() => undefined);
    await storage.close();
  });
  await reached.promise;
  const staged = await adapter.select("SELECT * FROM replica_snapshot");
  assert.equal(staged.length, 1);
  await Promise.all([storage.open(), storage.open()]);
  assert.deepEqual(
    await adapter.select("SELECT * FROM replica_snapshot"),
    staged,
  );
  assert.equal(
    (await getReplicaDocument<{ name: string }>(storage, "projects", PROJECT_1))
      ?.name,
    "Confirmed",
  );
  release.resolve();
  await bootstrap;
  assert.deepEqual(
    await getReplicaDocument(storage, "projects", PROJECT_1),
    first,
  );
  assert.deepEqual(
    await getReplicaDocument(storage, "projects", PROJECT_2),
    second,
  );
  assert.deepEqual(await adapter.select("SELECT * FROM replica_snapshot"), []);
  assert.equal((await storage.getMeta()).lastSyncId, "9");
});

test("another tab reclaims orphan snapshots but skips a bootstrap holding its Web Lock", async (t) => {
  const adapter = createNodeSqliteTestAdapter();
  const transaction = adapter.transaction.bind(adapter);
  let inTransaction = false;
  adapter.transaction = async (action) => {
    inTransaction = true;
    try {
      return await transaction(action);
    } finally {
      inTransaction = false;
    }
  };
  const locks = mockSnapshotLocks(t, () => {
    assert.equal(
      inTransaction,
      false,
      "A database transaction must not wait for a Web Lock",
    );
  });
  const owner = new SqliteSyncStorage(adapter);
  const otherTab = new SqliteSyncStorage(adapter);
  await owner.open();
  await putReplicaDocument(
    owner,
    "projects",
    toSyncModelRow("projects", projectRow(PROJECT_1, "Confirmed")),
  );
  await owner.addToOutboxBatch([mutation("pending", "batch", 1)]);
  const first = toSyncModelRow("projects", {
    ...projectRow(PROJECT_1, "Snapshot"),
    description: "x".repeat(500_000),
  });
  const second = toSyncModelRow("projects", projectRow(PROJECT_2, "Second"));
  const reached = deferred();
  const release = deferred();
  const iterator = (async function* () {
    yield { modelName: "projects", data: first };
    yield { modelName: "projects", data: second };
    reached.resolve();
    await release.promise;
    return {
      lastSyncId: "9",
      generation: GENERATION_A,
    };
  })();
  const bootstrap = owner.replaceBootstrap(iterator, () => true);
  t.after(async () => {
    release.resolve();
    await bootstrap.catch(() => undefined);
    await owner.close();
    await otherTab.close();
  });
  await reached.promise;
  const activeRows = await adapter.select("SELECT * FROM replica_snapshot");
  assert.equal(activeRows.length, 1);
  assert.equal(locks.held.size, 1);
  await adapter.exec([
    {
      sql: "INSERT INTO replica_snapshot(snapshot_id,entity,record_id,document_json) VALUES ('crashed','projects',?,?)",
      params: [PROJECT_2, JSON.stringify(second)],
    },
  ]);
  const before = await Promise.all([
    adapter.select("SELECT * FROM replica_documents"),
    adapter.select("SELECT * FROM replica_state"),
    adapter.select("SELECT * FROM replica_batches"),
  ]);
  await otherTab.open();
  assert.deepEqual(
    await adapter.select("SELECT * FROM replica_snapshot"),
    activeRows,
  );
  assert.deepEqual(
    await Promise.all([
      adapter.select("SELECT * FROM replica_documents"),
      adapter.select("SELECT * FROM replica_state"),
      adapter.select("SELECT * FROM replica_batches"),
    ]),
    before,
  );
  assert.deepEqual(
    locks.requests.map((request) => request.ifAvailable),
    [false, true, true],
  );
  assert.ok(
    locks.requests.some(
      (request) => request.ifAvailable && locks.held.has(request.name),
    ),
  );
  release.resolve();
  await bootstrap;
  assert.equal(locks.held.size, 0);
  assert.deepEqual(await adapter.select("SELECT * FROM replica_snapshot"), []);
  assert.deepEqual(
    await getReplicaDocument(owner, "projects", PROJECT_1),
    first,
  );
  assert.deepEqual(
    await getReplicaDocument(owner, "projects", PROJECT_2),
    second,
  );
});

test("a browser without Web Locks does not assume snapshots from other tabs are abandoned", async (t) => {
  t.mock.getter(globalThis, "navigator", () => ({}) as Navigator);
  Object.defineProperty(globalThis, "document", {
    value: {},
    configurable: true,
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
  });
  const adapter = createNodeSqliteTestAdapter();
  const owner = new SqliteSyncStorage(adapter);
  await owner.open();
  await adapter.exec([
    {
      sql: "INSERT INTO replica_snapshot(snapshot_id,entity,record_id,document_json) VALUES ('possibly-active','projects',?,?)",
      params: [
        PROJECT_1,
        JSON.stringify(toSyncModelRow("projects", projectRow(PROJECT_1))),
      ],
    },
  ]);
  const before = await adapter.select("SELECT * FROM replica_snapshot");
  const otherTab = new SqliteSyncStorage(adapter);
  await otherTab.open();
  assert.deepEqual(
    await adapter.select("SELECT * FROM replica_snapshot"),
    before,
  );
  await owner.close();
  await otherTab.close();
});

test("each atomic action occupies one durable batch with stable member and batch order", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  const first = [mutation("a", "first"), mutation("b", "first")];
  const second = [mutation("c", "second", 1)];
  await storage.addToOutboxBatch([...first, ...second]);
  assert.deepEqual(
    (
      await adapter.select<{ batch_id: string; transactions_json: string }>(
        "SELECT batch_id,transactions_json FROM replica_batches ORDER BY position",
      )
    ).map((row) => ({
      batchId: row.batch_id,
      transactions: JSON.parse(row.transactions_json),
    })),
    [
      { batchId: "first", transactions: first },
      { batchId: "second", transactions: second },
    ],
  );
  assert.equal(storage.pendingCount, 3);
  assert.deepEqual(await storage.getOutbox(), [...first, ...second]);
  await storage.close();
  const restarted = new SqliteSyncStorage(adapter);
  await restarted.open();
  assert.deepEqual(await restarted.getOutbox(), [...first, ...second]);
  assert.equal(restarted.pendingCount, 3);
  await restarted.close();
});

test("incomplete groups and reused transaction IDs never leave partial durable batches", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  await assert.rejects(
    storage.addToOutboxBatch([mutation("a", "incomplete")]),
    /Incomplete/,
  );
  assert.deepEqual(await storage.getOutbox(), []);
  const first = [mutation("a", "first"), mutation("b", "first")];
  await storage.addToOutboxBatch(first);
  await assert.rejects(
    storage.addToOutboxBatch([
      mutation("new", "second"),
      mutation("a", "second"),
    ]),
    /Duplicate/,
  );
  assert.deepEqual(await storage.getOutbox(), first);
  await assert.rejects(
    storage.addToOutboxBatch([
      mutation("new", "second"),
      mutation("new", "second"),
    ]),
    /Duplicate/,
  );
  assert.deepEqual(await storage.getOutbox(), first);
  await storage.close();
});

test("updating one receipt preserves the whole batch and composes repeated updates", async () => {
  const adapter = createNodeSqliteTestAdapter();
  const storage = new SqliteSyncStorage(adapter);
  await storage.open();
  const transactions = [mutation("a", "batch"), mutation("b", "batch")];
  await storage.addToOutboxBatch(transactions);
  await storage.updateOutboxBatch([
    {
      clientTxId: "a",
      updates: { state: "awaitingSync", syncIdNeededForCompletion: "3" },
    },
    { clientTxId: "a", updates: { syncGeneration: GENERATION_A } },
  ]);
  assert.equal(
    (await adapter.select("SELECT * FROM replica_batches")).length,
    1,
  );
  assert.deepEqual(await storage.getOutbox(), [
    {
      ...transactions[0],
      state: "awaitingSync",
      syncIdNeededForCompletion: "3",
      syncGeneration: GENERATION_A,
    },
    transactions[1],
  ]);
  await storage.commitSyncBatch([], {
    generation: GENERATION_A,
    lastSyncId: "3",
  });
  assert.equal(storage.pendingCount, 2);
  await storage.updateOutboxBatch([
    {
      clientTxId: "b",
      updates: {
        state: "awaitingSync",
        syncIdNeededForCompletion: "3",
        syncGeneration: GENERATION_A,
      },
    },
  ]);
  assert.equal(storage.pendingCount, 0);
  assert.deepEqual(await adapter.select("SELECT * FROM replica_batches"), []);
  await storage.close();
});

test("batch identity cannot be changed and partial removal cannot split an action", async () => {
  const storage = new SqliteSyncStorage(createNodeSqliteTestAdapter());
  await storage.open();
  const transactions = [mutation("a", "batch"), mutation("b", "batch")];
  await storage.addToOutboxBatch(transactions);
  for (const updates of [
    { clientTxId: "new" },
    { atomicGroupId: "other" },
    { atomicGroupSize: 1 },
  ])
    await assert.rejects(
      storage.updateOutboxBatch([{ clientTxId: "a", updates }]),
      /batch identity/,
    );
  await assert.rejects(
    storage.removeFromOutboxBatch(["a"]),
    /part of an atomic/,
  );
  assert.deepEqual(await storage.getOutbox(), transactions);
  await storage.removeFromOutboxBatch(["a", "b"]);
  assert.deepEqual(await storage.getOutbox(), []);
  await storage.close();
});

for (const state of ["queued", "sent", "awaitingSync"] as const) {
  test(`reopening the current replica resumes ${state} transactions from an atomic batch`, async (t) => {
    const adapter = createNodeSqliteTestAdapter();
    const storage = new SqliteSyncStorage(adapter);
    await storage.open();
    const original = projectRow(PROJECT_1, "Confirmed");
    const pending = {
      ...mutation(
        "7f6a136f-adb4-4ad6-ac28-3c1ea9b948ee",
        "26e96ac1-2524-4fab-9541-69de819f4375",
        1,
      ),
      clientId: "93fe99c1-21af-47a9-bc4a-e793dfac0793",
      payload: { name: "Pending" },
      original: { name: "Confirmed" },
      createdAt: 1_800_000_000_000,
      retryCount: state === "sent" ? 1 : 0,
      state,
      ...(state === "awaitingSync"
        ? { syncIdNeededForCompletion: "2", syncGeneration: GENERATION_A }
        : {}),
    };
    await storage.setMeta({
      lastSyncId: "1",
      clientId: pending.clientId,
      generation: GENERATION_A,
      bootstrapComplete: true,
    });
    await putReplicaDocument(
      storage,
      "projects",
      toSyncModelRow("projects", original),
    );
    // A cache written by an earlier client can still contain its "sent" state.
    await adapter.exec([
      {
        sql: "INSERT INTO replica_batches(batch_id,transactions_json) VALUES (?,?)",
        params: [pending.atomicGroupId!, JSON.stringify([pending])],
      },
    ]);
    await storage.close();
    const server = fakeSyncServer([
      { op: "put", entity: "projects", row: original },
    ]);
    if (state === "awaitingSync")
      server.append({
        op: "put",
        entity: "projects",
        row: { ...original, name: "Normalized" },
      });
    const db = createLocalDb({ adapter });
    t.after(() => db.close());
    const runtime = createLocalFirstSyncRuntime({
      db,
      api: server.api,
      localPushDelayMs: 60_000,
      reconcileIntervalMs: 0,
    });
    await db.restore();
    assert.equal((await readReplicaState(adapter)).client_id, pending.clientId);
    assert.equal(db.getGeneration(), GENERATION_A);
    assert.equal(db.getWatermark(), 1);
    assert.equal((await readReplicaState(adapter)).bootstrap_complete, 1);
    assert.equal(db.listProjects()[0]?.name, "Pending");
    assert.equal(
      (await readReplicaOutbox(adapter))[0]?.clientTxId,
      pending.clientTxId,
    );
    await runtime.start();
    await runtime.pull();
    await eventually(() => db.getPendingOperationCount() === 0);
    assert.equal(
      db.listProjects()[0]?.name,
      state === "awaitingSync" ? "Normalized" : "Pending",
    );
    assert.equal(
      server.calls.some((path) => path.startsWith("/sync/bootstrap")),
      false,
    );
    assert.equal(server.requests.length, state === "awaitingSync" ? 0 : 1);
    if (state !== "awaitingSync") {
      assert.equal(server.requests[0]?.batchId, pending.atomicGroupId);
      assert.equal(
        server.requests[0]?.transactions[0]?.clientTxId,
        pending.clientTxId,
      );
      assert.deepEqual(
        server.requests[0]?.transactions[0]?.payload,
        pending.payload,
      );
    }
  });
}
