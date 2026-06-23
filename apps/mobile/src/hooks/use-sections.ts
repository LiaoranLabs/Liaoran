import type { Section } from "@liaoran/shared";
import { useCallback, useState } from "react";
import { api } from "../api/client";
import { sectionsCollection } from "../collections/sections";

export {
  useSections,
  type UseSectionsOptions,
} from "@liaoran/shared/hooks/use-sections";

interface CreateSectionData {
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
}

export function useCreateSection() {
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(async (data: CreateSectionData) => {
    setIsPending(true);
    try {
      const created = await api.post<Section>("/sections", data);
      sectionsCollection.utils.writeUpsert(created);
      return created;
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mutateAsync, isPending };
}
