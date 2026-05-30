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
