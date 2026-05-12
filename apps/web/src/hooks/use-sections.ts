import type { Section } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { eq } from "@tanstack/db";
import { api } from "@/api/client";
import { sectionsCollection } from "@/collections/sections";
import { makeCollectionMutation, useAsyncMutation } from "@/lib/collection-mutation";

export function useSections(projectId: string | null | undefined) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ sections: sectionsCollection })
        .where(({ sections }) => eq(sections.projectId, projectId ?? "__none__"))
        // Match the kanban-board's expected column order: orderNum
        // primary, createdAt as tiebreaker for legacy sections without
        // an orderNum assigned.
        .orderBy(({ sections }) => sections.orderNum)
        .orderBy(({ sections }) => sections.createdAt),
    [projectId],
  );

  return {
    data: (projectId ? live.data : undefined) as Section[] | undefined,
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
  useAsyncMutation<CreateSectionData, Section>({
    send: async (data) => {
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
  makeCollectionMutation<UpdateSectionVars, Section>({
    run: ({ sectionId, projectId: _projectId, ...patch }) =>
      sectionsCollection.update(sectionId, (draft) => {
        Object.assign(draft, patch);
      }),
    readBack: (vars) => sectionsCollection.get(vars.sectionId),
    errorToast: "Couldn't update section.",
  });

interface DeleteSectionVars {
  sectionId: string;
  projectId: string;
}

export const useDeleteSection = () =>
  makeCollectionMutation<DeleteSectionVars>({
    run: (vars) => sectionsCollection.delete(vars.sectionId),
    errorToast: "Couldn't delete section.",
  });
