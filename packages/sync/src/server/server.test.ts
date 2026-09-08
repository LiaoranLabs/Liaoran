import assert from "node:assert/strict";
import test from "node:test";
import { parseDeltaPacket } from "../core/index.ts";
import {
  applyMutationBatch,
  fetchDeltas,
  streamBootstrap,
  type MutateInput,
  type SyncActionInsert,
  type StoredSyncAction,
  type SyncChangeRef,
  type SyncServerModels,
  type SyncServerStorage,
} from "./index.ts";

class MemoryStore implements SyncServerStorage {
  scope = "tenant";
  rows = new Map<string, Record<string, unknown>>();
  log: StoredSyncAction[] = [];
  head = 0n;
  depth = 0;
  pageSize = 500;

  async transaction<T>(run: () => Promise<T>): Promise<T> {
    const outer = this.depth === 0;
    const previous = outer
      ? structuredClone({ rows: this.rows, log: this.log, head: this.head })
      : null;
    this.depth++;
    try {
      return await run();
    } catch (error) {
      if (previous) Object.assign(this, previous);
      throw error;
    } finally {
      this.depth--;
    }
  }

  async getHead() {
    assert.ok(this.depth > 0, "heads are read inside a transaction");
    return this.head;
  }

  async getActionPage(after: bigint, limit: number) {
    const candidates = this.log.filter((row) => row.id > after);
    const rows = candidates.slice(0, Math.min(this.pageSize, limit));
    return { rows, hasMore: candidates.length > rows.length };
  }

  async getTouchedIds(
    after: bigint,
    modelName: string,
    ids: readonly string[],
  ) {
    assert.ok(this.depth > 0);
    return new Set(
      this.log
        .filter(
          (row) =>
            row.id > after &&
            row.modelName === modelName &&
            ids.includes(row.modelId),
        )
        .map((row) => row.modelId),
    );
  }

  async appendAction(input: SyncActionInsert) {
    assert.ok(this.depth > 0);
    const row: StoredSyncAction = {
      ...input,
      data:
        input.action === "D"
          ? { id: input.modelId }
          : { ...this.rows.get(input.modelId)! },
      id: ++this.head,
      groupId: this.scope,
      createdAt: new Date("2026-09-08T00:00:00Z"),
    };
    this.log.push(row);
    return row;
  }

  models(): SyncServerModels {
    return {
      tasks: {
        readPage: async (after, limit) => {
          assert.ok(this.depth > 0);
          const rows = [...this.rows]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .filter(([id]) => after === null || id > after[0]!)
            .map(([id, data]) => ({ id, data, cursor: [id] }));
          const selected = rows.slice(0, Math.min(limit, this.pageSize));
          return { rows: selected, hasMore: rows.length > selected.length };
        },
        write: async (tx) => {
          assert.ok(this.depth > 0);
          if (tx.modelId === "fail") throw new Error("write rejected");
          if (tx.action === "DELETE") this.rows.delete(tx.modelId);
          else
            this.rows.set(tx.modelId, {
              ...(tx.action === "UPDATE" ? this.rows.get(tx.modelId) : {}),
              ...tx.payload,
              id: tx.modelId,
            });
        },
      },
    };
  }
}

function request(...ids: string[]): MutateInput {
  return {
    batchId: "group",
    transactions: ids.map((id, index) => ({
      clientId: "client",
      clientTxId: String(index),
      modelName: "tasks",
      modelId: id,
      action: "INSERT",
      payload: { title: id },
    })),
  };
}

test("atomic groups publish canonical rows with one acknowledgement fence", async () => {
  const store = new MemoryStore();
  const { result, changes } = await applyMutationBatch(
    store,
    store.models(),
    request("a", "b"),
  );
  assert.equal(store.depth, 0);
  assert.equal(result.lastSyncId, "2");
  assert.ok(
    result.results.every((result) => result.success && result.syncId === "2"),
  );
  assert.deepEqual(changes, [
    { modelName: "tasks", modelId: "a", syncId: "1" },
    { modelName: "tasks", modelId: "b", syncId: "2" },
  ]);
  assert.deepEqual(
    store.log.map((row) => row.data),
    [
      { id: "a", title: "a" },
      { id: "b", title: "b" },
    ],
  );
  assert.deepEqual(
    (await fetchDeltas(store, 0n)).actions.map((row) => row.syncId),
    ["1", "2"],
  );
});

test("a failing sibling rolls back rows and log and returns no change notifications", async () => {
  const store = new MemoryStore();
  const notifications: SyncChangeRef[] = [];
  await assert.rejects(async () => {
    const result = await applyMutationBatch(
      store,
      store.models(),
      request("a", "fail"),
    );
    notifications.push(...result.changes);
  }, /write rejected/);
  assert.equal(store.rows.size, 0);
  assert.equal(store.log.length, 0);
  assert.equal(store.head, 0n);
  assert.equal(notifications.length, 0);
});

test("serialized server deltas satisfy the current client protocol without compatibility aliases", async () => {
  const store = new MemoryStore();
  for (const action of ["INSERT", "UPDATE", "DELETE"] as const) {
    const input = request("a");
    input.transactions[0]!.action = action;
    await applyMutationBatch(store, store.models(), input);
  }
  const packet = parseDeltaPacket(
    JSON.parse(JSON.stringify(await fetchDeltas(store, 0n))),
  );
  assert.equal(packet.lastSyncId, "3");
  assert.equal(packet.hasMore, false);
  assert.deepEqual(
    packet.actions.map(({ id, modelName, modelId, action }) => ({
      id,
      modelName,
      modelId,
      action,
    })),
    [
      { id: "1", modelName: "tasks", modelId: "a", action: "I" },
      { id: "2", modelName: "tasks", modelId: "a", action: "U" },
      { id: "3", modelName: "tasks", modelId: "a", action: "D" },
    ],
  );
});

test("validation can acknowledge no-ops and normalize a payload without mutating a retry", async () => {
  const store = new MemoryStore();
  const input = request("noop", "b");
  const before = structuredClone(input);
  const { result } = await applyMutationBatch(store, store.models(), input, {
    async beforeTransaction(tx) {
      if (tx.modelId === "noop") return { skipSyncId: 0n };
      tx.payload.title = "normalized";
    },
  });
  assert.deepEqual(input, before);
  assert.deepEqual(store.rows.get("b"), { id: "b", title: "normalized" });
  assert.equal(store.log.length, 1);
  assert.ok(result.results.every((row) => row.syncId === "1"));
});

test("mixed clients and duplicate identities fail before any write", async () => {
  for (const change of [
    (input: MutateInput) => {
      input.transactions[1]!.clientId = "other";
    },
    (input: MutateInput) => {
      input.transactions[1]!.clientTxId = "0";
    },
    (input: MutateInput) => {
      input.transactions[1]!.modelName = "toString";
    },
  ]) {
    const store = new MemoryStore();
    const input = request("a", "b");
    change(input);
    await assert.rejects(
      applyMutationBatch(store, store.models(), input),
      /Invalid atomic/,
    );
    assert.equal(store.rows.size, 0);
  }
});

test("byte-limited delta pages advance only through returned rows", async () => {
  const store = new MemoryStore();
  await applyMutationBatch(store, store.models(), request("a", "b"));
  store.pageSize = 1;
  const first = await fetchDeltas(store, 0n);
  assert.equal(first.lastSyncId, "1");
  assert.equal(first.hasMore, true);
  const second = await fetchDeltas(store, 1n);
  assert.equal(second.lastSyncId, "2");
  assert.equal(second.hasMore, false);
  assert.equal(second.actions[0]!.modelId, "b");
  store.log = [];
  store.head = 9n;
  assert.deepEqual(await fetchDeltas(store, 2n), {
    actions: [],
    lastSyncId: "9",
    hasMore: false,
  });
});

test("delta reads fail closed for foreign scopes or invalid cursors", async () => {
  const store = new MemoryStore();
  await applyMutationBatch(store, store.models(), request("a"));
  store.log[0]!.groupId = "other";
  await assert.rejects(fetchDeltas(store, 0n), /authenticated scope/);
  await assert.rejects(fetchDeltas(store, -1n), /Unsafe/);
  await assert.rejects(fetchDeltas(store, 9007199254740992n), /Unsafe/);
  await assert.rejects(fetchDeltas(store, 2n), /exceeds/);
  store.scope = "";
  await assert.rejects(fetchDeltas(store, 1n), /Missing sync scope/);
});

test("bootstrap pages release transactions before yielding and skip touched rows without stalling", async () => {
  const store = new MemoryStore();
  for (const id of ["a", "b", "c"]) store.rows.set(id, { id, title: id });
  store.pageSize = 1;
  const stream = streamBootstrap(store, store.models(), "10");
  const header = JSON.parse((await stream.next()).value!);
  assert.deepEqual(header, {
    lastSyncId: "0",
    schemaHash: "10",
    subscribedSyncGroups: ["tenant"],
  });
  assert.equal(store.depth, 0);
  assert.equal(JSON.parse((await stream.next()).value!).id, "a");
  assert.equal(store.depth, 0);
  const input = request("b");
  input.transactions[0]!.action = "UPDATE";
  input.transactions[0]!.payload.title = "updated";
  await applyMutationBatch(store, store.models(), input);
  const remaining = [];
  for await (const line of stream) {
    assert.equal(store.depth, 0);
    remaining.push(JSON.parse(line));
  }
  assert.deepEqual(remaining, [{ id: "c", title: "c", __class: "tasks" }]);
  assert.equal(
    (await fetchDeltas(store, 0n)).actions[0]!.data.title,
    "updated",
  );
});

test("nonprogressing storage pages are rejected instead of looping indefinitely", async () => {
  const store = new MemoryStore();
  const models = store.models();
  models.tasks!.readPage = async () => ({ rows: [], hasMore: true });
  const stream = streamBootstrap(store, models, "10");
  await stream.next();
  await assert.rejects(stream.next(), /Invalid bootstrap page/);
  store.getActionPage = async () => ({ rows: [], hasMore: true });
  await assert.rejects(fetchDeltas(store, 0n), /Invalid sync action page/);
});
