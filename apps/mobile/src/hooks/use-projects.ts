import { createLocalProject } from "@liaoran/shared";
import { useCallback, useState } from "react";
import { useSpaceLocalFirstClient } from "../lib/local-first";

export { useProject, useProjects } from "@liaoran/shared/hooks/use-projects";

interface CreateProjectData {
  name: string;
  description?: string | null;
}

export function useCreateProject() {
  const localFirstClient = useSpaceLocalFirstClient();
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(
    async (data: CreateProjectData) => {
      setIsPending(true);
      try {
        return await createLocalProject(localFirstClient, data);
      } finally {
        setIsPending(false);
      }
    },
    [localFirstClient],
  );

  return { mutateAsync, isPending };
}
