import type { Project, ProjectRole } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

/**
 * The list endpoint joins the user's role on each project row, so the
 * cache shape includes `role`. Strip it / treat as readonly if you
 * need the bare Project shape.
 */
export type ProjectWithRole = Project & { role: ProjectRole };

/**
 * Builds the projectsCollection bound to a QueryClient instance.
 * Tests use this to create isolated collections per test; production
 * code uses the exported `projectsCollection` singleton below.
 *
 * The queryFn fetches EVERY project the user can see, archived
 * included (one shot, kept in the cache). Live queries client-side
 * filter the archived flag for views that hide archived rows.
 */
export function createProjectsCollection(queryClient: QueryClient) {
  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["projects-collection"],
      queryFn: () =>
        api.get<ProjectWithRole[]>("/projects?includeArchived=true"),
      getKey: (project) => project.id,
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.patch<Project>(`/projects/${m.original.id}`, m.changes);
        }
        await refetchCollection(queryClient);
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/projects/${m.original.id}`);
        }
        await refetchCollection(queryClient);
      },
    }),
  );
  // Same pattern as tasksCollection — eager sync at construction so
  // tests' collection.utils.refetch() works without a subscriber, and
  // production has data ready before the first view mounts.
  collection.startSyncImmediate();
  return collection;
}

// Trigger refetch by hitting the same queryKey via the underlying
// QueryClient — avoids a circular reference on `projectsCollection`
// (handlers close over queryClient, not the collection).
async function refetchCollection(queryClient: QueryClient) {
  await queryClient.refetchQueries({ queryKey: ["projects-collection"] });
}

export const projectsCollection = createProjectsCollection(sharedQueryClient);
