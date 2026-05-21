import type { Project } from "@liaoran/shared";
import { api } from "@/api/client";
import { projectsCollection, type ProjectWithRole } from "@/collections/projects";
import { useCollectionMutation } from "@/lib/collection-mutation";

// Reads come from shared (cross-platform with mobile).
export { useProjects, useProject } from "@liaoran/shared/hooks/use-projects";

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
  useCollectionMutation<CreateProjectData, CreatedProject>({
    run: async (data) => {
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
  orderNum?: number | null;
}

export const useUpdateProject = () =>
  useCollectionMutation<UpdateProjectVars, ProjectWithRole>({
    run: async ({ projectId, ...patch }) => {
      await projectsCollection.update(projectId, (draft) => {
        Object.assign(draft, patch);
      }).isPersisted.promise;
      return projectsCollection.get(projectId)!;
    },
    errorToast: "Couldn't update project.",
  });

export const useDeleteProject = () =>
  useCollectionMutation<string>({
    run: async (projectId) => {
      await projectsCollection.delete(projectId).isPersisted.promise;
    },
    errorToast: "Couldn't delete project.",
  });
