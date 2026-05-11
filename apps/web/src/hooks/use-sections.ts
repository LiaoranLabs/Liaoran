import type { Section } from "@liaoran/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLiveQuery } from "@tanstack/react-db";
import { eq } from "@tanstack/db";
import { toast } from "sonner";
import { api } from "@/api/client";
import { sectionsCollection } from "@/collections/sections";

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

export function useCreateSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      projectId: string;
      title: string;
      description?: string | null;
      orderNum?: number;
    }) => api.post<Section>("/sections", body),
    onSuccess: (_data, vars) =>
      qc.invalidateQueries({ queryKey: ["sections", { projectId: vars.projectId }] }),
  });
}

interface UpdateSectionVars {
  sectionId: string;
  projectId: string;
  title?: string;
  description?: string | null;
  orderNum?: number | null;
  isCollapsed?: boolean | null;
}

export function useUpdateSection() {
  const startUpdate = (vars: UpdateSectionVars) => {
    const { sectionId, projectId: _projectId, ...patch } = vars;
    return sectionsCollection.update(sectionId, (draft) => {
      Object.assign(draft, patch);
    });
  };

  return {
    mutate: (
      vars: UpdateSectionVars,
      options?: { onSuccess?: (section: Section) => void; onError?: (err: unknown) => void },
    ) => {
      const tx = startUpdate(vars);
      tx.isPersisted.promise
        .then(() => {
          const updated = sectionsCollection.get(vars.sectionId);
          if (updated && options?.onSuccess) options.onSuccess(updated);
        })
        .catch((err) => {
          toast.error("Couldn't update section.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: UpdateSectionVars) => {
      const tx = startUpdate(vars);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't update section.");
        throw err;
      }
      return sectionsCollection.get(vars.sectionId) as Section;
    },
    isPending: false,
  };
}

export function useDeleteSection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sectionId }: { sectionId: string; projectId: string }) =>
      api.delete(`/sections/${sectionId}`),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["sections", { projectId: vars.projectId }] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}
