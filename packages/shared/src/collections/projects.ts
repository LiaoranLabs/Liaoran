import type { Project, ProjectRole } from "../schemas/index";
import type { HttpClient } from "../http/types";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";

/**
 * The list endpoint joins the user's role on each project row, so the
 * cache shape includes `role`. Strip it / treat as readonly if you
 * need the bare Project shape.
 */
export type ProjectWithRole = Project & { role: ProjectRole };

export interface CreateProjectsCollectionDeps {
  api: HttpClient;
  queryClient: QueryClient;
}

/**
 * Builds the projectsCollection bound to a QueryClient + HttpClient.
 *
 * The queryFn fetches EVERY project the user can see, archived
 * included (one shot, kept in the cache). Live queries client-side
 * filter the archived flag for views that hide archived rows.
 */
export function createProjectsCollection({
  api,
  queryClient,
}: CreateProjectsCollectionDeps) {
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
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/projects/${m.original.id}`);
        }
      },
    }),
  );
  // Same pattern as tasksCollection — eager sync at construction so
  // tests' collection.utils.refetch() works without a subscriber, and
  // production has data ready before the first view mounts.
  collection.startSyncImmediate();
  return collection;
}
