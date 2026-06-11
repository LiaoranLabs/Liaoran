import {
  dehydrate,
  hydrate,
  type DehydratedState,
  type QueryClient,
} from "@tanstack/react-query";

import { TaskSchema } from "../schemas/index.ts";

/**
 * Bump whenever a persisted collection's runtime row shape changes
 * (schema fields, queryFn parsing). A version mismatch silently drops
 * the snapshot — the app then behaves like a fresh install and
 * refetches. The mutation outbox is stored separately and is NOT
 * affected by this buster.
 */
export const OFFLINE_CACHE_VERSION = 1;

/**
 * Minimal async key-value storage. Web backs this with IndexedDB,
 * native mobile with expo-file-system, mobile web with localStorage.
 */
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Only the eager, fetch-all collection queries are persisted.
 * - comments-collection is excluded: its queryFn is a no-op `[]` and
 *   rows enter via writeUpsert, so the query cache never holds them.
 * - tasks-query (server-side faceted search) is excluded: it is a
 *   server-computed view, recomputed cheaply when online.
 */
const PERSISTED_ROOT_KEYS = new Set([
  "tasks-collection",
  "projects-collection",
  "sections-collection",
  "labels-collection",
]);

export function isPersistedQueryKey(queryKey: readonly unknown[]): boolean {
  const root = queryKey[0];
  return typeof root === "string" && PERSISTED_ROOT_KEYS.has(root);
}

/**
 * Restores a persisted query payload to the exact shape its queryFn
 * produces at runtime. Tasks are parsed through Zod because the tasks
 * queryFn does (z.coerce.date() turns ISO strings into Date objects);
 * the other collections keep their wire shape at runtime, so their
 * persisted JSON is already correct.
 */
export function reviveQueryData(
  queryKey: readonly unknown[],
  data: unknown,
): unknown {
  if (queryKey[0] === "tasks-collection") {
    return TaskSchema.array().parse(data);
  }
  return data;
}

export function buildPersistKey(userId: string): string {
  return `liaoran-offline:${userId}:v${OFFLINE_CACHE_VERSION}`;
}

interface PersistEnvelope {
  version: number;
  persistedAt: number;
  state: DehydratedState;
}

export interface QueryCachePersistenceOptions {
  queryClient: QueryClient;
  storage: KeyValueStorage;
  persistKey: string;
  /** Trailing-edge throttle for snapshot writes. */
  throttleMs?: number;
}

export interface QueryCachePersistence {
  /** Hydrates the query cache from storage. Call once at startup. */
  restore(): Promise<void>;
  /**
   * Subscribes to the query cache and persists snapshots of the
   * whitelisted queries. Returns an unsubscribe function.
   */
  start(): () => void;
  /** Forces an immediate snapshot write (e.g. before app background). */
  flush(): Promise<void>;
  /** Removes the persisted snapshot (sign-out). */
  clear(): Promise<void>;
}

export function createQueryCachePersistence({
  queryClient,
  storage,
  persistKey,
  throttleMs = 1000,
}: QueryCachePersistenceOptions): QueryCachePersistence {
  const snapshot = (): PersistEnvelope => ({
    version: OFFLINE_CACHE_VERSION,
    persistedAt: Date.now(),
    state: dehydrate(queryClient, {
      shouldDehydrateQuery: (query) =>
        query.state.status === "success" &&
        isPersistedQueryKey(query.queryKey),
    }),
  });

  const persist = async (): Promise<void> => {
    const envelope = snapshot();
    if (envelope.state.queries.length === 0) return;
    await storage.setItem(persistKey, JSON.stringify(envelope));
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingWrite = false;
  const schedulePersist = (): void => {
    if (timer) {
      pendingWrite = true;
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      const rerun = pendingWrite;
      pendingWrite = false;
      void persist().catch(() => {
        // Snapshot writes are best-effort; the outbox (stored
        // separately, written synchronously per op) guarantees no
        // mutation loss.
      });
      if (rerun) schedulePersist();
    }, throttleMs);
  };

  return {
    async restore() {
      let raw: string | null = null;
      try {
        raw = await storage.getItem(persistKey);
      } catch {
        return;
      }
      if (!raw) return;

      let envelope: PersistEnvelope;
      try {
        envelope = JSON.parse(raw) as PersistEnvelope;
      } catch {
        await storage.removeItem(persistKey).catch(() => undefined);
        return;
      }
      if (envelope.version !== OFFLINE_CACHE_VERSION) {
        await storage.removeItem(persistKey).catch(() => undefined);
        return;
      }

      const queries = envelope.state.queries.filter((query) =>
        isPersistedQueryKey(query.queryKey),
      );
      for (const query of queries) {
        try {
          query.state.data = reviveQueryData(query.queryKey, query.state.data);
        } catch {
          // A row that no longer parses (schema drift the buster did
          // not catch) must not poison the boot — drop that query and
          // let the network refetch it.
          query.state.data = undefined;
        }
      }
      hydrate(queryClient, {
        ...envelope.state,
        queries: queries.filter((query) => query.state.data !== undefined),
      });
    },

    start() {
      const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (!isPersistedQueryKey(event.query.queryKey)) return;
        schedulePersist();
      });
      return () => {
        unsubscribe();
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      };
    },

    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        pendingWrite = false;
      }
      await persist();
    },

    async clear() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        pendingWrite = false;
      }
      await storage.removeItem(persistKey);
    },
  };
}
