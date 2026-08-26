import * as projectService from "../../services/project";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";


export async function resolveToolProjectId(
  deps: ToolDeps,
  args: { projectId?: string; sourceTaskId?: string },
): Promise<string | null> {
  if (args.projectId) return args.projectId;
  const sourceTaskId = args.sourceTaskId ?? deps.taskId;
  if (!sourceTaskId) return deps.projectId ?? null;
  const task = await taskService.getTask(deps.db, sourceTaskId);
  return task?.projectId ?? deps.projectId ?? null;
}

export async function resolveToolProject(
  deps: ToolDeps,
  args: { projectId?: string; sourceTaskId?: string },
): Promise<{ id: string; name: string } | null> {
  const projectId = await resolveToolProjectId(deps, args);
  if (!projectId) return null;
  const project = await projectService.getProject(deps.db, projectId);
  if (!project?.name) return null;
  return { id: projectId, name: project.name };
}
