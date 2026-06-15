import type { OfflineRuntime } from "../offline/runtime.ts";
import type { OutboxEntity } from "../offline/types.ts";

// Each handler declares only the mutation fields it actually reads —
// PendingMutation's shape varies by operation (inserts have an empty
// `original`), so one shared shape would not be assignable.
interface InsertTransactionLike<T> {
  mutations: ReadonlyArray<{ modified: T }>;
}

interface UpdateTransactionLike<T> {
  mutations: ReadonlyArray<{ original: T; modified: T; changes: Partial<T> }>;
}

interface DeleteTransactionLike<T> {
  mutations: ReadonlyArray<{ original: T }>;
}

interface CollectionCell<T> {
  current: {
    utils: {
      writeUpsert(row: T): void;
      writeDelete(id: never): void;
    };
  } | null;
}

export interface OfflineHandlersDeps<T> {
  runtime: OfflineRuntime;
  entity: OutboxEntity;
  /** Same mutable-cell pattern as the comments collection: handlers
   *  need the collection, which doesn't exist until createCollection
   *  returns. */
  cell: CollectionCell<T>;
  getId(row: T): string;
}

/**
 * Offline-first mutation handlers shared by every collection factory.
 *
 * Instead of calling the API inline (and rolling back on failure),
 * each mutation is appended to the durable outbox and immediately
 * promoted to the synced store (`writeUpsert`/`writeDelete` — the same
 * write path realtime events use). The handlers never throw for
 * network conditions: the drainer replays the queue when the server is
 * reachable, and the post-drain refetch reconciles canonical state.
 * `{ refetch: false }` stops the framework from calling the queryFn
 * (which would fail offline and is redundant online — the drainer
 * refetches once per drained batch instead of once per mutation).
 */
export function offlineCollectionHandlers<T extends object>({
  runtime,
  entity,
  cell,
  getId,
}: OfflineHandlersDeps<T>) {
  return {
    onInsert: async ({
      transaction,
    }: {
      transaction: InsertTransactionLike<T>;
    }) => {
      for (const m of transaction.mutations) {
        await runtime.enqueue(
          {
            entity,
            kind: "create",
            entityId: getId(m.modified),
            payload: m.modified,
          },
          { preferServer: true },
        );
        cell.current?.utils.writeUpsert(m.modified);
      }
      return { refetch: false };
    },
    onUpdate: async ({
      transaction,
    }: {
      transaction: UpdateTransactionLike<T>;
    }) => {
      for (const m of transaction.mutations) {
        await runtime.enqueue({
          entity,
          kind: "update",
          entityId: getId(m.original),
          payload: m.changes,
        });
        cell.current?.utils.writeUpsert(m.modified);
      }
      return { refetch: false };
    },
    onDelete: async ({
      transaction,
    }: {
      transaction: DeleteTransactionLike<T>;
    }) => {
      for (const m of transaction.mutations) {
        await runtime.enqueue({
          entity,
          kind: "delete",
          entityId: getId(m.original),
        });
        try {
          cell.current?.utils.writeDelete(getId(m.original) as never);
        } catch {
          // Row already absent from the synced store — fine.
        }
      }
      return { refetch: false };
    },
  };
}
