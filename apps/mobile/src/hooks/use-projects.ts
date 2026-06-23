import type { Project } from "@liaoran/shared";
import { useCallback, useState } from "react";
import { api } from "../api/client";
import {
  projectsCollection,
  type ProjectWithRole,
} from "../collections/projects";

export { useProject, useProjects } from "@liaoran/shared/hooks/use-projects";

interface CreateProjectData {
  name: string;
  description?: string | null;
}

export function useCreateProject() {
  const [isPending, setIsPending] = useState(false);

  const mutateAsync = useCallback(async (data: CreateProjectData) => {
    setIsPending(true);
    try {
      const created = await api.post<Project & { role?: ProjectWithRole["role"] }>(
        "/projects",
        data,
      );
      const withRole: ProjectWithRole = {
        ...created,
        role: created.role ?? "admin",
      };
      projectsCollection.utils.writeUpsert(withRole);
      return withRole;
    } finally {
      setIsPending(false);
    }
  }, []);

  return { mutateAsync, isPending };
}
