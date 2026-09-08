import {
  createSyncClient,
  type SyncClient,
  type SyncClientEvent,
} from "@liaoran/sync/client";
import type { Transaction } from "@liaoran/sync/core";
import type { HttpClient } from "../http/types.ts";
import {
  CanonicalEntityChangeSchema,
  SYNC_ENTITY_NAMES,
  entitySyncKeyOfChange,
  type CanonicalEntityChange,
  type SyncEntityTypes,
} from "../sync/oplog.ts";
import type { SyncEntityName, SyncEntityRow } from "../sync/entity-schema.ts";
import {
  fromSyncModelRow,
  modelIdFromKey,
  toAtomicModelMutations,
  SYNC_SCHEMA,
} from "../sync/engine/protocol.ts";
import { REPLICA_FORMAT_VERSION, SqliteSyncStorage } from "./sync-storage.ts";
import { SyncHttpTransport } from "./sync-transport.ts";
import {
  emptyEntityRows,
  rowsFor,
  rowToProject,
  rowToSection,
  rowToLabel,
  rowToTask,
  rowToComment,
  taskLabelLookup,
  isVisibleProjectRow,
  isVisibleLabelRow,
  type EntityRowCache,
} from "./projection.ts";
import type {
  LocalDb,
  LocalSqliteAdapter,
  PendingEntityChange,
} from "./types.ts";

export const LOCAL_DB_SCHEMA_VERSION = String(REPLICA_FORMAT_VERSION);

/** Application selectors and action adaptation around the sync engine. */
class SqliteLocalDb implements LocalDb {
  private readonly storage: SqliteSyncStorage;
  private readonly transport: SyncHttpTransport;
  private engine: SyncClient;
  private ready: Promise<void> | null = null;
  private stopping: Promise<void> = Promise.resolve();
  private revision = 0;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(event: SyncClientEvent) => void>();
  private projection: EntityRowCache | null = null;
  private tasks: ReturnType<LocalDb["listTasks"]> | null = null;
  private projects: ReturnType<LocalDb["listProjects"]> | null = null;
  private sections: ReturnType<LocalDb["listSections"]> | null = null;
  private labels: ReturnType<LocalDb["listLabels"]> | null = null;
  private pendingWrites: Promise<unknown> = Promise.resolve();
  private api: HttpClient | null = null;
  private batchDelay = 1500;
  private intervalMs = 5 * 60_000;
  private lifecycle = 0;
  private readonly reservedCreates = new Map<string, Record<string, unknown>>();

  constructor(adapter: LocalSqliteAdapter) {
    this.storage = new SqliteSyncStorage(adapter);
    this.transport = new SyncHttpTransport(this.storage);
    this.transport.onUpgradeRequired((error) => {
      for (const listener of this.eventListeners)
        listener({ type: "syncError", error });
    });
    this.engine = this.makeEngine();
  }
  private makeEngine(): SyncClient {
    const client = createSyncClient({
      storage: this.storage,
      transport: this.transport,
      schema: SYNC_SCHEMA,
      bootstrapMode: "local",
      rebaseStrategy: "client-wins",
      fieldLevelConflicts: true,
      // This database is one fully authorized tenant; no model-level sync-group filtering.
      withholdUnconfirmedAfterBootstrap: false,
      optimistic: true,
      batchMutations: true,
      batchDelay: this.batchDelay,
    });
    client.onEvent((event) => {
      if (client !== this.engine) return;
      if (
        event.type === "modelChange" ||
        event.type === "syncComplete" ||
        event.type === "outboxChange"
      )
        this.emit();
      for (const listener of this.eventListeners) listener(event);
    });
    return client;
  }
  getSyncClient(): SyncClient {
    return this.engine;
  }
  onSyncEvent(listener: (event: SyncClientEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }
  configureSync(
    api: HttpClient,
    options?: { reconcileIntervalMs?: number; localPushDelayMs?: number },
  ): void {
    this.api = api;
    this.intervalMs = options?.reconcileIntervalMs ?? 5 * 60_000;
    this.batchDelay = options?.localPushDelayMs ?? 1500;
    this.transport.configure(api, this.intervalMs);
    // Configuration is set before the first restore in both platform providers.
    if (!this.ready) this.engine = this.makeEngine();
  }
  async restore(): Promise<void> {
    if (!this.ready) {
      this.ready = this.stopping
        .then(async () => {
          await this.engine.start();
          this.emit();
        })
        .catch((error) => {
          this.ready = null;
          throw error;
        });
    }
    await this.ready;
  }
  async resumeSync(): Promise<void> {
    await this.restore();
    if (this.api) this.transport.resume();
  }
  pauseSync(): Promise<void> {
    this.lifecycle++;
    void this.transport.close();
    this.ready = null;
    const engine = this.engine;
    this.stopping = this.stopping.then(() => engine.stop());
    return this.stopping;
  }
  notifyRemoteChange(): void {
    this.transport.poke();
  }
  async flush(): Promise<void> {
    await this.pendingWrites;
  }
  async close(): Promise<void> {
    await this.flush();
    await this.pauseSync();
  }
  async unload(): Promise<void> {
    await this.close();
    this.engine = this.makeEngine();
    this.emit();
  }
  async clear(): Promise<void> {
    await this.flush();
    await this.pauseSync();
    await this.storage.open();
    await this.storage.clear();
    this.engine = this.makeEngine();
    this.emit();
  }
  getWatermark(): number {
    const cursor = Number(this.storage.cachedMeta.lastSyncId);
    if (!Number.isSafeInteger(cursor))
      throw new Error(
        "Sync cursor exceeds the application's safe integer range",
      );
    return cursor;
  }
  getGeneration(): string | null {
    return this.storage.cachedMeta.generation ?? null;
  }
  getSchemaVersion(): string {
    return LOCAL_DB_SCHEMA_VERSION;
  }
  isBootstrapRequired(): boolean {
    return !this.storage.cachedMeta.bootstrapComplete;
  }
  getClientId(): string {
    return this.storage.cachedMeta.clientId ?? "";
  }
  getPendingOperationCount(): number {
    return this.storage.pendingCount;
  }
  async getTransactions(): Promise<Transaction[]> {
    return this.storage.getOutbox();
  }

  getEntityRow<E extends SyncEntityName>(
    entity: E,
    key: SyncEntityTypes[E]["key"],
  ): SyncEntityRow<E> | null {
    const row = this.engine.getCached<Record<string, unknown>>(
      entity,
      modelIdFromKey(entity, key),
    );
    return row ? fromSyncModelRow(entity, row) : null;
  }
  listEntityRows<E extends SyncEntityName>(entity: E): SyncEntityRow<E>[] {
    return [
      ...this.engine.getIdentityMap<Record<string, unknown>>(entity).values(),
    ].map((row) => fromSyncModelRow(entity, row));
  }
  private pendingView(
    tx: Transaction,
    seq: number,
    change: CanonicalEntityChange,
  ): PendingEntityChange {
    return {
      seq,
      syncKey: entitySyncKeyOfChange(change),
      payloadJson: JSON.stringify(tx.payload),
      recordedAt: new Date(tx.createdAt).toISOString(),
      change,
      mutationId: tx.atomicGroupId ?? tx.clientTxId,
    };
  }
  enqueueLocalChanges(
    changes: readonly CanonicalEntityChange[],
    _recordedAt?: string,
  ): Promise<PendingEntityChange[]> {
    const normalized = changes.map((change) =>
      CanonicalEntityChangeSchema.parse(change),
    );
    const sources: CanonicalEntityChange[] = [];
    // Capture field intent against what the caller saw; queued edits must not revert unrelated fields.
    const operations = toAtomicModelMutations(
      normalized,
      (model, id) =>
        this.engine.getCached<Record<string, unknown>>(model, id) ??
        this.reservedCreates.get(JSON.stringify([model, id])) ??
        null,
      (change) => sources.push(change),
    );
    const reservations: string[] = [];
    for (const operation of operations) {
      if (operation.action === "I") {
        const key = JSON.stringify([operation.modelName, operation.modelId]);
        this.reservedCreates.set(key, operation.payload);
        reservations.push(key);
      }
    }
    const epoch = this.lifecycle;
    const run = this.pendingWrites
      .then(async () => {
        await this.restore();
        if (epoch !== this.lifecycle)
          throw new Error("Local write cancelled during account transition");
        if (!operations.length) return [];
        const transactions = await this.engine.mutateAtomic(operations);
        this.emit();
        return transactions.map((tx, index) => {
          const source = sources[index];
          if (!source) throw new Error("SDK returned an unknown mutation");
          return this.pendingView(tx, index + 1, source);
        });
      })
      .finally(() => {
        for (const key of reservations) this.reservedCreates.delete(key);
      });
    this.pendingWrites = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  private emit(): void {
    this.projection = null;
    this.tasks = null;
    this.projects = null;
    this.sections = null;
    this.labels = null;
    this.revision++;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {}
    }
  }
  private rows(): EntityRowCache {
    if (!this.projection) {
      this.projection = emptyEntityRows();
      for (const entity of SYNC_ENTITY_NAMES) {
        for (const row of this.listEntityRows(entity))
          rowsFor(this.projection, entity).set(
            entitySyncKeyOfChange({
              op: "put",
              entity,
              row,
            } as CanonicalEntityChange),
            row,
          );
      }
    }
    return this.projection;
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  getRevision(): number {
    return this.revision;
  }
  listTasks() {
    if (!this.tasks) {
      const rows = this.rows();
      const lookup = taskLabelLookup(rows);
      this.tasks = [];
      for (const row of rowsFor(rows, "tasks").values()) {
        if (row.deletedAt == null) this.tasks.push(rowToTask(lookup, row));
      }
    }
    return this.tasks;
  }
  listProjects() {
    if (!this.projects) {
      this.projects = [];
      for (const row of rowsFor(this.rows(), "projects").values()) {
        if (isVisibleProjectRow(row)) this.projects.push(rowToProject(row));
      }
    }
    return this.projects;
  }
  listSections() {
    return (this.sections ??= [
      ...rowsFor(this.rows(), "sections").values(),
    ].map(rowToSection));
  }
  listLabels() {
    if (!this.labels) {
      this.labels = [];
      for (const row of rowsFor(this.rows(), "labels").values()) {
        if (isVisibleLabelRow(row)) this.labels.push(rowToLabel(row));
      }
    }
    return this.labels;
  }
  listCommentsForTask(taskId: string) {
    const comments = [];
    for (const row of rowsFor(this.rows(), "comments").values()) {
      if (row.taskId === taskId) comments.push(rowToComment(row));
    }
    return comments;
  }
}
export function createSqliteLocalDb(params: {
  adapter: LocalSqliteAdapter;
}): LocalDb {
  return new SqliteLocalDb(params.adapter);
}
export const createLocalDb = createSqliteLocalDb;
