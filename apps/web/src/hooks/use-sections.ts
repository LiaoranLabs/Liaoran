import { useState } from "react";
import type { Section } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { eq } from "@tanstack/db";
import { toast } from "sonner";
import { api } from "@/api/client";
import { sectionsCollection } from "@/collections/sections";
import { makeCollectionMutation } from "@/lib/collection-mutation";

export function useSections(projectId: string | null | undefined) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ sections: sectionsCollection })
        .where(({ sections }) => eq(sections.projectId, projectId ?? "__none__")),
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

export function useCreateSection() {
  // useState-backed isPending: server allocates the section id so there's
  // a real round-trip with no optimistic insert. Submit buttons gate on it.
  const [isPending, setIsPending] = useState(false);

  const send = async (data: CreateSectionData): Promise<Section> => {
    setIsPending(true);
    try {
      const result = await api.post<Section>("/sections", data);
      sectionsCollection.utils.writeUpsert(result);
      return result;
    } finally {
      setIsPending(false);
    }
  };

  return {
    mutate: (
      data: CreateSectionData,
      options?: { onSuccess?: (section: Section) => void; onError?: (err: unknown) => void },
    ) => {
      send(data)
        .then((result) => options?.onSuccess?.(result))
        .catch((err) => {
          toast.error("Couldn't create section.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (data: CreateSectionData): Promise<Section> => {
      try {
        return await send(data);
      } catch (err) {
        toast.error("Couldn't create section.");
        throw err;
      }
    },
    isPending,
  };
}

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
