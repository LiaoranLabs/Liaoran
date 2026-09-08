import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSyncClient,
  type BatchOperation,
  type StorageAdapter,
  type StorageMeta,
  type TransportAdapter,
} from "./index.ts";
import type {
  DeltaPacket,
  MutateResult,
  Transaction,
  TransactionBatch,
} from "../core/index.ts";
import { parseSyncId } from "../core/index.ts";

const copy = <T>(value: T): T => structuredClone(value);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function eventually(check: () => boolean) {
  const until = Date.now() + 1500;
  while (!check()) {
    if (Date.now() >= until) throw new Error("Condition timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
function fixture() {
  let meta: StorageMeta = {
    lastSyncId: "0",
    generation: "generation-a",
    clientId: "client",
    bootstrapComplete: true,
  };
  let outbox: Transaction[] = [];
  let rows = new Map<string, Record<string, unknown>>();
  let enqueue = async () => {};
  const storage: StorageAdapter & {
    get<T>(model: string, id: string): Promise<T | null>;
    put(model: string, row: Record<string, unknown>): Promise<void>;
  } = {
    async open() {},
    async close() {},
    async get<T>(_model: string, id: string) {
      return copy(rows.get(id) ?? null) as T | null;
    },
    async getAll<T>() {
      return copy([...rows.values()]) as T[];
    },
    async put(_model, row) {
      rows.set(String(row.id), copy(row));
    },
    async getMeta() {
      return copy(meta);
    },
    async setMeta(update) {
      meta = { ...meta, ...copy(update) };
    },
    async getOutbox() {
      return copy(outbox);
    },
    async addToOutboxBatch(txs) {
      await enqueue();
      outbox.push(...copy(txs));
    },
    async updateOutboxBatch(updates) {
      for (const update of updates) {
        const tx = outbox.find((row) => row.clientTxId === update.clientTxId);
        if (tx) Object.assign(tx, copy(update.updates));
      }
    },
    async removeFromOutboxBatch(ids) {
      outbox = outbox.filter((row) => !ids.includes(row.clientTxId));
    },
    async commitSyncBatch(ops: BatchOperation[], update, expected) {
      if (
        expected &&
        (expected.generation !== meta.generation ||
          expected.lastSyncId !== meta.lastSyncId)
      )
        throw Object.assign(new Error("Changed base"), {
          code: "BOOTSTRAP_REQUIRED",
        });
      const next = new Map(rows);
      for (const op of ops) {
        if (op.type === "put") next.set(String(op.data!.id), copy(op.data!));
        else next.delete(op.id!);
      }
      rows = next;
      meta = { ...meta, ...copy(update) };
    },
    async replaceBootstrap(iterator, isCurrent) {
      const baseline = copy(meta);
      const snapshot = new Map<string, Record<string, unknown>>();
      try {
        while (true) {
          const item = await iterator.next();
          if (!isCurrent()) throw new Error("Bootstrap cancelled");
          if (!item.done) {
            snapshot.set(String(item.value.data.id), copy(item.value.data));
            continue;
          }
          const generation = item.value.generation;
          if (
            item.value.lastSyncId === undefined ||
            typeof generation !== "string" ||
            !generation
          )
            throw new Error("Bootstrap omitted its generation/cursor");
          parseSyncId(item.value.lastSyncId);
          if (
            meta.lastSyncId !== baseline.lastSyncId ||
            meta.generation !== baseline.generation
          )
            throw Object.assign(new Error("Changed base"), {
              code: "BOOTSTRAP_REQUIRED",
            });
          rows = snapshot;
          meta = {
            ...meta,
            lastSyncId: item.value.lastSyncId,
            generation,
            bootstrapComplete: true,
          };
          return item.value;
        }
      } finally {
        await iterator.return({});
      }
    },
  };
  const requests: TransactionBatch[] = [];
  let deltas: DeltaPacket = { lastSyncId: "0", actions: [], hasMore: false };
  const subscriptions: ReturnType<
    typeof deferred<IteratorResult<DeltaPacket>>
  >[] = [];
  let mutation = async (batch: TransactionBatch): Promise<MutateResult> => ({
    success: true,
    generation: meta.generation,
    lastSyncId: String(requests.length),
    results: batch.transactions.map((tx) => ({
      success: true,
      clientTxId: tx.clientTxId,
      syncId: String(requests.length),
    })),
  });
  const transport: TransportAdapter = {
    async *bootstrap() {
      return {
        lastSyncId: "0",
        generation: "generation-b",
      };
    },
    async fetchDeltas() {
      return copy(deltas);
    },
    async mutate(batch) {
      requests.push(copy(batch));
      return mutation(batch);
    },
    onConnectionStateChange() {
      return () => {};
    },
    subscribe() {
      const next = deferred<IteratorResult<DeltaPacket>>();
      subscriptions.push(next);
      return {
        [Symbol.asyncIterator]() {
          return { next: () => next.promise };
        },
        unsubscribe() {
          next.resolve({ done: true, value: undefined });
        },
      };
    },
    async close() {
      for (const next of subscriptions)
        next.resolve({ done: true, value: undefined });
    },
  };
  const options = {
    storage,
    transport,
    models: ["Task"],
    batchDelay: 10,
  };
  const client = createSyncClient(options);
  return {
    client,
    storage,
    requests,
    options,
    mutate(fn: typeof mutation) {
      mutation = fn;
    },
    enqueue(fn: typeof enqueue) {
      enqueue = fn;
    },
    packet(value: DeltaPacket) {
      deltas = value;
    },
  };
}
const insert = (id: string) => ({
  modelName: "Task",
  modelId: id,
  action: "I" as const,
  payload: { id, title: id },
});

test("local edits remain durable during a blocked request and receive a subsequent automatic send", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.client.start();
  const entered = deferred<void>();
  const release = deferred<void>();
  h.mutate(async (batch) => {
    if (h.requests.length === 1) {
      entered.resolve();
      await release.promise;
    }
    return {
      success: true,
      generation: "generation-a",
      lastSyncId: String(h.requests.length),
      results: batch.transactions.map((tx) => ({
        success: true,
        clientTxId: tx.clientTxId,
      })),
    };
  });
  await h.client.mutateAtomic([insert("first")]);
  const sync = h.client.syncNow();
  await entered.promise;
  await h.client.mutateAtomic([insert("second")]);
  assert.equal((await h.storage.getOutbox()).length, 2);
  assert.equal(h.client.getCached("Task", "second")?.title, "second");
  // Its debounce expires while the previous network call remains blocked.
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(h.requests.length, 1);
  release.resolve();
  await sync;
  await eventually(() => h.requests.length === 2);
  assert.equal(h.requests[1]!.transactions[0]!.modelId, "second");
});

test("caller mutation cannot change intent waiting for durable enqueue", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.client.start();
  const entered = deferred<void>();
  const release = deferred<void>();
  h.enqueue(async () => {
    entered.resolve();
    await release.promise;
  });
  const operation = insert("immutable");
  const write = h.client.mutateAtomic([operation]);
  await entered.promise;
  operation.payload.title = "changed by caller";
  release.resolve();
  await write;
  assert.equal((await h.storage.getOutbox())[0]?.payload.title, "immutable");
  assert.equal(h.client.getCached("Task", "immutable")?.title, "immutable");
});

test("atomic mutations preserve operation order when deleting and recreating a row", async (t) => {
  const h = fixture();
  h.options.batchDelay = 60_000;
  t.after(() => h.client.stop());
  await h.storage.put("Task", {
    id: "task",
    title: "Original title",
    note: "Original note",
  });
  await h.client.start();

  const transactions = await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "task",
      action: "U",
      payload: { title: "Edited title", extra: "New field" },
    },
    { modelName: "Task", modelId: "task", action: "D", payload: {} },
    insert("task"),
    {
      modelName: "Task",
      modelId: "task",
      action: "U",
      payload: { title: "Recreated title" },
    },
  ]);

  assert.deepEqual(
    transactions.map((transaction) => transaction.action),
    ["U", "D", "I", "U"],
  );
  assert.deepEqual(await h.storage.getOutbox(), transactions);
  assert.deepEqual(await h.storage.get("Task", "task"), {
    id: "task",
    title: "Original title",
    note: "Original note",
  });
  assert.deepEqual(h.client.getCached("Task", "task"), {
    id: "task",
    title: "Recreated title",
  });
});

for (const responseKind of ["missing", "duplicate", "unknown"] as const) {
  test(`a receipt with ${responseKind} transaction IDs preserves the durable batch`, async (t) => {
    const h = fixture();
    h.options.batchDelay = 60_000;
    t.after(() => h.client.stop());
    await h.client.start();
    await h.client.mutateAtomic([insert("first"), insert("second")]);
    const queued = await h.storage.getOutbox();
    h.mutate(async (batch) => {
      const results = batch.transactions.map((transaction) => ({
        clientTxId: transaction.clientTxId,
        success: true,
      }));
      switch (responseKind) {
        case "missing":
          results.pop();
          break;
        case "duplicate":
          results[1] = results[0]!;
          break;
        case "unknown":
          results[1] = { clientTxId: "unknown", success: true };
          break;
      }
      return {
        success: true,
        generation: "generation-a",
        lastSyncId: "1",
        results,
      };
    });

    await assert.rejects(
      h.client.syncNow(),
      /Incomplete atomic mutation response/,
    );
    assert.deepEqual(await h.storage.getOutbox(), queued);
    assert.equal(h.client.getCached("Task", "first")?.title, "first");
    assert.equal(h.client.getCached("Task", "second")?.title, "second");
  });
}

for (const source of ["delta", "bootstrap"] as const) {
  test(`a remote deletion from ${source} hides pending updates without discarding their intent`, async (t) => {
    const h = fixture();
    h.options.batchDelay = 60_000;
    t.after(() => h.client.stop());
    await h.storage.put("Task", {
      id: "deleted",
      title: "Canonical title",
      note: "Canonical note",
    });
    await h.client.start();
    const first = await h.client.mutateAtomic([
      {
        modelName: "Task",
        modelId: "deleted",
        action: "U",
        payload: { title: "Local title" },
      },
    ]);
    const second = await h.client.mutateAtomic([
      {
        modelName: "Task",
        modelId: "deleted",
        action: "U",
        payload: { note: "Local note" },
      },
    ]);
    assert.deepEqual(h.client.getCached("Task", "deleted"), {
      id: "deleted",
      title: "Local title",
      note: "Local note",
    });
    if (source === "delta") {
      h.packet({
        lastSyncId: "1",
        hasMore: false,
        actions: [
          {
            id: "1",
            modelName: "Task",
            modelId: "deleted",
            action: "D",
            data: {},
          },
        ],
      });
    } else {
      h.options.transport.fetchDeltas = async () => {
        throw Object.assign(new Error("Snapshot required"), {
          code: "BOOTSTRAP_REQUIRED",
        });
      };
    }
    h.mutate(async () => {
      assert.equal(h.client.getCached("Task", "deleted"), null);
      throw new Error("Request unavailable");
    });
    await assert.rejects(h.client.syncNow(), /Request unavailable/);
    assert.deepEqual([...h.client.getIdentityMap("Task").values()], []);
    assert.equal(await h.storage.get("Task", "deleted"), null);
    assert.deepEqual(await h.storage.getOutbox(), [...first, ...second]);

    const rejected: Transaction[] = [];
    h.client.onEvent((event) => {
      if (event.type === "mutationRejected") rejected.push(event.transaction);
    });
    h.mutate(async (batch) => ({
      success: false,
      lastSyncId: h.client.lastSyncId,
      results: batch.transactions.map((tx) => ({
        clientTxId: tx.clientTxId,
        success: false,
        error: "Cannot update a deleted row",
      })),
    }));
    await h.client.syncNow();
    assert.deepEqual(rejected, [...first, ...second]);
    assert.deepEqual(await h.storage.getOutbox(), []);
    assert.deepEqual([...h.client.getIdentityMap("Task").values()], []);
  });
}

test("pending inserts still supply complete rows for later updates in and across batches", async (t) => {
  const h = fixture();
  h.options.batchDelay = 60_000;
  t.after(() => h.client.stop());
  await h.client.start();
  await h.client.mutateAtomic([
    insert("new"),
    {
      modelName: "Task",
      modelId: "new",
      action: "U",
      payload: { note: "First note" },
    },
  ]);
  await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "new",
      action: "U",
      payload: { title: "Later title" },
    },
  ]);
  assert.deepEqual(h.client.getCached("Task", "new"), {
    id: "new",
    title: "Later title",
    note: "First note",
  });
  assert.equal((await h.storage.getOutbox()).length, 3);
  assert.equal(await h.storage.get("Task", "new"), null);
});

test("an update after a pending delete stays hidden until an explicit insert recreates the row", async (t) => {
  const h = fixture();
  h.options.batchDelay = 60_000;
  t.after(() => h.client.stop());
  await h.storage.put("Task", { id: "deleted", title: "Canonical" });
  await h.client.start();
  await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "deleted",
      action: "D",
      payload: {},
    },
    {
      modelName: "Task",
      modelId: "deleted",
      action: "U",
      payload: { note: "Must not recreate a row" },
    },
  ]);
  assert.equal(h.client.getCached("Task", "deleted"), null);
  assert.equal((await h.storage.getOutbox()).length, 2);
  await h.client.mutateAtomic([
    insert("deleted"),
    {
      modelName: "Task",
      modelId: "deleted",
      action: "U",
      payload: { title: "Recreated" },
    },
  ]);
  assert.deepEqual(h.client.getCached("Task", "deleted"), {
    id: "deleted",
    title: "Recreated",
  });
  assert.equal((await h.storage.getOutbox()).length, 4);
});

test("a contradictory partial-success receipt retains the complete immutable action", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.client.start();
  h.mutate(async (batch) => ({
    success: false,
    generation: "generation-a",
    lastSyncId: "1",
    results: batch.transactions.map((tx, index) => ({
      clientTxId: tx.clientTxId,
      success: index === 0,
    })),
  }));
  const transactions = await h.client.mutateAtomic([
    insert("one"),
    insert("two"),
  ]);
  await assert.rejects(h.client.syncNow(), /Non-atomic/);
  assert.deepEqual(
    (await h.storage.getOutbox()).map((row) => row.clientTxId),
    transactions.map((row) => row.clientTxId),
  );
  assert.equal(h.client.getIdentityMap("Task").size, 2);
});

test("an unscoped success receipt cannot acknowledge durable intent", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.client.start();
  h.mutate(async (batch) => ({
    success: true,
    lastSyncId: "0",
    results: batch.transactions.map((tx) => ({
      clientTxId: tx.clientTxId,
      success: true,
    })),
  }));
  await h.client.mutateAtomic([insert("one")]);
  await assert.rejects(h.client.syncNow(), /generation/);
  assert.equal((await h.storage.getOutbox())[0]?.state, "queued");
});

test("snapshot adapters retain the bootstrap cursor and generation", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.storage.setMeta({ bootstrapComplete: false });
  h.options.transport.bootstrap = async function* () {
    yield {
      modelName: "Task",
      data: { id: "canonical", title: "Snapshot" },
    };
    return {
      lastSyncId: "42",
      generation: "generation-b",
    };
  };
  await h.client.start();
  await h.client.syncNow();
  const meta = await h.storage.getMeta();
  assert.equal(meta.lastSyncId, "42");
  assert.equal(meta.generation, "generation-b");
  assert.equal(meta.bootstrapComplete, true);
  assert.equal(h.client.getCached("Task", "canonical")?.title, "Snapshot");
});

test("a snapshot missing its completion fence leaves the prior replica intact", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.storage.put("Task", { id: "confirmed", title: "Keep" });
  await h.storage.setMeta({ bootstrapComplete: false });
  h.options.transport.bootstrap = async function* () {
    yield {
      modelName: "Task",
      data: { id: "partial", title: "Incomplete" },
    };
    return {
      generation: "generation-b",
    };
  };
  await h.client.start();
  await assert.rejects(h.client.syncNow(), /generation\/cursor/);
  assert.equal((await h.storage.getMeta()).generation, "generation-a");
  assert.equal(h.client.getCached("Task", "confirmed")?.title, "Keep");
  assert.equal(h.client.getCached("Task", "partial"), null);
});

for (const field of ["lastSyncId", "generation"] as const) {
  test(`a snapshot cannot overwrite a concurrently changed ${field}`, async (t) => {
    const h = fixture();
    t.after(() => h.client.stop());
    await h.storage.setMeta({ bootstrapComplete: false });
    const baseline = await h.storage.getMeta();
    const entered = deferred<void>();
    const release = deferred<void>();
    h.options.transport.bootstrap = async function* () {
      yield {
        modelName: "Task",
        data: { id: "stale", title: "Stale snapshot" },
      };
      entered.resolve();
      await release.promise;
      return { lastSyncId: "42", generation: "generation-b" };
    };
    await h.client.start();
    const rejected = assert.rejects(h.client.syncNow(), {
      code: "BOOTSTRAP_REQUIRED",
    });
    await entered.promise;
    const update =
      field === "lastSyncId"
        ? { lastSyncId: "7" }
        : { generation: "generation-c" };
    await h.storage.commitSyncBatch(
      [
        {
          type: "put",
          modelName: "Task",
          data: { id: "fresh", title: "Other client" },
        },
      ],
      update,
      baseline,
    );
    release.resolve();
    await rejected;
    assert.deepEqual(await h.storage.getMeta(), { ...baseline, ...update });
    assert.equal(await h.storage.get("Task", "stale"), null);
    assert.deepEqual(await h.storage.get("Task", "fresh"), {
      id: "fresh",
      title: "Other client",
    });
  });
}

test("stopping an unfinished snapshot preserves the replica and permits a fresh bootstrap after restart", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  await h.storage.put("Task", { id: "confirmed", title: "Keep" });
  await h.storage.setMeta({ bootstrapComplete: false });
  const baseline = await h.storage.getMeta();
  const entered = deferred<void>();
  const release = deferred<void>();
  let returned = false;
  h.options.transport.bootstrap = async function* () {
    try {
      yield { modelName: "Task", data: { id: "partial", title: "Incomplete" } };
      entered.resolve();
      await release.promise;
      return { lastSyncId: "42", generation: "generation-b" };
    } finally {
      returned = true;
    }
  };
  const close = h.options.transport.close;
  h.options.transport.close = async () => {
    release.resolve();
    await close();
  };
  await h.client.start();
  const rejected = assert.rejects(h.client.syncNow(), /Bootstrap cancelled/);
  await entered.promise;
  await h.client.stop();
  await rejected;
  assert.equal(returned, true);
  assert.deepEqual(await h.storage.getMeta(), baseline);
  assert.deepEqual(await h.storage.get("Task", "confirmed"), {
    id: "confirmed",
    title: "Keep",
  });
  assert.equal(await h.storage.get("Task", "partial"), null);

  h.options.transport.bootstrap = async function* () {
    yield { modelName: "Task", data: { id: "fresh", title: "Restarted" } };
    return { lastSyncId: "43", generation: "generation-b" };
  };
  await h.client.start();
  await h.client.syncNow();
  assert.equal(h.client.lastSyncId, "43");
  assert.equal(h.client.getCached("Task", "confirmed"), null);
  assert.equal(h.client.getCached("Task", "fresh")?.title, "Restarted");
});

test("a delayed old subscription cannot publish after replacing the replica generation", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  const oldPacket = deferred<IteratorResult<DeltaPacket>>();
  const subscribed = h.options.transport.subscribe;
  let count = 0;
  h.options.transport.subscribe = (options) => {
    if (++count !== 1) return subscribed(options);
    return {
      [Symbol.asyncIterator]() {
        return { next: () => oldPacket.promise };
      },
      // Simulate a buffered network delivery which cannot be cancelled anymore.
      unsubscribe() {},
    };
  };
  h.options.transport.fetchDeltas = async () => {
    throw Object.assign(new Error("Generation replaced"), {
      code: "BOOTSTRAP_REQUIRED",
    });
  };
  await h.client.start();
  await h.client.syncNow();
  assert.equal((await h.storage.getMeta()).generation, "generation-b");
  oldPacket.resolve({
    done: false,
    value: {
      lastSyncId: "999",
      hasMore: false,
      actions: [
        {
          id: "999",
          modelName: "Task",
          modelId: "old",
          action: "I",
          data: { id: "old", title: "Old generation" },
        },
      ],
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(h.client.lastSyncId, "0");
  assert.equal(h.client.getCached("Task", "old"), null);
  assert.equal(await h.storage.get("Task", "old"), null);
});

for (const modelName of ["Unknown", "toString", "constructor", "__proto__"]) {
  test(`an unregistered ${modelName} model cannot enqueue a partial batch or advance the replica`, async (t) => {
    const h = fixture();
    t.after(() => h.client.stop());
    await h.client.start();
    await assert.rejects(
      h.client.mutateAtomic([
        insert("valid"),
        { ...insert("invalid"), modelName },
      ]),
      { message: `Unknown sync model: ${modelName}` },
    );
    assert.deepEqual(await h.storage.getOutbox(), []);
    assert.equal(h.client.getCached("Task", "valid"), null);

    h.packet({
      lastSyncId: "1",
      hasMore: false,
      actions: [
        {
          id: "1",
          modelName,
          modelId: "invalid",
          action: "I",
          data: { id: "invalid" },
        },
      ],
    });
    await assert.rejects(h.client.syncNow(), {
      message: `Unknown sync model: ${modelName}`,
    });
    assert.equal(h.client.lastSyncId, "0");
    assert.equal((await h.storage.getMeta()).lastSyncId, "0");
    assert.equal(await h.storage.get(modelName, "invalid"), null);
  });
}

test("the registered model set is isolated from caller edits before restore and during queued work", async (t) => {
  const h = fixture();
  t.after(() => h.client.stop());
  const models = h.options.models;
  models.splice(0, 1, "Unexpected");
  h.options.models = ["Replacement"];
  const restored: string[] = [];
  const getAll = h.storage.getAll;
  h.storage.getAll = async <T>(model: string): Promise<T[]> => {
    restored.push(model);
    return getAll<T>(model);
  };
  await h.storage.put("Task", { id: "canonical", title: "Restored" });
  await h.client.start();
  assert.deepEqual(restored, ["Task"]);
  assert.equal(h.client.getCached("Task", "canonical")?.title, "Restored");

  const rejected = assert.rejects(
    h.client.mutateAtomic([{ ...insert("invalid"), modelName: "Injected" }]),
    { message: "Unknown sync model: Injected" },
  );
  models.push("Injected");
  h.options.models.push("Injected");
  await rejected;
  const queued = await h.client.mutateAtomic([insert("valid")]);
  assert.deepEqual(await h.storage.getOutbox(), queued);
  assert.equal(h.client.getCached("Task", "valid")?.title, "valid");
});
