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
    }),
  );
  // Start sync eagerly so that collection.utils.refetch() and
  // collection.preload() both work immediately without waiting for a
  // subscriber. In production the React provider mounts immediately;
  // in tests this lets us call utils.refetch() after construction.
  collection.startSyncImmediate();
  return collection;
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
