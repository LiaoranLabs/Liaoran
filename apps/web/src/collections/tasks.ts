import type { Task, TaskStatus } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

/**
 * Builds the tasksCollection bound to a QueryClient instance.
 * Tests use this to create isolated collections per test; production
 * code uses the exported `tasksCollection` singleton below.
 *
 * The queryFn fetches EVERY user-visible task in one shot (kind=all,
 * includeArchived=true) so that client-side live queries can filter
 * any subset without round-trips. This trades a larger initial
 * payload for instant filter/search latency.
 */
export function createTasksCollection(queryClient: QueryClient) {
  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["tasks-collection"],
      queryFn: () =>
        api.get<Task[]>("/tasks?kind=all&includeArchived=true"),
      getKey: (task) => task.id,
      onInsert: async ({ transaction }) => {
        // Write the server response directly into the collection so
        // server-derived fields (createdAt, updatedAt, defaults) replace
        // the optimistic guess. Cheaper than a full-list refetch.
        for (const m of transaction.mutations) {
          const serverRow = await api.post<Task>(
            "/tasks",
            normalizeForCreate(m.modified),
          );
          collection.utils.writeUpsert(serverRow);
        }
        // Legacy ["tasks-query"] readers (server-side filtered/paginated
        // views) still live on TanStack Query — invalidate so they refetch.
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const serverRow = await api.patch<Task>(
            `/tasks/${m.original.id}`,
            m.changes,
          );
          collection.utils.writeUpsert(serverRow);
          // When `contexts` changed, the label join table is affected —
          // invalidate the label caches so any open label-aware view refetches.
          if ("contexts" in m.changes) {
            queryClient.invalidateQueries({ queryKey: ["labels"] });
            queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
            queryClient.invalidateQueries({ queryKey: ["task-labels", m.original.id] });
          }
        }
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onDelete: async ({ transaction }) => {
        // Optimistic delete already removed the row; the server call
        // confirms persistence. No write-through needed — server returns
        // no row, and the cache is already correct.
        for (const m of transaction.mutations) {
          await api.delete(`/tasks/${m.original.id}`);
        }
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
    }),
  );
  // Start sync eagerly so that collection.utils.refetch() works
  // immediately without waiting for a subscriber. queryCollection's
  // refetch util iterates hashToQueryKey, which is only populated by
  // startSync — without this, refetch() is a no-op on dormant
  // collections.
  collection.startSyncImmediate();
  return collection;
}

// The optimistic Task we insert into the collection carries `null` for
// array-typed fields the user didn't fill in (matches the DB-row shape
// the queryFn loads). The server's CreateTaskInput schema rejects null
// for these — strip them before POSTing so Zod accepts the body. Other
// null fields (description, dueDate, etc.) are accepted by the schema
// and pass through unchanged.
const NULL_ARRAY_FIELDS_TO_STRIP = ["contexts", "attachments", "checklist"] as const;
function normalizeForCreate(task: Task): Task {
  const body = { ...task };
  for (const key of NULL_ARRAY_FIELDS_TO_STRIP) {
    if (body[key] === null) {
      delete (body as Record<string, unknown>)[key];
    }
  }
  return body;
}

export const tasksCollection = createTasksCollection(sharedQueryClient);

// Filter-builder helper used by useTasks. Declared here (not in
// use-tasks.ts) so any future collection-aware code can reuse the
// same predicate semantics.
export interface TasksFilter {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}
