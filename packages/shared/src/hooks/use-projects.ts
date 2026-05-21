import { useLiveQuery } from "@tanstack/react-db";
import { eq, not } from "@tanstack/db";
import { NONE_ID, toQueryState } from "./internal";
import { useCollections } from "./use-collections-context";

// Hooks below return `ProjectWithRole` (the queryFn-canonical shape
// with the user's joined role). Import that type from
// `@liaoran/shared/collections/projects` if you need it explicitly.

export function useProjects(includeArchived = false) {
  const { projects: projectsCollection } = useCollections();
  const live = useLiveQuery(
    (q) => {
      const chain = q.from({ projects: projectsCollection });
      if (includeArchived) return chain;
      return chain.where(({ projects }) => not(eq(projects.status, "archived")));
    },
    [includeArchived, projectsCollection],
  );
  return { ...toQueryState(live), data: live.data ?? [] };
}

export function useProject(projectId: string | null | undefined) {
  const { projects: projectsCollection } = useCollections();
  const live = useLiveQuery(
    (q) =>
      q
        .from({ projects: projectsCollection })
        .where(({ projects }) => eq(projects.id, projectId ?? NONE_ID))
        .findOne(),
    [projectId, projectsCollection],
  );
  return toQueryState(live, !!projectId);
}
