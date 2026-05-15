import type { Comment, CommentWithAuthor } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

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
 */
export function createCommentsCollection(queryClient: QueryClient) {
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
          collection.utils.writeUpsert({ ...optimistic, ...created });
        }
        return { refetch: false };
      },
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const serverRow = await api.patch<Comment>(
            `/comments/${m.original.id}`,
            { text: (m.changes as { text?: string }).text },
          );
          const existing = collection.get(m.original.id);
          if (existing) {
            collection.utils.writeUpsert({ ...existing, ...serverRow });
          }
        }
        return { refetch: false };
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/comments/${m.original.id}`);
          try {
            collection.utils.writeDelete(m.original.id);
          } catch {
            /* already gone — fine */
          }
        }
        return { refetch: false };
      },
    }),
  );
  collection.startSyncImmediate();
  return collection;
}

export const commentsCollection = createCommentsCollection(sharedQueryClient);

/**
 * Pull a task's comments from the server and merge them into the
 * collection. Idempotent; safe to call every time a task detail
 * mounts. The collection holds the union of every task's comments
 * the user has visited this session — small, and useLiveQuery
 * filters per-task.
 */
export async function loadCommentsForTask(taskId: string): Promise<void> {
  const rows = await api.get<CommentWithAuthor[]>(
    `/comments?taskId=${taskId}`,
  );
  for (const row of rows) commentsCollection.utils.writeUpsert(row);
}
