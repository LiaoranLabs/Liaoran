import * as projectService from "../../services/project";
import * as taskService from "../../services/task";
import type { ToolDeps } from "./types";

/**
 * Resolve the project a tool should operate on: an explicit `projectId`
 * wins, else the source/current task's project, else the run's
 * `deps.projectId`. Returns null when none can be determined.
 *
 * Shared by the memory tools (and any future project-scoped tool) so the
 * fallback precedence is defined once.
 */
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
