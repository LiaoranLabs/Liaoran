import { useLiveQuery } from "@tanstack/react-db";
import { and, eq, isNull } from "@tanstack/db";
import { NONE_ID, toQueryState } from "./internal";
import { useCollections } from "./use-collections-context";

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
  const { sections: sectionsCollection } = useCollections();
  const includeArchived = opts.includeArchived ?? false;
  const live = useLiveQuery(
    (q) =>
      q
        .from({ sections: sectionsCollection })
        .where(({ sections }) =>
          includeArchived
            ? eq(sections.projectId, projectId ?? NONE_ID)
            : and(
                eq(sections.projectId, projectId ?? NONE_ID),
                isNull(sections.archivedAt),
              ),
        )
        // Match the kanban-board's expected column order: orderNum
        // primary, createdAt as tiebreaker for legacy sections without
        // an orderNum assigned.
        .orderBy(({ sections }) => sections.orderNum)
        .orderBy(({ sections }) => sections.createdAt),
    [projectId, includeArchived, sectionsCollection],
  );
  return toQueryState(live, !!projectId);
}
