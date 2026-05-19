/**
 * Cloud-side tool catalog. Each tool is built by a factory that closes
 * over `ToolDeps` and returns an AI SDK `tool({ inputSchema, execute })`.
 * Workspace file tools (read/write/edit/list/grep/find) are auto-
 * registered by Think off `this.workspace`, so they're not listed here.
 */
import type { ToolSet } from "ai";
import { createAttachToTaskTool } from "./attach-to-task";
import { createProjectViewTool } from "./project-view";
import { createProjectsListTool } from "./projects-list";
import {
  createGetCurrentWorkspaceTool,
  createSetWorkspaceTool,
} from "./set-workspace";
import { createTaskAssignTool } from "./task-assign";
import { createTaskCommentTool } from "./task-comment";
import { createTaskCreateTool } from "./task-create";
import { createTaskUpdateTool } from "./task-update";
import { createTaskViewTool } from "./task-view";
import { createTasksListTool } from "./tasks-list";
import { createWebFetchTool } from "./web-fetch";
import { createWebSearchTool } from "./web-search";
import type { ToolDeps } from "./types";

export type { ToolDeps } from "./types";

// Tools that read deps.workspaceBinding (legacy set_workspace mechanism).
// When the binding is absent, skip registering them so they don't TypeError
// at call time. Phase-1-of-2 transitional guard; T9 removes set_workspace /
// get_current_workspace entirely and T10 rewrites attach_to_task to not need
// the binding, at which point this guard becomes dead code and can be
// removed in the same PR.
const WORKSPACE_BINDING_TOOLS = new Set([
  "set_workspace",
  "get_current_workspace",
  "attach_to_task",
]);

const ALL_BUILDERS = {
  tasks_list: createTasksListTool,
  task_view: createTaskViewTool,
  task_create: createTaskCreateTool,
  task_update: createTaskUpdateTool,
  task_assign: createTaskAssignTool,
  task_comment: createTaskCommentTool,
  attach_to_task: createAttachToTaskTool,
  projects_list: createProjectsListTool,
  project_view: createProjectViewTool,
  set_workspace: createSetWorkspaceTool,
  get_current_workspace: createGetCurrentWorkspaceTool,
  web_search: createWebSearchTool,
  web_fetch: createWebFetchTool,
} as const satisfies Record<string, (deps: ToolDeps) => unknown>;

export const CLOUD_TOOL_NAMES = Object.keys(
  ALL_BUILDERS,
) as (keyof typeof ALL_BUILDERS)[];

/**
 * Build an AI SDK `ToolSet` for the run's deps, optionally filtered by
 * an `allowed` whitelist (e.g. botConfig.tools).
 *
 * @param deps run context (db, workspace, broadcast, etc.)
 * @param allowed optional whitelist; if omitted, every tool is enabled
 */
export function buildToolSet(deps: ToolDeps, allowed?: string[]): ToolSet {
  const filter = allowed ? new Set(allowed) : null;
  const out: ToolSet = {};
  for (const [name, builder] of Object.entries(ALL_BUILDERS)) {
    if (filter && !filter.has(name)) continue;
    if (WORKSPACE_BINDING_TOOLS.has(name) && !deps.workspaceBinding) continue;
    out[name] = builder(deps);
  }
  return out;
}
