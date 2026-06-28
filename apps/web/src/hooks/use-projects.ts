import {
  createLocalProject,
  deleteLocalProject,
  updateLocalProject,
  type Project,
  type ProjectWithRole,
} from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { useLocalMutation } from "@/lib/local-mutation";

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
  useLocalMutation<CreateProjectData, CreatedProject>({
    run: async (data) => {
      const project = await createLocalProject(localFirstClient, data);
      return { ...project, pmAgentId: null };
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
  useLocalMutation<UpdateProjectVars, ProjectWithRole>({
    run: async ({ projectId, ...patch }) => {
      return updateLocalProject(localFirstClient, projectId, patch);
    },
    errorToast: "Couldn't update project.",
  });

export const useDeleteProject = () =>
  useLocalMutation<string>({
    run: async (projectId) => {
      await deleteLocalProject(localFirstClient, projectId);
    },
    errorToast: "Couldn't delete project.",
  });
