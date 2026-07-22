import { useLocalDbSelector } from "./use-local-first-context";
import type { Section } from "../schemas/index";

export interface UseSectionsOptions {
  // When true, archived sections are included in the result. The kanban
  // turns this on when the user toggles the "archived" status filter so
  // archived tasks aren't orphaned (they keep their sectionId on archive).
  includeArchived?: boolean;
}

function sectionOrder(a: Section, b: Section): number {
  return (
    (a.orderNum ?? Number.MAX_SAFE_INTEGER) -
      (b.orderNum ?? Number.MAX_SAFE_INTEGER) ||
    a.createdAt.getTime() - b.createdAt.getTime()
  );
}

function visibleSections(sections: Section[], includeArchived: boolean): Section[] {
  return sections
    .filter((section) => includeArchived || !section.archivedAt)
    .sort(sectionOrder);
}

export function useAllSections(opts: UseSectionsOptions = {}) {
  const includeArchived = opts.includeArchived ?? false;
  const data = useLocalDbSelector(
    (db) => visibleSections(db.listSections(), includeArchived),
    [includeArchived],
  );
  return {
    data,
    isLoading: false,
    isError: false,
  };
}

export function useSections(
  projectId: string | null | undefined,
  opts: UseSectionsOptions = {},
) {
  const includeArchived = opts.includeArchived ?? false;
  const data = useLocalDbSelector(
    (db) =>
      projectId
        ? visibleSections(
            db
              .listSections()
              .filter((section) => section.projectId === projectId),
            includeArchived,
          )
        : undefined,
    [projectId, includeArchived],
  );
  return {
    data,
    isLoading: false,
    isError: false,
  };
}
