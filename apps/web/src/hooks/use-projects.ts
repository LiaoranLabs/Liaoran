import {
  createLocalProject,
  deleteLocalProject,
  updateLocalProject,
  type Project,
  type ProjectWithRole,
  type UpdateLocalProjectPatch,
} from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";
import { useLocalMutation } from "@/lib/local-mutation";


export { useProjects, useProject } from "@liaoran/shared/hooks/use-projects";

interface CreateProjectData {
  name: string;
  description?: string | null;
  personas?: string[];
}

type CreatedProject = Project & { pmAgentId: string | null };



export const useCreateProject = () =>
  useLocalMutation<CreateProjectData, CreatedProject>({
    run: async (data) => {
      const project = await createLocalProject(localFirstClient, data);
      return { ...project, pmAgentId: null };
    },
    errorToast: "Couldn't create project.",
  });

interface UpdateProjectVars extends UpdateLocalProjectPatch {
  projectId: string;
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
