import type { QueryClient } from "@tanstack/react-query";

import { ApiError } from "../http/errors.ts";
import type { HttpClient } from "../http/types.ts";
import { TaskSchema } from "../schemas/index.ts";
import { createDrainer, type DrainQueue } from "./drainer.ts";
import { createDefaultExecutors, type ExecutorMap } from "./executors.ts";
import { appendWithCoalescing } from "./outbox.ts";
import { createSyncStatusStore, type SyncStatusStore } from "./sync-status.ts";
import type {
  ConnectivitySource,
  OutboxEntity,
  OutboxOp,
  OutboxOpKind,
  OutboxStore,
} from "./types.ts";

/**
 * Structural view of a TanStack DB collection — just the surface the
 * offline runtime needs (resurrect reads, write-through replay,
 * post-drain reconcile). Avoids importing collection generics here.
 */
export interface OfflineCollection {
  get(id: string): unknown;
  has?(id: string): boolean;
  utils: {
    writeUpsert(row: never): void;
    writeDelete(id: never): void;
    refetch(): Promise<unknown> | unknown;
  };
}

export interface EnqueueInput {
  entity: OutboxEntity;
  kind: OutboxOpKind;
  entityId: string;
  payload?: unknown;
}

export interface EnqueueOptions {
  /**
   * When the queue is empty and the client is online, execute this op
   * against the server before resolving instead of only durably
   * enqueueing it. Inserts use this so `tx.isPersisted` still means
   * "the row exists server-side" for follow-up calls such as labels
   * and attachment uploads.
   */
  preferServer?: boolean;
}

export interface OfflineRuntimeDeps {
  api: HttpClient;
  queryClient: QueryClient;
  outboxStore: OutboxStore;
  connectivity: ConnectivitySource;
  /**
   * Optional cross-context exclusivity wrapper around a drain pass
   * (web wires the Web Locks API here so only one tab replays the
   * shared queue). Default: run directly.
   */
  exclusiveDrain?: (run: () => Promise<void>) => Promise<void>;
  /**
   * Optional cross-context exclusivity wrapper around whole-array
   * outbox writes. Web uses the same Web Locks key as drains so tabs
   * cannot save stale snapshots over each other.
   */
  exclusiveOutboxMutation?: <T>(run: () => Promise<T>) => Promise<T>;
  executors?: ExecutorMap;
  refetchDebounceMs?: number;
  now?: () => number;
  generateOpId?: () => string;
}

export interface OfflineRuntime {
  status: SyncStatusStore;
  registerCollection(entity: OutboxEntity, collection: OfflineCollection): void;
  /** Durably queues a mutation and kicks the drainer. */
  enqueue(input: EnqueueInput, options?: EnqueueOptions): Promise<void>;
  requestDrain(): void;
  /**
   * Debounced fetch-all refetch of every registered collection (plus
   * the tasks-query invalidation). Use after a WS reconnect to catch
   * broadcasts missed while the socket was down.
   */
  reconcile(): void;
  /** Call from the WS hook on (re)connect: drain + reconcile. */
  notifyWsConnected(): void;
  /** Load the queue, replay pending edits over the hydrated snapshot, drain. */
  start(): Promise<void>;
  stop(): void;
  /** Drops all queued mutations (sign-out). */
  clear(): Promise<void>;
  /** Waits for any queued durable outbox writes to finish. */
  flushOutboxWrites(): Promise<void>;
  /** Reloads the queue after the backing store scope changes. */
  reloadOutbox(): Promise<void>;
}

function defaultOpId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } })
    .crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  return `op-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function shouldQueueAfterDirectFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return (
    error.status === 401 ||
    error.status === 408 ||
    error.status === 429 ||
    error.status >= 500
  );
}

/**
 * Persisted op payloads went through JSON, so a task row/delta has ISO
 * strings where the tasks collection's runtime shape holds Date
 * objects. Re-coerce before writing through. Other entities keep their
 * wire shape at runtime, so their payloads pass through unchanged.
 */
export function revivePayloadForWriteThrough(
  entity: OutboxEntity,
  kind: OutboxOpKind,
  payload: unknown,
): unknown {
  if (entity !== "task" || payload == null) return payload;
  try {
    if (kind === "create") return TaskSchema.parse(payload);
    return TaskSchema.partial().parse(payload);
  } catch {
    return payload;
  }
}

export function createOfflineRuntime({
  api,
  queryClient,
  outboxStore,
  connectivity,
  exclusiveDrain = (run) => run(),
  exclusiveOutboxMutation = (run) => run(),
  executors,
  refetchDebounceMs = 500,
  now = () => Date.now(),
  generateOpId = defaultOpId,
}: OfflineRuntimeDeps): OfflineRuntime {
  const status = createSyncStatusStore();
  const collections = new Map<OutboxEntity, OfflineCollection>();
  const executorMap = executors ?? createDefaultExecutors(api);

  let ops: OutboxOp[] | null = null;
  let draining = false;

  // All durable writes funnel through one chain so concurrent
  // enqueues/removals can't interleave half-written queues.
  let writeChain: Promise<void> = Promise.resolve();
  const persist = (): Promise<void> => {
    const snapshot = ops ?? [];
    writeChain = writeChain
      .catch(() => undefined)
      .then(() => outboxStore.save(snapshot));
    return writeChain;
  };

  const reloadOpsFromStore = async (): Promise<OutboxOp[]> => {
    try {
      ops = await outboxStore.load();
    } catch {
      ops = [];
    }
    status.update({ pendingCount: ops.length });
    return ops;
  };

  const ensureLoaded = async (): Promise<OutboxOp[]> => {
    if (ops) return ops;
    return reloadOpsFromStore();
  };

  const writeThrough = (op: OutboxOp): void => {
    const collection = collections.get(op.entity);
    if (!collection) return;
    try {
      if (op.kind === "delete") {
        collection.utils.writeDelete(op.entityId as never);
        return;
      }
      const payload = revivePayloadForWriteThrough(
        op.entity,
        op.kind,
        op.payload,
      );
      if (op.kind === "create") {
        collection.utils.writeUpsert(payload as never);
        return;
      }
      const existing = collection.get(op.entityId);
      if (existing && typeof existing === "object") {
        collection.utils.writeUpsert({
          ...(existing as Record<string, unknown>),
          ...(payload as Record<string, unknown>),
        } as never);
      }
    } catch {
      // Write-through is cosmetic (the durable op is the source of
      // truth); never let it break enqueue or startup.
    }
  };

  let refetchTimer: ReturnType<typeof setTimeout> | null = null;
  const reconcile = (): void => {
    if (refetchTimer) clearTimeout(refetchTimer);
    refetchTimer = setTimeout(() => {
      refetchTimer = null;
      for (const [entity, collection] of collections) {
        if (entity === "comment") continue;
        void Promise.resolve(collection.utils.refetch()).catch(() => undefined);
      }
      void queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
    }, refetchDebounceMs);
  };

  const queue: DrainQueue = {
    size: () => ops?.length ?? 0,
    peek: () => ops?.[0],
    removeHead: async () => {
      ops?.shift();
      status.update({ pendingCount: ops?.length ?? 0 });
      await persist();
    },
    persistHead: () => persist(),
  };

  const drainer = createDrainer({
    queue,
    executors: executorMap,
    status,
    readLocalRow: (entity, entityId) => collections.get(entity)?.get(entityId),
    onDrained: reconcile,
    now,
  });

  const requestDrain = (): void => {
    void (async () => {
      await exclusiveDrain(async () => {
        await writeChain.catch(() => undefined);
        await reloadOpsFromStore();
        if ((ops?.length ?? 0) === 0) return;
        draining = true;
        try {
          await drainer.drain();
        } finally {
          draining = false;
        }
      });
    })().catch(() => undefined);
  };

  let unsubscribeConnectivity: (() => void) | null = null;

  return {
    status,

    registerCollection(entity, collection) {
      collections.set(entity, collection);
    },

    async enqueue(input, options) {
      const op: OutboxOp = {
        ...input,
        opId: generateOpId(),
        enqueuedAt: now(),
        attempts: 0,
      };

      if (options?.preferServer && connectivity.isOnline() && !draining) {
        let queueWasEmpty = false;
        await exclusiveOutboxMutation(async () => {
          await writeChain.catch(() => undefined);
          queueWasEmpty = (await reloadOpsFromStore()).length === 0;
        });
        const execute = executorMap[op.entity][op.kind];
        if (queueWasEmpty && execute) {
          try {
            await execute(op);
            status.update({ isOnline: true });
            reconcile();
            return;
          } catch (error) {
            if (!shouldQueueAfterDirectFailure(error)) throw error;
            status.update({ isOnline: false });
          }
        }
      }

      // While a drain pass is executing the head op, that op must not
      // be coalesced into (its request may already be in flight).
      await exclusiveOutboxMutation(async () => {
        await writeChain.catch(() => undefined);
        const loaded = await reloadOpsFromStore();
        ops = appendWithCoalescing(loaded, op, draining ? 1 : 0);
        status.update({ pendingCount: ops.length });
        await persist();
      });
      requestDrain();
    },

    requestDrain,

    reconcile,

    notifyWsConnected() {
      status.update({ isOnline: true });
      requestDrain();
    },

    async start() {
      const loaded = await ensureLoaded();
      // The hydrated snapshot may predate queued edits; replay them so
      // the user sees their offline work immediately on cold start.
      for (const op of loaded) writeThrough(op);
      status.update({ isOnline: connectivity.isOnline() });
      unsubscribeConnectivity = connectivity.subscribe(() => {
        status.update({ isOnline: true });
        requestDrain();
      });
      requestDrain();
    },

    stop() {
      unsubscribeConnectivity?.();
      unsubscribeConnectivity = null;
      if (refetchTimer) {
        clearTimeout(refetchTimer);
        refetchTimer = null;
      }
    },

    async clear() {
      await exclusiveOutboxMutation(async () => {
        await writeChain.catch(() => undefined);
        ops = [];
        status.update({ pendingCount: 0 });
        await persist();
      });
    },

    flushOutboxWrites() {
      return writeChain.catch(() => undefined);
    },

    async reloadOutbox() {
      await writeChain.catch(() => undefined);
      ops = null;
      const loaded = await ensureLoaded();
      for (const op of loaded) writeThrough(op);
      requestDrain();
    },
  };
}
