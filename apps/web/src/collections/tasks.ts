import type { Task, TaskStatus } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";
import { stripNullFields } from "@/lib/utils";

// CreateTaskInput rejects null for these array-typed fields (the DB-row
// shape allows null, the wire shape does not). Strip before POSTing.
const TASK_CREATE_NULL_FIELDS = [
  "contexts",
  "attachments",
  "checklist",
] as const satisfies readonly (keyof Task)[];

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
            stripNullFields(m.modified, TASK_CREATE_NULL_FIELDS),
          );
          collection.utils.writeUpsert(serverRow);
        }
        // useTaskQuery (server-side faceting) is a parallel read path;
        // keep its cache fresh.
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const serverRow = await api.patch<Task>(
            `/tasks/${m.original.id}`,
            m.changes,
          );
          collection.utils.writeUpsert(serverRow);
          // contexts change touches the label join table.
          if ("contexts" in m.changes) {
            queryClient.invalidateQueries({ queryKey: ["labels"] });
            queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
          }
        }
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/tasks/${m.original.id}`);
          // Promote the optimistic delete to canonical; otherwise the
          // optimistic state drops on handler resolution and the row
          // reappears (queryFn data still has it).
          try {
            collection.utils.writeDelete(m.original.id);
          } catch {
            /* already gone — fine */
          }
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

export const tasksCollection = createTasksCollection(sharedQueryClient);

// Co-located with the collection so any future collection-aware code
// can reuse the same predicate semantics.
export interface TasksFilter {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}
