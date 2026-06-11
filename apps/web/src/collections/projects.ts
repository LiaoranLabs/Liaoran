import { createProjectsCollection as createShared } from "@liaoran/shared/collections/projects";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { offlineRuntime } from "@/offline/runtime";
import { queryClient as sharedQueryClient } from "@/query-client";

// Preserve the existing public type re-export so consumers
// `import type { ProjectWithRole } from "@/collections/projects"` keep working.
export type { ProjectWithRole } from "@liaoran/shared/collections/projects";

export function createProjectsCollection(queryClient: QueryClient) {
  return createShared({ api, queryClient });
}

export const projectsCollection = createShared({
  api,
  queryClient: sharedQueryClient,
  offline: offlineRuntime,
});
