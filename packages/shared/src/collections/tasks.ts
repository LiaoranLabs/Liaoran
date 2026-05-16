import { TaskSchema, type Task, type TaskStatus } from "../schemas/index";
import type { HttpClient } from "../http/types";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { stripNullFields } from "../util/strip-null-fields";

// CreateTaskInput rejects null for these array-typed fields (the DB-row
// shape allows null, the wire shape does not). Strip before POSTing.
const TASK_CREATE_NULL_FIELDS = [
  "contexts",
  "attachments",
  "checklist",
] as const satisfies readonly (keyof Task)[];

export interface CreateTasksCollectionDeps {
  api: HttpClient;
  queryClient: QueryClient;
}

/**
 * Builds the tasksCollection bound to a QueryClient + HttpClient.
 *
 * The queryFn fetches EVERY user-visible task in one shot (kind=all,
 * includeArchived=true) so that client-side live queries can filter
 * any subset without round-trips. This trades a larger initial
 * payload for instant filter/search latency.
 */
export function createTasksCollection({
  api,
  queryClient,
}: CreateTasksCollectionDeps) {
  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["tasks-collection"],
      // Parse through Zod so `z.coerce.date()` actually fires — without
      // this, dueDate/createdAt/etc. arrive as ISO strings and any consumer
      // calling Date methods on them crashes at runtime.
      queryFn: async () => {
        const raw = await api.get<unknown[]>(
          "/tasks?kind=all&includeArchived=true",
        );
        return TaskSchema.array().parse(raw);
      },
      getKey: (task) => task.id,
      onInsert: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.post<Task>(
            "/tasks",
            stripNullFields(m.modified, TASK_CREATE_NULL_FIELDS),
          );
        }
        // useTaskQuery (server-side faceting) is a parallel read path;
        // keep its cache fresh.
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onUpdate: async ({ transaction }) => {
        let labelsTouched = false;
        for (const m of transaction.mutations) {
          await api.patch<Task>(`/tasks/${m.original.id}`, m.changes);
          if ("contexts" in m.changes) labelsTouched = true;
        }
        if (labelsTouched) {
          queryClient.invalidateQueries({ queryKey: ["labels"] });
          queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
        }
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onDelete: async ({ transaction }) => {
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

// Co-located so any future collection-aware code reuses the same predicate
// semantics.
export interface TasksFilter {
  status?: TaskStatus;
  projectId?: string;
  includeArchived?: boolean;
  kind?: "user" | "all";
}
