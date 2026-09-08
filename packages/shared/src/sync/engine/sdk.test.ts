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
  parseSyncId,
  type BootstrapMetadata,
  type ModelRow,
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
  async commitSyncBatch(
    ops: BatchOperation[],
    meta: Partial<StorageMeta>,
    expected?: Pick<StorageMeta, "lastSyncId" | "generation">,
  ) {
    if (this.failCommit) throw new Error("simulated commit failure");
    if (
      expected &&
      (expected.lastSyncId !== this.meta.lastSyncId ||
        expected.generation !== this.meta.generation)
    )
      throw Object.assign(new Error("Changed base"), {
        code: "BOOTSTRAP_REQUIRED",
      });
    const next = clone(this.rows);
    for (const op of ops) {
      const rows =
        next.get(op.modelName) ?? new Map<string, Record<string, unknown>>();
      if (op.type === "put") rows.set(String(op.data!.id), clone(op.data!));
      else rows.delete(op.id!);
      next.set(op.modelName, rows);
    }
    this.rows = next;
    this.meta = { ...this.meta, ...clone(meta) };
    this.syncCommits++;
  }
  async replaceBootstrap(
    iterator: AsyncGenerator<ModelRow, BootstrapMetadata, unknown>,
    isCurrent: () => boolean,
  ): Promise<BootstrapMetadata> {
    const baseline = clone(this.meta);
    const snapshot = new Map<string, Map<string, Record<string, unknown>>>();
    try {
      while (true) {
        const item = await iterator.next();
        if (!isCurrent()) throw new Error("Bootstrap cancelled");
        if (!item.done) {
          const rows =
            snapshot.get(item.value.modelName) ??
            new Map<string, Record<string, unknown>>();
          rows.set(String(item.value.data.id), clone(item.value.data));
          snapshot.set(item.value.modelName, rows);
          continue;
        }
        const generation = item.value.raw?.generation;
        if (
          item.value.lastSyncId === undefined ||
          typeof generation !== "string" ||
          !generation
        )
          throw new Error("Bootstrap omitted its generation/cursor");
        parseSyncId(item.value.lastSyncId);
        if (
          this.meta.lastSyncId !== baseline.lastSyncId ||
          this.meta.generation !== baseline.generation
        )
          throw Object.assign(new Error("Changed base"), {
            code: "BOOTSTRAP_REQUIRED",
          });
        this.rows = snapshot;
        this.meta = {
          ...this.meta,
          lastSyncId: item.value.lastSyncId,
          generation,
          bootstrapComplete: true,
        };
        return item.value;
      }
    } finally {
      await iterator.return({});
    }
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
  async addToOutboxBatch(txs: Transaction[]) {
    if (this.failEnqueue) throw new Error("simulated enqueue failure");
    this.outbox.push(...clone(txs));
    this.atomicEnqueues++;
  }
  async updateOutboxBatch(
    updates: { clientTxId: string; updates: Partial<Transaction> }[],
  ) {
    for (const update of updates) {
      const tx = this.outbox.find(
        (row) => row.clientTxId === update.clientTxId,
      );
      if (tx) Object.assign(tx, clone(update.updates));
    }
  }
  async removeFromOutboxBatch(ids: string[]) {
    const selected = new Set(ids);
    this.outbox = this.outbox.filter((tx) => !selected.has(tx.clientTxId));
  }
}

function harness(storage = new MemoryStorage()) {
  const requests: TransactionBatch[] = [];
  let packet: DeltaPacket = { actions: [], lastSyncId: "0", hasMore: false };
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
      return { lastSyncId: "0", raw: { generation: "generation-a" } };
    },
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
    onConnectionStateChange: () => () => {},
    async close() {
      onClose();
      for (const close of [...subscriptions]) close();
    },
  };
  const client = createSyncClient({
    storage,
    transport,
    batchDelay: 60_000,
    schema: {
      models: {
        Task: {
          loadStrategy: "instant",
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

test("native SDK restores and projects atomic edits without Array.prototype.toSorted on Hermes", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    Array.prototype,
    "toSorted",
  );
  let h: ReturnType<typeof harness> | undefined;
  Object.defineProperty(Array.prototype, "toSorted", {
    configurable: true,
    writable: true,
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

    const originalRows = h.client.getIdentityMap("Task");
    assert.deepEqual([...originalRows.values()], rows);
    assert.deepEqual(h.client.getCached("Task", "1"), rows[1]);

    const transactions = await h.client.mutateAtomic([
      {
        modelName: "Task",
        modelId: "1",
        action: "U",
        payload: { title: "Edited offline" },
      },
      {
        modelName: "Task",
        modelId: "4",
        action: "I",
        payload: { id: "4", title: "Delta" },
      },
      {
        modelName: "Task",
        modelId: "2",
        action: "D",
        payload: {},
      },
    ]);
    assert.equal(transactions.length, 3);
    assert.equal(new Set(transactions.map((tx) => tx.atomicGroupId)).size, 1);
    assert.equal(h.storage.atomicEnqueues, 1);
    assert.deepEqual(h.storage.outbox, transactions);
    assert.equal(h.requests.length, 0);
    assert.deepEqual(
      [...h.client.getIdentityMap("Task").values()],
      [
        rows[0],
        { id: "1", title: "Edited offline" },
        { id: "4", title: "Delta" },
      ],
    );
    assert.equal(h.client.getCached("Task", "2"), null);
    assert.deepEqual(await h.storage.getAll("Task"), rows);
    assert.deepEqual([...originalRows.values()], rows);
  } finally {
    try {
      await h?.client.stop();
    } finally {
      if (descriptor)
        Object.defineProperty(Array.prototype, "toSorted", descriptor);
      else Reflect.deleteProperty(Array.prototype, "toSorted");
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
  h.setPacket({
    actions: actions.slice(0, 65),
    lastSyncId: "65",
    hasMore: false,
  });
  await h.client.syncNow();
  assert.equal(
    h.storage.outbox.length,
    130,
    "a partial echo must not split the group",
  );
  h.setPacket({
    actions: actions.slice(65),
    lastSyncId: "130",
    hasMore: false,
  });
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
  await h.client.mutateAtomic([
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
    hasMore: false,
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
    hasMore: false,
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
  next.setPacket({ lastSyncId: "99", actions: [], hasMore: false });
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
  next.setPacket({ lastSyncId: "100", actions: [], hasMore: false });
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
