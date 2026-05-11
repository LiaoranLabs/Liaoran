import { useState } from "react";
import type { Section } from "@liaoran/shared";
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

interface CreateSectionData {
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
}

export function useCreateSection() {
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
      options?: {
        onSuccess?: (section: Section) => void;
        onError?: (err: unknown) => void;
      },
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

interface DeleteSectionVars {
  sectionId: string;
  projectId: string;
}

export function useDeleteSection() {
  return {
    mutate: (
      vars: DeleteSectionVars,
      options?: { onSuccess?: () => void; onError?: (err: unknown) => void },
    ) => {
      const tx = sectionsCollection.delete(vars.sectionId);
      tx.isPersisted.promise
        .then(() => options?.onSuccess?.())
        .catch((err) => {
          toast.error("Couldn't delete section.");
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars: DeleteSectionVars) => {
      const tx = sectionsCollection.delete(vars.sectionId);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error("Couldn't delete section.");
        throw err;
      }
    },
    isPending: false,
  };
}
