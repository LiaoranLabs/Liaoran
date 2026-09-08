import type {
  BatchOperation,
  StorageAdapter,
  StorageMeta,
  StorageOptions,
} from "@liaoran/sync/client";
import {
  compareSyncId,
  parseSyncId,
  type BootstrapMetadata,
  type ModelRow,
  type SyncAction,
  type Transaction,
} from "@liaoran/sync/core";
import {
  fromSyncModelRow,
  syncModelName,
  SYNC_PROTOCOL_VERSION,
  toSyncMutationRequest,
} from "../sync/engine/protocol.ts";
import { randomUUID } from "../util/uuid.ts";
import type { LocalSqliteAdapter, LocalSqlStatement } from "./types.ts";

export const REPLICA_FORMAT_VERSION = 1;

type ReplicaState = {
  cursor: string;
  first_cursor: string | null;
  generation: string | null;
  client_id: string;
  bootstrap_complete: number;
  last_sync_at: number | null;
  updated_at: number | null;
};
type PendingBatch = { batchId: string; transactions: Transaction[] };
type SnapshotLockManager = {
  request<T>(
    name: string,
    options: { ifAvailable?: boolean },
    callback: (lock: unknown | null) => Promise<T>,
  ): Promise<T>;
};

function snapshotLocks(): SnapshotLockManager | undefined {
  return (globalThis as { navigator?: { locks?: SnapshotLockManager } })
    .navigator?.locks;
}

function snapshotLockName(snapshotId: string): string {
  return `liaoran:replica-snapshot:${snapshotId}`;
}

// A canonical document store, a typed checkpoint and one row per atomic action.
const DDL: LocalSqlStatement[] = [
  {
    sql: "CREATE TABLE IF NOT EXISTS replica_documents (entity TEXT NOT NULL, record_id TEXT NOT NULL, document_json TEXT NOT NULL, PRIMARY KEY(entity,record_id)) WITHOUT ROWID",
  },
  {
    sql: "CREATE TABLE IF NOT EXISTS replica_state (singleton INTEGER PRIMARY KEY CHECK(singleton=1), format_version INTEGER NOT NULL, protocol_version TEXT NOT NULL, client_id TEXT NOT NULL, generation TEXT, cursor TEXT NOT NULL DEFAULT '0', first_cursor TEXT, bootstrap_complete INTEGER NOT NULL DEFAULT 0 CHECK(bootstrap_complete IN (0,1)), last_sync_at INTEGER, updated_at INTEGER)",
  },
  {
    sql: "CREATE TABLE IF NOT EXISTS replica_batches (position INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL UNIQUE, transactions_json TEXT NOT NULL CHECK(json_valid(transactions_json) AND json_type(transactions_json)='array' AND json_array_length(transactions_json)>0))",
  },
  {
    sql: "CREATE TABLE IF NOT EXISTS replica_snapshot (snapshot_id TEXT NOT NULL, entity TEXT NOT NULL, record_id TEXT NOT NULL, document_json TEXT NOT NULL, PRIMARY KEY(snapshot_id,entity,record_id)) WITHOUT ROWID",
  },
];

/** SQLite persistence only. Scheduling, outbox state and rebase belong to the SDK. */
export class SqliteSyncStorage implements StorageAdapter {
  private tail: Promise<unknown> = Promise.resolve();
  private opened = false;
  private epoch = 0;
  private metadata: StorageMeta = {
    lastSyncId: "0",
    bootstrapComplete: false,
  };
  private pending = 0;
  readonly adapter: LocalSqliteAdapter;
  constructor(adapter: LocalSqliteAdapter) {
    this.adapter = adapter;
  }

  get cachedMeta(): StorageMeta {
    return { ...this.metadata };
  }
  get pendingCount(): number {
    return this.pending;
  }

  private run<T>(action: () => Promise<T>): Promise<T> {
    const next = this.tail.then(action, action);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async open(_options: StorageOptions = {}): Promise<void> {
    return this.run(async () => {
      if (!this.opened) {
        await this.adapter.open();
        const objects = (
          await this.adapter.select<{
            name: string;
            type: "table" | "view" | "trigger";
          }>(
            "SELECT name, type FROM sqlite_master WHERE type IN ('table','view','trigger') ORDER BY CASE type WHEN 'trigger' THEN 0 WHEN 'view' THEN 1 ELSE 2 END",
          )
        ).filter(({ name }) => !name.startsWith("sqlite_"));
        const version = objects.some(({ name }) => name === "replica_state")
          ? (
              await this.adapter.select<{
                format_version: number;
                protocol_version: string;
              }>(
                "SELECT format_version,protocol_version FROM replica_state WHERE singleton=1",
              )
            )[0]
          : undefined;
        const rebuild =
          objects.length > 0 &&
          (version?.format_version !== REPLICA_FORMAT_VERSION ||
            version.protocol_version !== SYNC_PROTOCOL_VERSION);
        const initialize = (): Promise<void> =>
          this.adapter.transaction(async () => {
            if (rebuild) {
              // This adapter owns one user's local replica, never the server DB.
              // Pre-release format changes intentionally discard incompatible
              // cached rows and pending edits; the SDK will bootstrap afresh.
              await this.adapter.exec(
                objects.map(({ name, type }) => ({
                  sql: `DROP ${type.toUpperCase()} IF EXISTS "${name.replaceAll('"', '""')}"`,
                })),
              );
            }
            await this.adapter.exec(DDL);
            await this.adapter.exec([
              {
                sql: "INSERT OR IGNORE INTO replica_state (singleton,format_version,protocol_version,client_id) VALUES (1,?,?,?)",
                params: [
                  REPLICA_FORMAT_VERSION,
                  SYNC_PROTOCOL_VERSION,
                  randomUUID(),
                ],
              },
            ]);
          });
        if (rebuild) {
          const foreignKeys =
            (
              await this.adapter.select<{ foreign_keys: number }>(
                "PRAGMA foreign_keys",
              )
            )[0]?.foreign_keys === 1;
          // SQLite ignores foreign_keys changes made inside a transaction.
          await this.adapter.execRaw("PRAGMA foreign_keys=OFF");
          try {
            await initialize();
          } finally {
            await this.adapter.execRaw(
              `PRAGMA foreign_keys=${foreignKeys ? "ON" : "OFF"}`,
            );
          }
        } else {
          await initialize();
        }
        await this.reclaimSnapshots();
        this.opened = true;
      }
      await this.refresh();
    });
  }

  private async reclaimSnapshots(): Promise<void> {
    const locks = snapshotLocks();
    if (!locks) {
      // Native replicas have one owner. A browser without Web Locks cannot
      // distinguish an abandoned snapshot from another tab's active one.
      if ("document" in globalThis || "WorkerGlobalScope" in globalThis) return;
      await this.adapter.exec([{ sql: "DELETE FROM replica_snapshot" }]);
      return;
    }
    const snapshots = await this.adapter.select<{ snapshot_id: string }>(
      "SELECT DISTINCT snapshot_id FROM replica_snapshot",
    );
    for (const { snapshot_id: snapshotId } of snapshots) {
      // Acquire before writing, and never wait for an active bootstrap's lock.
      await locks.request(
        snapshotLockName(snapshotId),
        { ifAvailable: true },
        async (lock) => {
          if (!lock) return;
          await this.adapter.exec([
            {
              sql: "DELETE FROM replica_snapshot WHERE snapshot_id=?",
              params: [snapshotId],
            },
          ]);
        },
      );
    }
  }

  async close(): Promise<void> {
    this.epoch++;
    return this.run(async () => {
      await this.adapter.close();
      this.opened = false;
    });
  }

  async get<T>(modelName: string, id: string): Promise<T | null> {
    syncModelName(modelName);
    return this.run(async () => {
      const rows = await this.adapter.select<{ document_json: string }>(
        "SELECT document_json FROM replica_documents WHERE entity=? AND record_id=?",
        [modelName, id],
      );
      return rows[0] ? (JSON.parse(rows[0].document_json) as T) : null;
    });
  }
  async getAll<T>(modelName: string): Promise<T[]> {
    syncModelName(modelName);
    return this.run(async () => {
      const rows = await this.adapter.select<{ document_json: string }>(
        "SELECT document_json FROM replica_documents WHERE entity=? ORDER BY record_id",
        [modelName],
      );
      return rows.map((row) => JSON.parse(row.document_json) as T);
    });
  }
  async count(modelName: string): Promise<number> {
    syncModelName(modelName);
    return this.run(async () => {
      const rows = await this.adapter.select<{ n: number }>(
        "SELECT count(*) AS n FROM replica_documents WHERE entity=?",
        [modelName],
      );
      return Number(rows[0]?.n ?? 0);
    });
  }
  async getByIndex<T>(
    modelName: string,
    index: string,
    key: unknown,
  ): Promise<T[]> {
    const rows = await this.getAll<Record<string, unknown>>(modelName);
    return rows.filter((row) => row[index] === key) as T[];
  }
  put<T extends Record<string, unknown>>(
    modelName: string,
    row: T,
  ): Promise<void> {
    return this.writeBatch([{ type: "put", modelName, data: row }]);
  }
  delete(modelName: string, id: string): Promise<void> {
    return this.writeBatch([{ type: "delete", modelName, id }]);
  }
  private modelStatements(ops: BatchOperation[]): LocalSqlStatement[] {
    return ops.map((op) => {
      const modelName = syncModelName(op.modelName);
      if (op.type === "delete")
        return {
          sql: "DELETE FROM replica_documents WHERE entity=? AND record_id=?",
          params: [modelName, op.id!],
        };
      const row = op.data!;
      fromSyncModelRow(modelName, row);
      return {
        sql: "INSERT INTO replica_documents (entity,record_id,document_json) VALUES (?,?,?) ON CONFLICT(entity,record_id) DO UPDATE SET document_json=excluded.document_json",
        params: [modelName, row.id as string, JSON.stringify(row)],
      };
    });
  }
  async writeBatch(ops: BatchOperation[]): Promise<void> {
    const statements = this.modelStatements(ops);
    return this.run(() =>
      this.adapter.transaction(() => this.adapter.exec(statements)),
    );
  }

  private async readMeta(): Promise<StorageMeta> {
    const rows = await this.adapter.select<ReplicaState>(
      "SELECT * FROM replica_state WHERE singleton=1",
    );
    const row = rows[0];
    if (!row) throw new Error("Local replica checkpoint is missing");
    const meta: StorageMeta = {
      lastSyncId: row.cursor,
      firstSyncId: row.first_cursor ?? undefined,
      generation: row.generation ?? undefined,
      clientId: row.client_id,
      bootstrapComplete: row.bootstrap_complete === 1,
      lastSyncAt: row.last_sync_at ?? undefined,
      updatedAt: row.updated_at ?? undefined,
    };
    parseSyncId(meta.lastSyncId);
    return meta;
  }
  private writeMeta(meta: StorageMeta): Promise<void> {
    parseSyncId(meta.lastSyncId);
    return this.adapter.exec([
      {
        sql: "UPDATE replica_state SET client_id=?,generation=?,cursor=?,first_cursor=?,bootstrap_complete=?,last_sync_at=?,updated_at=? WHERE singleton=1",
        params: [
          meta.clientId ?? randomUUID(),
          meta.generation ?? null,
          meta.lastSyncId,
          meta.firstSyncId ?? null,
          meta.bootstrapComplete ? 1 : 0,
          meta.lastSyncAt ?? null,
          meta.updatedAt ?? null,
        ],
      },
    ]);
  }
  private async refresh(): Promise<void> {
    this.metadata = await this.readMeta();
    const rows = await this.adapter.select<{ n: number }>(
      "SELECT coalesce(sum(json_array_length(transactions_json)),0) AS n FROM replica_batches",
    );
    this.pending = Number(rows[0]?.n ?? 0);
  }
  async getMeta(): Promise<StorageMeta> {
    return this.run(() => this.readMeta());
  }
  async setMeta(meta: Partial<StorageMeta>): Promise<void> {
    return this.run(async () => {
      await this.adapter.transaction(async () => {
        await this.writeMeta({ ...(await this.readMeta()), ...meta });
      });
      await this.refresh();
    });
  }
  private async readBatches(): Promise<PendingBatch[]> {
    const rows = await this.adapter.select<{
      batch_id: string;
      transactions_json: string;
    }>(
      "SELECT batch_id,transactions_json FROM replica_batches ORDER BY position",
    );
    return rows.map((row) => ({
      batchId: row.batch_id,
      transactions: JSON.parse(row.transactions_json) as Transaction[],
    }));
  }
  private async readOutbox(): Promise<Transaction[]> {
    const batches = await this.readBatches();
    return batches.flatMap((batch) => batch.transactions);
  }
  getOutbox(): Promise<Transaction[]> {
    return this.run(() => this.readOutbox());
  }
  addToOutbox(tx: Transaction): Promise<void> {
    return this.addToOutboxBatch([tx]);
  }
  async addToOutboxBatch(transactions: Transaction[]): Promise<void> {
    return this.run(async () => {
      await this.adapter.transaction(async () => {
        const groups = new Map<string, Transaction[]>();
        const ids = new Set(
          (await this.readOutbox()).map((tx) => tx.clientTxId),
        );
        for (const tx of transactions) {
          if (ids.has(tx.clientTxId))
            throw new Error("Duplicate local mutation ID");
          ids.add(tx.clientTxId);
          const batchId = tx.atomicGroupId ?? tx.clientTxId;
          const group = groups.get(batchId) ?? [];
          group.push(tx);
          groups.set(batchId, group);
        }
        for (const [batchId, group] of groups) {
          if (group.some((tx) => (tx.atomicGroupSize ?? 1) !== group.length))
            throw new Error("Incomplete local mutation batch");
          toSyncMutationRequest({ batchId, transactions: group });
        }
        await this.adapter.exec(
          [...groups].map(([batchId, group]) => ({
            sql: "INSERT INTO replica_batches(batch_id,transactions_json) VALUES (?,?)",
            params: [batchId, JSON.stringify(group)],
          })),
        );
      });
      await this.refresh();
    });
  }
  updateOutboxTransaction(
    clientTxId: string,
    updates: Partial<Transaction>,
  ): Promise<void> {
    return this.updateOutboxBatch([{ clientTxId, updates }]);
  }
  async updateOutboxBatch(
    updates: { clientTxId: string; updates: Partial<Transaction> }[],
  ): Promise<void> {
    return this.run(async () => {
      await this.adapter.transaction(async () => {
        const batches = await this.readBatches();
        const transactionsById = new Map<
          string,
          { transaction: Transaction; batch: PendingBatch }
        >();
        for (const batch of batches) {
          for (const transaction of batch.transactions) {
            transactionsById.set(transaction.clientTxId, {
              transaction,
              batch,
            });
          }
        }
        const changedBatches = new Set<PendingBatch>();
        const statements: LocalSqlStatement[] = [];
        for (const update of updates) {
          const entry = transactionsById.get(update.clientTxId);
          if (!entry) continue;
          const next = { ...entry.transaction, ...update.updates };
          if (
            next.clientTxId !== entry.transaction.clientTxId ||
            next.atomicGroupId !== entry.transaction.atomicGroupId ||
            next.atomicGroupSize !== entry.transaction.atomicGroupSize
          )
            throw new Error(
              "Cannot change a persisted mutation's batch identity",
            );
          Object.assign(entry.transaction, update.updates);
          changedBatches.add(entry.batch);
        }
        for (const batch of changedBatches)
          statements.push({
            sql: "UPDATE replica_batches SET transactions_json=? WHERE batch_id=?",
            params: [JSON.stringify(batch.transactions), batch.batchId],
          });
        await this.adapter.exec(statements);
        await this.confirmCovered(await this.readMeta());
      });
      await this.refresh();
    });
  }
  removeFromOutbox(clientTxId: string): Promise<void> {
    return this.removeFromOutboxBatch([clientTxId]);
  }
  async removeFromOutboxBatch(clientTxIds: string[]): Promise<void> {
    return this.run(async () => {
      await this.adapter.transaction(async () => {
        const ids = new Set(clientTxIds);
        const statements: LocalSqlStatement[] = [];
        for (const batch of await this.readBatches()) {
          const removed = batch.transactions.filter((tx) =>
            ids.has(tx.clientTxId),
          );
          if (!removed.length) continue;
          if (removed.length !== batch.transactions.length)
            throw new Error("Cannot remove part of an atomic mutation batch");
          statements.push({
            sql: "DELETE FROM replica_batches WHERE batch_id=?",
            params: [batch.batchId],
          });
        }
        await this.adapter.exec(statements);
      });
      await this.refresh();
    });
  }
  private async confirmCovered(meta: StorageMeta): Promise<void> {
    const statements: LocalSqlStatement[] = [];
    for (const batch of await this.readBatches()) {
      const covered = batch.transactions.every(
        (tx) =>
          tx.state === "awaitingSync" &&
          tx.syncGeneration === meta.generation &&
          tx.syncGeneration !== undefined &&
          tx.syncIdNeededForCompletion !== undefined &&
          compareSyncId(tx.syncIdNeededForCompletion, meta.lastSyncId) <= 0,
      );
      if (!covered) continue;
      statements.push({
        sql: "DELETE FROM replica_batches WHERE batch_id=?",
        params: [batch.batchId],
      });
    }
    await this.adapter.exec(statements);
  }
  async commitSyncBatch(
    ops: BatchOperation[],
    meta: Partial<StorageMeta>,
    _actions: SyncAction[],
    expected?: { lastSyncId: string; generation?: string },
  ): Promise<void> {
    const statements = this.modelStatements(ops);
    return this.run(async () => {
      await this.adapter.transaction(async () => {
        const previous = await this.readMeta();
        if (
          expected &&
          (previous.lastSyncId !== expected.lastSyncId ||
            previous.generation !== expected.generation)
        ) {
          throw Object.assign(
            new Error("Another client advanced the local sync base"),
            { code: "BOOTSTRAP_REQUIRED" },
          );
        }
        const next = { ...previous, ...meta };
        await this.adapter.exec(statements);
        await this.writeMeta(next);
        await this.confirmCovered(next);
      });
      await this.refresh();
    });
  }
  async replaceBootstrap(
    iterator: AsyncGenerator<ModelRow, BootstrapMetadata, unknown>,
    isCurrent: () => boolean,
    metaBase: Partial<StorageMeta>,
  ): Promise<BootstrapMetadata> {
    const snapshotId = randomUUID();
    const epoch = this.epoch;
    const replace = (): Promise<BootstrapMetadata> =>
      this.replaceSnapshot(snapshotId, epoch, iterator, isCurrent, metaBase);
    const locks = snapshotLocks();
    return locks
      ? locks.request(snapshotLockName(snapshotId), {}, replace)
      : replace();
  }

  private async replaceSnapshot(
    snapshotId: string,
    epoch: number,
    iterator: AsyncGenerator<ModelRow, BootstrapMetadata, unknown>,
    isCurrent: () => boolean,
    metaBase: Partial<StorageMeta>,
  ): Promise<BootstrapMetadata> {
    const baseline = await this.getMeta();
    const assertCurrent = (): void => {
      if (!isCurrent() || epoch !== this.epoch)
        throw new Error("Bootstrap cancelled");
    };
    let batch: LocalSqlStatement[] = [];
    let bytes = 0;
    const flush = async (): Promise<void> => {
      if (!batch.length) return;
      const statements = batch;
      batch = [];
      bytes = 0;
      await this.run(() =>
        this.adapter.transaction(async () => {
          assertCurrent();
          await this.adapter.exec(statements);
          assertCurrent();
        }),
      );
    };
    try {
      let metadata: BootstrapMetadata;
      while (true) {
        const result = await iterator.next();
        assertCurrent();
        if (result.done) {
          metadata = result.value;
          break;
        }
        const row = result.value;
        const model = syncModelName(row.modelName);
        fromSyncModelRow(model, row.data);
        const json = JSON.stringify(row.data);
        const rowBytes = new TextEncoder().encode(json).byteLength;
        if (rowBytes > 2_000_000)
          throw new Error("Bootstrap row exceeds the storage limit");
        if (bytes + rowBytes > 500_000) await flush();
        batch.push({
          sql: "INSERT OR REPLACE INTO replica_snapshot(snapshot_id,entity,record_id,document_json) VALUES (?,?,?,?)",
          params: [snapshotId, model, row.data.id as string, json],
        });
        bytes += rowBytes;
      }
      await flush();
      assertCurrent();
      const generation = metadata.raw?.generation;
      if (
        !metadata.lastSyncId ||
        typeof generation !== "string" ||
        !/^[a-f0-9]{32}$/.test(generation)
      )
        throw new Error("Bootstrap omitted its generation/cursor");
      parseSyncId(metadata.lastSyncId);
      await this.run(async () => {
        await this.adapter.transaction(async () => {
          assertCurrent();
          const previous = await this.readMeta();
          if (
            previous.lastSyncId !== baseline.lastSyncId ||
            previous.generation !== baseline.generation
          ) {
            throw Object.assign(
              new Error(
                "Another client advanced the local sync base during bootstrap",
              ),
              { code: "BOOTSTRAP_REQUIRED" },
            );
          }
          const next = {
            ...previous,
            ...metaBase,
            lastSyncId: metadata.lastSyncId!,
            firstSyncId: metadata.lastSyncId,
            generation,
            bootstrapComplete: true,
            lastSyncAt: Date.now(),
            updatedAt: Date.now(),
          };
          await this.adapter.exec([
            { sql: "DELETE FROM replica_documents" },
            {
              sql: "INSERT INTO replica_documents(entity,record_id,document_json) SELECT entity,record_id,document_json FROM replica_snapshot WHERE snapshot_id=?",
              params: [snapshotId],
            },
            {
              sql: "DELETE FROM replica_snapshot WHERE snapshot_id=?",
              params: [snapshotId],
            },
          ]);
          await this.writeMeta(next);
          await this.confirmCovered(next);
          assertCurrent();
        });
        await this.refresh();
      });
      return metadata;
    } finally {
      await iterator
        .return?.({ subscribedSyncGroups: [] })
        .catch(() => undefined);
      await this.run(() =>
        this.adapter.exec([
          {
            sql: "DELETE FROM replica_snapshot WHERE snapshot_id=?",
            params: [snapshotId],
          },
        ]),
      ).catch(() => undefined);
    }
  }

  async clear(options?: { preserveOutbox?: boolean }): Promise<void> {
    this.epoch++;
    return this.run(async () => {
      await this.adapter.transaction(async () => {
        const previous = await this.readMeta();
        await this.adapter.exec([
          { sql: "DELETE FROM replica_documents" },
          { sql: "DELETE FROM replica_snapshot" },
          ...(options?.preserveOutbox
            ? []
            : [{ sql: "DELETE FROM replica_batches" }]),
        ]);
        await this.writeMeta({
          lastSyncId: "0",
          bootstrapComplete: false,
          clientId: options?.preserveOutbox ? previous.clientId : randomUUID(),
        });
      });
      await this.refresh();
    });
  }
}
