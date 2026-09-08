import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSyncClient,
  type StorageAdapter,
  type StorageMeta,
  type BatchOperation,
  type TransportAdapter,
} from "@liaoran/sync/client";
import {
  computeSchemaHash,
  ModelRegistry,
  type SchemaDefinition,
  type DeltaPacket,
  type SyncAction,
  type Transaction,
  type TransactionBatch,
  type MutateResult,
} from "@liaoran/sync/core";

const clone = <T>(value: T): T => structuredClone(value);

class MemoryStorage implements StorageAdapter {
  rows = new Map<string, Map<string, Record<string, unknown>>>();
  outbox: Transaction[] = [];
  meta: StorageMeta = {
    lastSyncId: "0",
    clientId: "sdk-test-client",
    generation: "generation-a",
  };
  atomicEnqueues = 0;
  syncCommits = 0;
  failEnqueue = false;
  failCommit = false;
  async open() {}
  async close() {}
  async get<T>(model: string, id: string): Promise<T | null> {
    return clone(this.rows.get(model)?.get(id) ?? null) as T | null;
  }
  async getAll<T>(model: string): Promise<T[]> {
    return clone([...(this.rows.get(model)?.values() ?? [])]) as T[];
  }
  async put<T extends Record<string, unknown>>(model: string, row: T) {
    const rows = this.rows.get(model) ?? new Map();
    rows.set(String(row.id), clone(row));
    this.rows.set(model, rows);
  }
  async delete(model: string, id: string) {
    this.rows.get(model)?.delete(id);
  }
  async getByIndex<T>(): Promise<T[]> {
    return [];
  }
  async writeBatch(ops: BatchOperation[]) {
    for (const op of ops) {
      if (op.type === "put" && op.data) await this.put(op.modelName, op.data);
      else if (op.type === "delete" && op.id)
        await this.delete(op.modelName, op.id);
    }
  }
  async commitSyncBatch(ops: BatchOperation[], meta: Partial<StorageMeta>) {
    if (this.failCommit) throw new Error("simulated commit failure");
    await this.writeBatch(ops);
    await this.setMeta(meta);
    this.syncCommits++;
  }
  async getMeta() {
    return clone(this.meta);
  }
  async setMeta(meta: Partial<StorageMeta>) {
    this.meta = { ...this.meta, ...clone(meta) };
  }
  async getOutbox() {
    return clone(this.outbox);
  }
  async addToOutbox(tx: Transaction) {
    this.outbox.push(clone(tx));
  }
  async addToOutboxBatch(txs: Transaction[]) {
    if (this.failEnqueue) throw new Error("simulated enqueue failure");
    this.outbox.push(...clone(txs));
    this.atomicEnqueues++;
  }
  async updateOutboxTransaction(id: string, updates: Partial<Transaction>) {
    const tx = this.outbox.find((row) => row.clientTxId === id);
    if (tx) Object.assign(tx, clone(updates));
  }
  async updateOutboxBatch(
    updates: { clientTxId: string; updates: Partial<Transaction> }[],
  ) {
    for (const row of updates)
      await this.updateOutboxTransaction(row.clientTxId, row.updates);
  }
  async removeFromOutbox(id: string) {
    this.outbox = this.outbox.filter((tx) => tx.clientTxId !== id);
  }
  async removeFromOutboxBatch(ids: string[]) {
    const selected = new Set(ids);
    this.outbox = this.outbox.filter((tx) => !selected.has(tx.clientTxId));
  }
  async clear(options?: { preserveOutbox?: boolean }) {
    this.rows.clear();
    if (!options?.preserveOutbox) this.outbox = [];
  }
  async count(model: string) {
    return this.rows.get(model)?.size ?? 0;
  }
}

function harness(storage = new MemoryStorage()) {
  const requests: TransactionBatch[] = [];
  let packet: DeltaPacket = { actions: [], lastSyncId: "0" };
  let mutate: (batch: TransactionBatch) => Promise<MutateResult> = async (
    batch,
  ) => ({
    success: true,
    generation: storage.meta.generation,
    lastSyncId: String(batch.transactions.length),
    results: batch.transactions.map((tx, index) => ({
      clientTxId: tx.clientTxId,
      success: true,
      syncId: String(index + 1),
    })),
  });
  const subscriptions = new Set<() => void>();
  let onClose = () => {};
  const transport: TransportAdapter = {
    async *bootstrap() {
      return { lastSyncId: "0", subscribedSyncGroups: [] };
    },
    async *batchLoad() {},
    async mutate(batch) {
      requests.push(clone(batch));
      return mutate(batch);
    },
    async fetchDeltas() {
      return clone(packet);
    },
    subscribe() {
      let done = false;
      let resolve: ((value: IteratorResult<DeltaPacket>) => void) | undefined;
      const close = () => {
        done = true;
        resolve?.({ done: true, value: undefined });
        subscriptions.delete(close);
      };
      subscriptions.add(close);
      const iterator = {
        next(): Promise<IteratorResult<DeltaPacket>> {
          return done
            ? Promise.resolve({ done: true, value: undefined })
            : new Promise((next) => {
                resolve = next;
              });
        },
        async return() {
          close();
          return { done: true as const, value: undefined };
        },
      };
      return { [Symbol.asyncIterator]: () => iterator, unsubscribe: close };
    },
    getConnectionState: () => "disconnected",
    onConnectionStateChange: () => () => {},
    async close() {
      onClose();
      for (const close of [...subscriptions]) close();
    },
  };
  const client = createSyncClient({
    storage,
    transport,
    bootstrapMode: "local",
    batchDelay: 60_000,
    schema: {
      models: {
        Task: {
          loadStrategy: "instant",
          fields: { id: {}, title: {}, note: {} },
        },
      },
    },
  });
  return {
    client,
    storage,
    requests,
    setMutate(fn: typeof mutate) {
      mutate = fn;
    },
    setPacket(next: DeltaPacket) {
      packet = next;
    },
    setClose(fn: () => void) {
      onClose = fn;
    },
  };
}

test("native SDK starts and sorts without Array.prototype.toSorted on Hermes", async () => {
  const schema: SchemaDefinition = {
    models: {
      Task: {
        loadStrategy: "instant",
        fields: { title: {}, id: {}, note: {} },
        indexes: [{ fields: ["title", "id"] }, { fields: ["id"] }],
      },
      Project: {
        loadStrategy: "instant",
        fields: { title: {}, id: {} },
      },
    },
  };
  const originalSchema = JSON.stringify(schema);
  const expectedHash = computeSchemaHash(schema);
  // Preserve the unpatched SDK's hash while changing the sorting implementation.
  assert.equal(expectedHash, "40eeafd63f42903c");
  const descriptor = Object.getOwnPropertyDescriptor(
    Array.prototype,
    "toSorted",
  )!;
  let h: ReturnType<typeof harness> | undefined;
  Object.defineProperty(Array.prototype, "toSorted", {
    ...descriptor,
    value: undefined,
  });
  try {
    h = harness();
    const rows = [
      { id: "3", title: "Charlie" },
      { id: "1", title: "Alpha" },
      { id: "2", title: "Bravo" },
    ];
    for (const row of rows) await h.storage.put("Task", row);
    await h.client.start();

    const registry = new ModelRegistry(schema);
    assert.equal(registry.getSchemaHash(), expectedHash);
    assert.equal(computeSchemaHash(schema), expectedHash);
    assert.deepEqual(registry.getPropertyNames("Task"), [
      "id",
      "note",
      "title",
    ]);
    assert.deepEqual(ModelRegistry.getPropertyNames("UnregisteredTask"), []);
    assert.equal(JSON.stringify(schema), originalSchema);

    const originalRows = await h.client.getAll("Task");
    assert.deepEqual(originalRows, rows);
    const ascending = await h.client.query<(typeof rows)[number]>("Task", {
      includeArchived: true,
      orderBy: (a, b) => a.title.localeCompare(b.title),
    });
    assert.deepEqual(
      ascending.data.map((row) => row.id),
      ["1", "2", "3"],
    );
    const descending = await h.client.query<(typeof rows)[number]>("Task", {
      orderBy: (a, b) => b.title.localeCompare(a.title),
    });
    assert.deepEqual(
      descending.data.map((row) => row.id),
      ["3", "2", "1"],
    );
    assert.deepEqual(await h.client.getAll("Task"), rows);
    assert.deepEqual(originalRows, rows);
  } finally {
    try {
      await h?.client.stop();
    } finally {
      Object.defineProperty(Array.prototype, "toSorted", descriptor);
    }
  }
});

test("native SDK persists and sends an atomic group without splitting at its normal batch limit", async (t) => {
  const h = harness();
  t.after(() => h.client.stop());
  await h.client.start();
  const transactions = await h.client.mutateAtomic(
    Array.from({ length: 130 }, (_, index) => ({
      modelName: "Task",
      modelId: String(index),
      action: "I" as const,
      payload: { id: String(index), title: "Task " + index },
    })),
  );
  assert.equal(h.storage.atomicEnqueues, 1);
  assert.equal(new Set(transactions.map((tx) => tx.atomicGroupId)).size, 1);
  await h.client.syncNow();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0]!.transactions.length, 130);
  assert.equal(h.requests[0]!.batchId, transactions[0]!.atomicGroupId);
  assert.equal(
    h.storage.outbox.length,
    130,
    "HTTP success alone cannot complete the group",
  );
  const actions: SyncAction[] = transactions.map((tx, index) => ({
    id: String(index + 1),
    modelName: "Task",
    modelId: tx.modelId,
    action: "I",
    data: tx.payload,
    clientTxId: tx.clientTxId,
    clientId: tx.clientId,
  }));
  h.setPacket({ actions: actions.slice(0, 65), lastSyncId: "65" });
  await h.client.syncNow();
  assert.equal(
    h.storage.outbox.length,
    130,
    "a partial echo must not split the group",
  );
  h.setPacket({ actions: actions.slice(65), lastSyncId: "130" });
  await h.client.syncNow();
  assert.equal(h.storage.outbox.length, 0);
});

test("native SDK does not publish optimistic rows when atomic persistence fails", async (t) => {
  const h = harness();
  t.after(() => h.client.stop());
  await h.client.start();
  h.storage.failEnqueue = true;
  await assert.rejects(
    h.client.mutateAtomic([
      {
        modelName: "Task",
        modelId: "1",
        action: "I",
        payload: { id: "1", title: "No" },
      },
    ]),
    /enqueue failure/,
  );
  assert.equal(h.client.getCached("Task", "1"), null);
  assert.equal(h.storage.outbox.length, 0);
});

test("native SDK retries the same atomic identity and payload after an ambiguous transport failure", async (t) => {
  const h = harness();
  t.after(() => h.client.stop());
  await h.client.start();
  h.setMutate(async () => {
    throw new Error("response lost");
  });
  await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "1",
      action: "I",
      payload: { id: "1", title: "Retry" },
    },
  ]);
  await assert.rejects(h.client.syncNow(), /response lost/);
  const first = h.requests[0]!;
  h.setMutate(async (batch) => ({
    success: true,
    generation: "generation-a",
    lastSyncId: "1",
    results: batch.transactions.map((tx) => ({
      clientTxId: tx.clientTxId,
      success: true,
      syncId: "1",
    })),
  }));
  await h.client.syncNow();
  const retry = h.requests.at(-1)!;
  assert.equal(retry.batchId, first.batchId);
  assert.deepEqual(
    retry.transactions.map(({ clientTxId, payload, atomicGroupId }) => ({
      clientTxId,
      payload,
      atomicGroupId,
    })),
    first.transactions.map(({ clientTxId, payload, atomicGroupId }) => ({
      clientTxId,
      payload,
      atomicGroupId,
    })),
  );
});

test("native SDK rejects an entire action and restores confirmed rows", async (t) => {
  const h = harness();
  await h.storage.put("Task", { id: "1", title: "Before", note: "keep" });
  t.after(() => h.client.stop());
  await h.client.start();
  h.setMutate(async (batch) => ({
    success: false,
    lastSyncId: "0",
    results: batch.transactions.map((tx) => ({
      clientTxId: tx.clientTxId,
      success: false,
      error: "denied",
    })),
  }));
  const txs = await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "1",
      action: "U",
      payload: { title: "After" },
    },
    {
      modelName: "Task",
      modelId: "2",
      action: "I",
      payload: { id: "2", title: "New" },
    },
  ]);
  assert.deepEqual(
    txs[0]!.original,
    { title: "Before" },
    "update rollback data stays compact",
  );
  await h.client.syncNow();
  assert.equal(h.storage.outbox.length, 0);
  assert.deepEqual(h.client.getCached("Task", "1"), {
    id: "1",
    title: "Before",
    note: "keep",
  });
  assert.equal(h.client.getCached("Task", "2"), null);
});

test("native SDK advances neither memory nor durable cursor after a failed canonical commit", async (t) => {
  const h = harness();
  t.after(() => h.client.stop());
  await h.client.start();
  h.storage.failCommit = true;
  h.setPacket({
    lastSyncId: "1",
    actions: [
      {
        id: "1",
        modelName: "Task",
        modelId: "1",
        action: "I",
        data: { id: "1", title: "Remote" },
      },
    ],
  });
  await assert.rejects(h.client.syncNow(), /commit failure/);
  assert.equal(h.client.lastSyncId, "0");
  assert.equal(h.storage.meta.lastSyncId, "0");
  assert.equal(await h.storage.get("Task", "1"), null);
  h.storage.failCommit = false;
  await h.client.syncNow();
  assert.equal(h.client.lastSyncId, "1");
  assert.deepEqual(h.client.getCached("Task", "1"), {
    id: "1",
    title: "Remote",
  });
});

test("native SDK applies its own authoritative normalized echo", async (t) => {
  const h = harness();
  t.after(() => h.client.stop());
  await h.client.start();
  const [tx] = await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "1",
      action: "I",
      payload: { id: "1", title: "raw" },
    },
  ]);
  await h.client.syncNow();
  h.setPacket({
    lastSyncId: "1",
    actions: [
      {
        id: "1",
        modelName: "Task",
        modelId: "1",
        action: "I",
        data: { id: "1", title: "Normalized", note: "server default" },
        clientId: tx!.clientId,
        clientTxId: tx!.clientTxId,
      },
    ],
  });
  await h.client.syncNow();
  assert.deepEqual(h.client.getCached("Task", "1"), {
    id: "1",
    title: "Normalized",
    note: "server default",
  });
});

test("native SDK cannot complete an old-generation receipt against a newer cursor", async (t) => {
  const first = harness();
  await first.client.start();
  await first.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "1",
      action: "I",
      payload: { id: "1", title: "Offline" },
    },
  ]);
  await first.client.syncNow();
  await first.client.stop();
  const oldId = first.storage.outbox[0]!.clientTxId;
  first.storage.meta.generation = "generation-b";
  first.storage.meta.lastSyncId = "99";
  const next = harness(first.storage);
  t.after(() => next.client.stop());
  next.setPacket({ lastSyncId: "99", actions: [] });
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  next.setMutate(async (batch) => {
    entered();
    await barrier;
    return {
      success: true,
      generation: "generation-b",
      lastSyncId: "100",
      results: batch.transactions.map((tx) => ({
        clientTxId: tx.clientTxId,
        success: true,
        syncId: "100",
      })),
    };
  });
  await next.client.start();
  await started;
  assert.equal(next.storage.outbox.length, 1);
  assert.equal(next.requests[0]!.transactions[0]!.clientTxId, oldId);
  release();
  await next.client.syncNow();
  assert.equal(next.storage.outbox[0]!.syncGeneration, "generation-b");
  next.setPacket({ lastSyncId: "100", actions: [] });
  await next.client.syncNow();
  assert.equal(next.storage.outbox.length, 0);
});

test("native SDK stop cancels transport before waiting for its in-flight mutation", async () => {
  const h = harness();
  await h.client.start();
  let entered!: () => void;
  let reject!: (error: Error) => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  h.setMutate(async () => {
    entered();
    return new Promise<MutateResult>((_resolve, onReject) => {
      reject = onReject;
    });
  });
  h.setClose(() => reject?.(new Error("transport closed")));
  await h.client.mutateAtomic([
    {
      modelName: "Task",
      modelId: "1",
      action: "I",
      payload: { id: "1", title: "Pending" },
    },
  ]);
  const send = h.client.syncNow().catch(() => {});
  await started;
  await h.client.stop();
  await send;
  assert.equal(
    h.storage.outbox.length,
    1,
    "cancellation must retain durable intent",
  );
});
