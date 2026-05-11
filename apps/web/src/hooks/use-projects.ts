import type { Project } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import { eq, not } from "@tanstack/db";
import { api } from "@/api/client";
import { projectsCollection, type ProjectWithRole } from "@/collections/projects";
import { makeCollectionMutation, useAsyncMutation } from "@/lib/collection-mutation";

export function useProjects(includeArchived = false) {
  const live = useLiveQuery(
    (q) => {
      const chain = q.from({ projects: projectsCollection });
      if (includeArchived) return chain;
      return chain.where(({ projects }) => not(eq(projects.status, "archived")));
    },
    [includeArchived],
  );

  return {
    data: live.data as ProjectWithRole[] | undefined,
    isLoading: live.status === "loading" || live.status === "idle",
    isError: live.status === "error",
    isPending: live.status === "loading",
    isSuccess: live.status === "ready",
  };
}

export function useProject(projectId: string | null | undefined) {
  const live = useLiveQuery(
    (q) =>
      q
        .from({ projects: projectsCollection })
        .where(({ projects }) => eq(projects.id, projectId ?? "__none__"))
        .findOne(),
    [projectId],
  );

  return {
    data: (projectId ? live.data : undefined) as ProjectWithRole | undefined,
    isLoading: !!projectId && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

interface CreateProjectData {
  name: string;
  description?: string | null;
  provider?: string;
  model?: string;
  personas?: string[];
}

type CreatedProject = Project & { pmAgentId: string | null };

// Real `isPending` state — server allocates the project id, so no optimistic
// insert. Callers gate submit buttons on it.
export const useCreateProject = () =>
  useAsyncMutation<CreateProjectData, CreatedProject>({
    send: async (data) => {
      const result = await api.post<CreatedProject>("/projects", data);
      // Creator is admin (server's GET /projects join returns the same).
      projectsCollection.utils.writeUpsert({ ...result, role: "admin" });
      return result;
    },
    errorToast: "Couldn't create project.",
  });

interface UpdateProjectVars {
  projectId: string;
  name?: string;
  description?: string | null;
  backgroundUrl?: string | null;
  pmAgentId?: string | null;
  archived?: boolean;
}

export const useUpdateProject = () =>
  makeCollectionMutation<UpdateProjectVars, ProjectWithRole>({
    run: ({ projectId, ...patch }) =>
      projectsCollection.update(projectId, (draft) => {
        Object.assign(draft, patch);
      }),
    readBack: (vars) => projectsCollection.get(vars.projectId),
    errorToast: "Couldn't update project.",
  });

export const useDeleteProject = () =>
  makeCollectionMutation<string>({
    run: (projectId) => projectsCollection.delete(projectId),
    errorToast: "Couldn't delete project.",
  });
