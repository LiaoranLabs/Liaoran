import type { Section } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { and, eq, isNull } from "@tanstack/db";
import { api } from "@/api/client";
import { sectionsCollection } from "@/collections/sections";
import { useCollectionMutation } from "@/lib/collection-mutation";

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
  const live = useLiveQuery(
    (q) =>
      q
        .from({ sections: sectionsCollection })
        .where(({ sections }) =>
          includeArchived
            ? eq(sections.projectId, projectId ?? "__none__")
            : and(
                eq(sections.projectId, projectId ?? "__none__"),
                isNull(sections.archivedAt),
              ),
        )
        // Match the kanban-board's expected column order: orderNum
        // primary, createdAt as tiebreaker for legacy sections without
        // an orderNum assigned.
        .orderBy(({ sections }) => sections.orderNum)
        .orderBy(({ sections }) => sections.createdAt),
    [projectId, includeArchived],
  );

  return {
    data: projectId ? live.data : undefined,
    isLoading: !!projectId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

interface CreateSectionData {
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
}

// Real `isPending` state — server allocates the section id. Submit buttons
// gate on it.
export const useCreateSection = () =>
  useCollectionMutation<CreateSectionData, Section>({
    run: async (data) => {
      const result = await api.post<Section>("/sections", data);
      sectionsCollection.utils.writeUpsert(result);
      return result;
    },
    errorToast: "Couldn't create section.",
  });

interface UpdateSectionVars {
  sectionId: string;
  projectId: string;
  title?: string;
  description?: string | null;
  orderNum?: number | null;
  isCollapsed?: boolean | null;
}

export const useUpdateSection = () =>
  useCollectionMutation<UpdateSectionVars, Section>({
    run: async ({ sectionId, projectId: _projectId, ...patch }) => {
      await sectionsCollection.update(sectionId, (draft) => {
        Object.assign(draft, patch);
      }).isPersisted.promise;
      return sectionsCollection.get(sectionId)!;
    },
    errorToast: "Couldn't update section.",
  });

interface ArchiveSectionVars {
  sectionId: string;
  projectId: string;
}

// Server-side this is a soft-archive: section row stays (deletedAt
// set), tasks inside it get status="archived" but keep their
// sectionId. The collection's onDelete handler posts to
// /sections/:id/archive — see collections/sections.ts.
export const useArchiveSection = () =>
  useCollectionMutation<ArchiveSectionVars>({
    run: async (vars) => {
      await sectionsCollection.delete(vars.sectionId).isPersisted.promise;
    },
    errorToast: "Couldn't archive section.",
  });

interface UnarchiveSectionVars {
  sectionId: string;
  projectId: string;
}

// Un-archive only flips archivedAt back to null on the section row.
// Tasks inside stay archived — the server can't reliably restore
// their pre-archive status. The user un-archives individual tasks
// from the archived task view if needed.
export const useUnarchiveSection = () =>
  useCollectionMutation<UnarchiveSectionVars, Section>({
    run: async ({ sectionId }) => {
      const result = await api.post<Section>(`/sections/${sectionId}/unarchive`);
      sectionsCollection.utils.writeUpsert(result);
      return result;
    },
    errorToast: "Couldn't un-archive section.",
  });
