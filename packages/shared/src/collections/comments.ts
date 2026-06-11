import type { Comment, CommentWithAuthor } from "../schemas/index";
import type { HttpClient } from "../http/types";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import type { OfflineRuntime } from "../offline/runtime";
import { offlineCollectionHandlers } from "./offline-handlers";

export interface CreateCommentsCollectionDeps {
  api: HttpClient;
  queryClient: QueryClient;
  /** Routes mutations through the offline outbox when provided. */
  offline?: OfflineRuntime;
}

/**
 * Lazy-loaded per-task comments. Unlike tasks/projects/labels, the
 * server has no "list every comment for this user" endpoint — comments
 * are scoped to a task and the wire only exposes `GET /comments?taskId`.
 * The collection therefore starts empty; `loadCommentsForTask` hydrates
 * it on demand when a task detail opens, and WS events flow rows in via
 * `writeUpsert` / `writeDelete`.
 *
 * Every handler returns `{ refetch: false }` because the framework's
 * default refetch would call the no-op queryFn and wipe the collection.
 * The handlers instead promote optimistic state to canonical with
 * explicit `writeUpsert` / `writeDelete` calls.
 *
 * Returns both the collection and the bound `loadCommentsForTask`
 * loader because the loader closes over the same `api` + `collection`.
 */
export function createCommentsCollection(deps: CreateCommentsCollectionDeps) {
  const { api, queryClient, offline } = deps;

  // A mutable cell so the async handlers can reference `collection`
  // after it is assigned, while still allowing TypeScript to infer the
  // full narrowed type from `createCollection` (explicit annotations
  // widen the type and cause assignment errors).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cell: { current: any } = { current: null };

  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["comments-collection"],
      queryFn: async () => [] as CommentWithAuthor[],
      getKey: (comment) => comment.id,
      onInsert: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const optimistic = m.modified as CommentWithAuthor;
          const created = await api.post<Comment>(
            `/comments/on/${optimistic.taskId}`,
            {
              id: optimistic.id,
              text: optimistic.text,
              ...(optimistic.agentTaskId
                ? { agentTaskId: optimistic.agentTaskId }
                : {}),
            },
          );
          // Server returns Comment (no author join). Keep the
          // optimistic author until the comment.created WS broadcast
          // lands with the canonical CommentWithAuthor.
          // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
          cell.current.utils.writeUpsert({ ...optimistic, ...created });
        }
        return { refetch: false };
      },
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const serverRow = await api.patch<Comment>(
            `/comments/${m.original.id}`,
            { text: (m.changes as { text?: string }).text },
          );
          // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
          const existing = cell.current.get(m.original.id) as
            | CommentWithAuthor
            | undefined;
          if (existing) {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
            cell.current.utils.writeUpsert({ ...existing, ...serverRow });
          }
        }
        return { refetch: false };
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/comments/${m.original.id}`);
          try {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
            cell.current.utils.writeDelete(m.original.id);
          } catch {
            /* already gone — fine */
          }
        }
        return { refetch: false };
      },
      // Offline mode queues comment ops; the outbox executor extracts
      // the wire fields (taskId/text/agentTaskId) from the full
      // optimistic row stored as the payload.
      ...(offline
        ? offlineCollectionHandlers<CommentWithAuthor>({
            runtime: offline,
            entity: "comment",
            cell,
            getId: (comment) => comment.id,
          })
        : null),
    }),
  );
  cell.current = collection;
  offline?.registerCollection("comment", collection);
  collection.startSyncImmediate();

  // Dedupe concurrent calls for the same taskId. Comment threads can
  // mount from several places at once (task detail, toast deep-link,
  // bell-list preview) and we don't want to fan out N copies of the
  // same GET. Settled entries are dropped so a later mount can refresh.
  const inFlight = new Map<string, Promise<void>>();
  const loadCommentsForTask = (taskId: string): Promise<void> => {
    const existing = inFlight.get(taskId);
    if (existing) return existing;
    const promise = (async () => {
      const rows = await api.get<CommentWithAuthor[]>(
        `/comments?taskId=${taskId}`,
      );
      for (const row of rows) collection.utils.writeUpsert(row);
    })().finally(() => {
      inFlight.delete(taskId);
    });
    inFlight.set(taskId, promise);
    return promise;
  };

  return { collection, loadCommentsForTask };
}

export type CommentsCollectionBundle = ReturnType<
  typeof createCommentsCollection
>;
export type CommentsCollection = CommentsCollectionBundle["collection"];
