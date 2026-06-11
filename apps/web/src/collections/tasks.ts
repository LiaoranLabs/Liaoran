import { createTasksCollection as createShared } from "@liaoran/shared/collections/tasks";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { offlineRuntime } from "@/offline/runtime";
import { queryClient as sharedQueryClient } from "@/query-client";

// Re-export types so existing consumers (`import type { TasksFilter }
// from "@/collections/tasks"`) keep working.
export type { TasksFilter } from "@liaoran/shared/collections/tasks";

// Bridge the legacy single-arg signature used by tests to the new
// `{api, queryClient}` factory in shared. Tests pass a per-test
// QueryClient and continue to use the mocked api singleton from
// `@/api/client`; they exercise the online handlers (no offline
// runtime) while the production singleton routes through the outbox.
export function createTasksCollection(queryClient: QueryClient) {
  return createShared({ api, queryClient });
}

export const tasksCollection = createShared({
  api,
  queryClient: sharedQueryClient,
  offline: offlineRuntime,
});
