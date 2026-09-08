import {
  compareSyncId,
  generateUUID,
  type BootstrapMetadata,
  type DeltaPacket,
  type DeltaSubscription,
  type Transaction,
  type TransactionBatch,
} from "../core/index.ts";
import type {
  AtomicModelMutation,
  BatchOperation,
  QueryOptions,
  QueryResult,
  StorageMeta,
  SyncClient,
  SyncClientEvent,
  SyncClientOptions,
} from "./types.ts";

type Row = Record<string, unknown>;
type Rows = Map<string, Map<string, Row>>;

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Copy the map containers while preserving unchanged row identities. */
function copyRowMaps(models: Rows): Rows {
  return new Map(
    [...models].map(([modelName, rows]) => [modelName, new Map(rows)]),
  );
}

function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function errorCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

function groupTransactions(transactions: Transaction[]): Transaction[][] {
  const result = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    const key = tx.atomicGroupId ?? tx.clientTxId;
    const group = result.get(key) ?? [];
    group.push(tx);
    result.set(key, group);
  }
  return [...result.values()];
}

function isGroupConfirmed(group: Transaction[], meta: StorageMeta): boolean {
  return (
    group.length === (group[0]?.atomicGroupSize ?? 1) &&
    group.every(
      (tx) =>
        tx.state === "awaitingSync" &&
        tx.syncGeneration !== undefined &&
        tx.syncGeneration === meta.generation &&
        tx.syncIdNeededForCompletion !== undefined &&
        compareSyncId(tx.syncIdNeededForCompletion, meta.lastSyncId) <= 0,
    )
  );
}

function needsSubmission(tx: Transaction, meta: StorageMeta): boolean {
  return tx.state !== "awaitingSync" || tx.syncGeneration !== meta.generation;
}

/** A durable canonical replica with an ordered, separately persisted local overlay. */
class Replica implements SyncClient {
  private meta: StorageMeta = { lastSyncId: "0", bootstrapComplete: false };
  private base: Rows = new Map();
  private projected: Rows = new Map();
  private outbox: Transaction[] = [];
  private listeners = new Set<(event: SyncClientEvent) => void>();
  private running = false;
  private epoch = 0;
  private localTail: Promise<unknown> = Promise.resolve();
  private startFlight: Promise<void> | null = null;
  private syncFlight: Promise<void> | null = null;
  private stopFlight: Promise<void> | null = null;
  private subscription: DeltaSubscription | null = null;
  private streamFlight: Promise<void> | null = null;
  private unsubscribeConnection: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = 1000;

  private readonly options: SyncClientOptions;
  constructor(options: SyncClientOptions) {
    // This library implements one fully authorized tenant with instant models,
    // not a generic partial-hydration or model-level privacy engine.
    const supported = {
      bootstrapMode: "local",
      optimistic: true,
      batchMutations: true,
      rebaseStrategy: "client-wins",
      fieldLevelConflicts: true,
      withholdUnconfirmedAfterBootstrap: false,
    };
    for (const [key, value] of Object.entries(supported)) {
      const actual = (options as unknown as Record<string, unknown>)[key];
      if (actual !== undefined && actual !== value)
        throw new Error("Unsupported sync option: " + key);
    }
    for (const model of Object.values(options.schema.models))
      if (model.loadStrategy !== undefined && model.loadStrategy !== "instant")
        throw new Error("Only instant-loaded models are supported");
    this.options = options;
  }
  get lastSyncId(): string {
    return this.meta.lastSyncId;
  }
  onEvent(listener: (event: SyncClientEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(event: SyncClientEvent): void {
    for (const listener of this.listeners) listener(event);
  }
  private current(epoch: number): boolean {
    return this.running && epoch === this.epoch;
  }
  private check(epoch: number): void {
    if (!this.current(epoch)) throw new Error("Sync operation cancelled");
  }
  private locally<T>(operation: () => Promise<T>): Promise<T> {
    const work = this.localTail.then(operation, operation);
    this.localTail = work.catch(() => undefined);
    return work;
  }
  private assertModel(modelName: string): void {
    if (
      !Object.prototype.hasOwnProperty.call(
        this.options.schema.models,
        modelName,
      )
    )
      throw new Error("Unknown sync model: " + modelName);
  }
  private publish(): void {
    const next = copyRowMaps(this.base);
    for (const tx of this.outbox) {
      const rows = next.get(tx.modelName) ?? new Map<string, Row>();
      if (tx.action === "D") {
        rows.delete(tx.modelId);
      } else if (tx.action === "I" || rows.has(tx.modelId)) {
        // An update cannot resurrect a row removed from the canonical replica.
        // Keep its intent queued; a preceding pending insert may supply the row.
        rows.set(tx.modelId, {
          ...(rows.get(tx.modelId) ?? {}),
          ...copy(tx.payload),
          id: tx.modelId,
        });
      }
      next.set(tx.modelName, rows);
    }
    const previous = this.projected;
    this.projected = next;
    for (const [modelName, rows] of next) {
      const before = previous.get(modelName);
      for (const [modelId, row] of rows) {
        if (before?.get(modelId) === row) continue;
        this.emit({
          type: "modelChange",
          modelName,
          modelId,
          action: before?.has(modelId) ? "update" : "insert",
        });
      }
    }
    for (const [modelName, rows] of previous) {
      for (const modelId of rows.keys()) {
        if (next.get(modelName)?.has(modelId)) continue;
        this.emit({
          type: "modelChange",
          modelName,
          modelId,
          action: "delete",
        });
      }
    }
    this.emit({ type: "outboxChange", pendingCount: this.outbox.length });
  }
  private async refresh(epoch: number): Promise<void> {
    const meta = await this.options.storage.getMeta();
    const outbox = await this.options.storage.getOutbox();
    const base: Rows = new Map();
    for (const modelName of Object.keys(this.options.schema.models)) {
      const rows = await this.options.storage.getAll<Row>(modelName);
      base.set(modelName, new Map(rows.map((row) => [String(row.id), row])));
    }
    this.check(epoch);
    this.meta = meta;
    this.outbox = outbox;
    this.base = base;
    this.publish();
  }
  async start(): Promise<void> {
    if (this.stopFlight) {
      await this.stopFlight;
      return this.start();
    }
    if (this.startFlight) return this.startFlight;
    if (this.running) return;
    this.running = true;
    const epoch = ++this.epoch;
    const work = this.locally(async () => {
      await this.options.storage.open({ schema: this.options.schema });
      this.check(epoch);
      const meta = await this.options.storage.getMeta();
      if (!meta.clientId)
        await this.options.storage.setMeta({ clientId: generateUUID() });
      await this.refresh(epoch);
      this.unsubscribeConnection =
        this.options.transport.onConnectionStateChange((state) => {
          if (this.current(epoch))
            this.emit({ type: "connectionChange", state });
        });
      if (this.meta.bootstrapComplete !== false) this.listen(epoch);
    });
    this.startFlight = work;
    try {
      await work;
      if (this.current(epoch) && this.outbox.length)
        void this.syncNow().catch(() => undefined);
    } catch (error) {
      if (this.current(epoch)) this.running = false;
      throw error;
    } finally {
      if (this.startFlight === work) this.startFlight = null;
    }
  }
  async stop(): Promise<void> {
    if (this.stopFlight) return this.stopFlight;
    this.running = false;
    ++this.epoch;
    if (this.timer) clearTimeout(this.timer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.timer = undefined;
    this.reconnectTimer = undefined;
    this.unsubscribeConnection?.();
    this.unsubscribeConnection = null;
    this.subscription?.unsubscribe();
    this.subscription = null;
    const work = (async () => {
      // Abort requests before draining work; their settlement may depend on close().
      await this.options.transport.close();
      await this.startFlight?.catch(() => undefined);
      await this.syncFlight?.catch(() => undefined);
      await this.streamFlight?.catch(() => undefined);
      await this.localTail;
      await this.options.storage.close();
    })();
    this.stopFlight = work;
    try {
      await work;
    } finally {
      if (this.stopFlight === work) this.stopFlight = null;
    }
  }
  getCached<T extends Row>(modelName: string, modelId: string): T | null {
    return (
      (this.projected.get(modelName)?.get(modelId) as T | undefined) ?? null
    );
  }
  getIdentityMap<T extends Row>(modelName: string): Map<string, T> {
    return new Map(this.projected.get(modelName) as Map<string, T> | undefined);
  }
  async getAll<T extends Row>(modelName: string): Promise<T[]> {
    return [...this.getIdentityMap<T>(modelName).values()];
  }
  async query<T extends Row>(
    modelName: string,
    options: QueryOptions<T> = {},
  ): Promise<QueryResult<T>> {
    let rows = await this.getAll<T>(modelName);
    if (!options.includeArchived) rows = rows.filter((row) => !row.archivedAt);
    if (options.where) rows = rows.filter(options.where);
    if (options.orderBy) rows = [...rows].sort(options.orderBy);
    const totalCount = rows.length;
    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.max(0, options.limit ?? totalCount);
    return {
      data: rows.slice(offset, offset + limit),
      totalCount,
      hasMore: offset + limit < totalCount,
    };
  }
  async mutateAtomic(
    operations: readonly AtomicModelMutation[],
  ): Promise<Transaction[]> {
    const epoch = this.epoch;
    // Capture inputs before the caller can change them while this write is queued.
    const intent = copy(operations);
    return this.locally(async () => {
      this.check(epoch);
      if (!intent.length) return [];
      const atomicGroupId = generateUUID();
      const staged = copyRowMaps(this.projected);
      const transactions: Transaction[] = intent.map((op) => {
        this.assertModel(op.modelName);
        if (!op.modelId || !["I", "U", "D"].includes(op.action))
          throw new Error("Invalid local mutation");
        const rows = staged.get(op.modelName) ?? new Map<string, Row>();
        const previous = rows.get(op.modelId);
        let original: Row | undefined;
        if (op.action === "U" && previous) {
          original = Object.fromEntries(
            Object.keys(op.payload)
              .filter((field) => field in previous)
              .map((field) => [field, previous[field]]),
          );
        } else if (op.action === "D") {
          original = previous;
        }
        const tx: Transaction = {
          ...op,
          clientTxId: generateUUID(),
          clientId: this.meta.clientId!,
          atomicGroupId,
          atomicGroupSize: intent.length,
          state: "queued",
          createdAt: Date.now(),
          retryCount: 0,
          ...(original ? { original: copy(original) } : {}),
        };
        if (op.action === "D") rows.delete(op.modelId);
        else
          rows.set(op.modelId, {
            ...previous,
            ...op.payload,
            id: op.modelId,
          });
        staged.set(op.modelName, rows);
        return tx;
      });
      await this.options.storage.addToOutboxBatch(transactions);
      this.check(epoch);
      this.outbox = await this.options.storage.getOutbox();
      this.check(epoch);
      this.publish();
      this.schedule();
      return copy(transactions);
    });
  }
  private schedule(delay = this.options.batchDelay ?? 100): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.syncNow().catch(() => undefined);
    }, delay);
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }
  syncNow(): Promise<void> {
    if (!this.running) return Promise.resolve();
    if (this.syncFlight) return this.syncFlight;
    const epoch = this.epoch;
    const work = this.synchronize(epoch);
    this.syncFlight = work;
    void work
      .finally(() => {
        if (this.syncFlight === work) this.syncFlight = null;
      })
      .catch(() => undefined);
    return work;
  }
  private async synchronize(epoch: number): Promise<void> {
    this.emit({ type: "syncStart" });
    try {
      await this.localTail;
      this.check(epoch);
      if (this.meta.bootstrapComplete === false) await this.bootstrap(epoch);
      else {
        try {
          let packet: DeltaPacket;
          do {
            const after = this.meta.lastSyncId;
            const generation = this.meta.generation;
            packet = await this.options.transport.fetchDeltas(after);
            this.check(epoch);
            await this.applyPacket(packet, epoch, generation);
            if (packet.hasMore && compareSyncId(packet.lastSyncId, after) <= 0)
              throw new Error("Sync cursor did not advance");
          } while (packet.hasMore);
        } catch (error) {
          if (errorCode(error) !== "BOOTSTRAP_REQUIRED") throw error;
          await this.bootstrap(epoch);
        }
      }
      this.check(epoch);
      await this.sendPending(epoch);
      this.check(epoch);
      this.listen(epoch);
      this.retryDelay = 1000;
      this.emit({ type: "syncComplete", lastSyncId: this.meta.lastSyncId });
      // Edits can be committed while a request is in flight. Their debounce may
      // already have fired into this pass, so arrange another send if needed.
      if (this.outbox.some((tx) => needsSubmission(tx, this.meta)))
        this.schedule();
    } catch (error) {
      if (this.current(epoch)) {
        this.emit({ type: "syncError", error: errorOf(error) });
        if (this.current(epoch)) {
          this.schedule(this.retryDelay);
          this.retryDelay = Math.min(30_000, this.retryDelay * 2);
        }
      }
      throw error;
    }
  }
  private async bootstrap(epoch: number): Promise<void> {
    this.subscription?.unsubscribe();
    this.subscription = null;
    const baseline = {
      lastSyncId: this.meta.lastSyncId,
      generation: this.meta.generation,
    };
    const iterator = this.options.transport.bootstrap({ type: "full" });
    if (this.options.storage.replaceBootstrap) {
      await this.options.storage.replaceBootstrap(
        iterator,
        () => this.current(epoch),
        {},
      );
    } else {
      // Small custom adapters can commit one bounded snapshot; production SQLite
      // streams into its staging table instead of buffering the snapshot here.
      const operations: BatchOperation[] = [];
      for (const [modelName, rows] of this.base)
        for (const id of rows.keys())
          operations.push({ type: "delete", modelName, id });
      let bytes = 0;
      let metadata: BootstrapMetadata;
      try {
        while (true) {
          const item = await iterator.next();
          this.check(epoch);
          if (item.done) {
            metadata = item.value;
            break;
          }
          this.assertModel(item.value.modelName);
          bytes += new TextEncoder().encode(
            JSON.stringify(item.value.data),
          ).byteLength;
          if (bytes > 4_000_000)
            throw new Error(
              "Streaming snapshot storage is required for this snapshot",
            );
          operations.push({
            type: "put",
            modelName: item.value.modelName,
            data: item.value.data,
          });
        }
        if (
          metadata.lastSyncId === undefined ||
          typeof metadata.raw?.generation !== "string" ||
          !metadata.raw.generation
        )
          throw new Error("Bootstrap omitted its generation/cursor");
        compareSyncId(metadata.lastSyncId, "0");
        await this.locally(async () => {
          this.check(epoch);
          await this.options.storage.commitSyncBatch(
            operations,
            {
              lastSyncId: metadata.lastSyncId!,
              firstSyncId: metadata.lastSyncId!,
              bootstrapComplete: true,
              generation: metadata.raw!.generation as string,
            },
            [],
            baseline,
          );
        });
      } finally {
        await iterator.return?.({ subscribedSyncGroups: [] });
      }
    }
    await this.locally(async () => {
      this.check(epoch);
      await this.refresh(epoch);
      await this.confirm(epoch);
    });
  }
  private async confirm(epoch: number): Promise<void> {
    const outbox = await this.options.storage.getOutbox();
    this.check(epoch);
    const ids = groupTransactions(outbox)
      .filter((group) => isGroupConfirmed(group, this.meta))
      .flatMap((group) => group.map((tx) => tx.clientTxId));
    if (ids.length) await this.options.storage.removeFromOutboxBatch(ids);
    this.check(epoch);
    this.outbox = await this.options.storage.getOutbox();
    this.check(epoch);
    this.publish();
  }
  private applyPacket(
    packet: DeltaPacket,
    epoch: number,
    generation: string | undefined,
  ): Promise<void> {
    return this.locally(async () => {
      this.check(epoch);
      if (generation !== this.meta.generation) return;
      if (compareSyncId(packet.lastSyncId, this.meta.lastSyncId) < 0) return;
      const actions = packet.actions.filter(
        (action) => compareSyncId(action.id, this.meta.lastSyncId) > 0,
      );
      let cursor = this.meta.lastSyncId;
      const ops: BatchOperation[] = actions.map((action) => {
        this.assertModel(action.modelName);
        if (
          compareSyncId(action.id, cursor) <= 0 ||
          compareSyncId(action.id, packet.lastSyncId) > 0
        )
          throw new Error("Invalid canonical action order");
        cursor = action.id;
        if (action.action === "D")
          return {
            type: "delete",
            modelName: action.modelName,
            id: action.modelId,
          };
        if (
          (action.action !== "I" && action.action !== "U") ||
          action.data.id !== action.modelId
        )
          throw new Error("Invalid canonical model action");
        return {
          type: "put",
          modelName: action.modelName,
          data: action.data,
        };
      });
      await this.options.storage.commitSyncBatch(
        ops,
        {
          lastSyncId: packet.lastSyncId,
          lastSyncAt: Date.now(),
        },
        actions,
        {
          lastSyncId: this.meta.lastSyncId,
          generation: this.meta.generation,
        },
      );
      this.check(epoch);
      const next = copyRowMaps(this.base);
      for (const operation of ops) {
        const rows = next.get(operation.modelName) ?? new Map<string, Row>();
        if (operation.type === "delete") rows.delete(operation.id!);
        else rows.set(String(operation.data!.id), copy(operation.data!));
        next.set(operation.modelName, rows);
      }
      const meta = await this.options.storage.getMeta();
      this.check(epoch);
      this.base = next;
      this.meta = meta;
      await this.confirm(epoch);
    });
  }
  private async sendPending(epoch: number): Promise<void> {
    const candidates = await this.locally(async () => {
      this.check(epoch);
      await this.confirm(epoch);
      return groupTransactions(this.outbox).filter((group) =>
        group.some((tx) => needsSubmission(tx, this.meta)),
      );
    });
    for (const group of candidates) {
      this.check(epoch);
      if (group.length !== (group[0]!.atomicGroupSize ?? 1))
        throw new Error("Incomplete durable mutation group");
      const batch: TransactionBatch = {
        batchId: group[0]!.atomicGroupId ?? group[0]!.clientTxId,
        transactions: copy(group),
        createdAt: group[0]!.createdAt,
      };
      try {
        const result = await this.options.transport.mutate(batch);
        this.check(epoch);
        const transactionIds = new Set(group.map((tx) => tx.clientTxId));
        if (
          !Array.isArray(result.results) ||
          result.results.length !== group.length ||
          new Set(result.results.map((row) => row.clientTxId)).size !==
            group.length ||
          result.results.some((row) => !transactionIds.has(row.clientTxId))
        )
          throw new Error("Incomplete atomic mutation response");
        const successCount = result.results.filter((row) => row.success).length;
        if (
          (successCount !== 0 && successCount !== group.length) ||
          result.success !== (successCount === group.length)
        )
          throw new Error("Non-atomic mutation response");
        if (!result.success) {
          await this.reject(
            group,
            result.results.find((row) => !row.success)?.error ??
              "Mutation rejected",
            epoch,
          );
          continue;
        }
        if (typeof result.generation !== "string" || !result.generation)
          throw new Error("Mutation receipt omitted its generation");
        compareSyncId(result.lastSyncId, "0");
        await this.locally(async () => {
          this.check(epoch);
          await this.options.storage.updateOutboxBatch(
            group.map((tx) => ({
              clientTxId: tx.clientTxId,
              updates: {
                state: "awaitingSync",
                syncGeneration: result.generation,
                syncIdNeededForCompletion: result.lastSyncId,
              },
            })),
          );
          await this.confirm(epoch);
        });
      } catch (error) {
        this.check(epoch);
        if (errorCode(error) === "INVALID_MUTATION_BATCH") {
          await this.reject(group, errorOf(error).message, epoch);
          continue;
        }
        throw error;
      }
    }
  }
  private reject(
    group: Transaction[],
    reason: string,
    epoch: number,
  ): Promise<void> {
    return this.locally(async () => {
      this.check(epoch);
      await this.options.storage.removeFromOutboxBatch(
        group.map((tx) => tx.clientTxId),
      );
      this.check(epoch);
      this.outbox = await this.options.storage.getOutbox();
      this.check(epoch);
      this.publish();
      for (const transaction of group)
        this.emit({
          type: "mutationRejected",
          modelName: transaction.modelName,
          modelId: transaction.modelId,
          action: transaction.action,
          error: reason,
          transaction: copy(transaction),
        });
    });
  }
  private listen(epoch: number): void {
    if (
      !this.current(epoch) ||
      this.subscription ||
      this.meta.bootstrapComplete === false
    )
      return;
    const generation = this.meta.generation;
    const subscription = this.options.transport.subscribe({
      afterSyncId: this.meta.lastSyncId,
      groups: [],
    });
    this.subscription = subscription;
    const work = (async () => {
      try {
        for await (const packet of subscription) {
          if (!this.current(epoch) || this.subscription !== subscription) break;
          await this.applyPacket(packet, epoch, generation);
          if (this.current(epoch))
            this.emit({
              type: "syncComplete",
              lastSyncId: this.meta.lastSyncId,
            });
        }
      } catch (error) {
        if (this.current(epoch) && this.subscription === subscription) {
          if (errorCode(error) !== "BOOTSTRAP_REQUIRED")
            this.emit({ type: "syncError", error: errorOf(error) });
          this.subscription = null;
          this.reconnectTimer = setTimeout(
            () => {
              this.reconnectTimer = undefined;
              if (!this.current(epoch)) return;
              void this.syncNow()
                .catch(() => undefined)
                .finally(() => this.listen(epoch));
            },
            errorCode(error) === "BOOTSTRAP_REQUIRED" ? 0 : 1000,
          );
          (this.reconnectTimer as unknown as { unref?: () => void }).unref?.();
        }
      } finally {
        subscription.unsubscribe();
        if (this.subscription === subscription) {
          this.subscription = null;
          if (this.current(epoch)) {
            this.reconnectTimer = setTimeout(() => {
              this.reconnectTimer = undefined;
              this.listen(epoch);
            }, 1000);
            (
              this.reconnectTimer as unknown as { unref?: () => void }
            ).unref?.();
          }
        }
      }
    })();
    this.streamFlight = work;
    void work
      .finally(() => {
        if (this.streamFlight === work) this.streamFlight = null;
      })
      .catch(() => undefined);
  }
}

export function createSyncClient(options: SyncClientOptions): SyncClient {
  return new Replica(options);
}
