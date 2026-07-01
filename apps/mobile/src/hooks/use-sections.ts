import { createLocalSection } from "@liaoran/shared";
import { useCallback, useState } from "react";
import { localFirstClient } from "../lib/local-first";

export {
  useAllSections,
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
      return await createLocalSection(localFirstClient, data);
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mutateAsync, isPending };
}
