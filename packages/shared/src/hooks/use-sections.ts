import { useLocalDbSelector } from "./use-local-first-context";

export interface UseSectionsOptions {
  // When true, archived sections are included in the result. The kanban
  // turns this on when the user toggles the "archived" status filter so
  // archived tasks aren't orphaned (they keep their sectionId on archive).
  includeArchived?: boolean;
}

export function useSections(
  projectId: string | null | undefined,
  opts: UseSectionsOptions = {},
) {
  const includeArchived = opts.includeArchived ?? false;
  const data = useLocalDbSelector((db) =>
    projectId
      ? db
          .listSections()
          .filter((section) => section.projectId === projectId)
          .filter((section) => includeArchived || !section.archivedAt)
          .sort(
            (a, b) =>
              (a.orderNum ?? Number.MAX_SAFE_INTEGER) -
                (b.orderNum ?? Number.MAX_SAFE_INTEGER) ||
              a.createdAt.getTime() - b.createdAt.getTime(),
          )
      : undefined,
  );
  return {
    data,
    isLoading: false,
    isError: false,
  };
}
