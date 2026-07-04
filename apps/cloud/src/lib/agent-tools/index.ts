/**
 * Cloud-side tool catalog. Each tool is built by a factory that closes
 * over `ToolDeps` and returns an AI SDK `tool({ inputSchema, execute })`.
 * Workspace file tools (read/write/edit/list/grep/find) are auto-
 * registered by Think off `this.workspace`, so they're not listed here.
 */
import type { ToolSet } from "ai";
import { createAttachToTaskTool } from "./attach-to-task";
import { createMemoryRecallTool } from "./memory-recall";
import { createMemorySaveTool } from "./memory-save";
import { createProjectViewTool } from "./project-view";
import { createProjectsListTool } from "./projects-list";
import { createTaskAssignTool } from "./task-assign";
import { createTaskCommentTool } from "./task-comment";
import { createTaskCreateTool } from "./task-create";
import { createTaskUpdateTool } from "./task-update";
import { createTaskViewTool } from "./task-view";
import { createTasksListTool } from "./tasks-list";
import { createWebSearchTool } from "./web-search";
import type { ToolDeps } from "./types";

export type { ToolDeps } from "./types";

const ALL_BUILDERS = {
  tasks_list: createTasksListTool,
  task_view: createTaskViewTool,
  task_create: createTaskCreateTool,
  task_update: createTaskUpdateTool,
  task_assign: createTaskAssignTool,
  task_comment: createTaskCommentTool,
  attach_to_task: createAttachToTaskTool,
  memory_save: createMemorySaveTool,
  memory_recall: createMemoryRecallTool,
  projects_list: createProjectsListTool,
  project_view: createProjectViewTool,
  web_search: createWebSearchTool,
} as const satisfies Record<string, (deps: ToolDeps) => unknown>;

export const CLOUD_TOOL_NAMES = Object.keys(
  ALL_BUILDERS,
) as (keyof typeof ALL_BUILDERS)[];

// Retired tool names still stored in older agents' botConfig.tools,
// mapped to their current equivalents. Normalization happens once at
// config-read time so nothing downstream ever sees a dead name.
const LEGACY_TOOL_ALIASES: Record<string, string> = {
  // Replaced by Think's built-in fetch tools (the fetchTools field).
  web_fetch: "fetch_url",
  // Replaced by Think's skill registry off getSkills().
  invoke_skills: "activate_skill",
};

/** Map legacy tool names in a stored allowlist to their current
 * equivalents (deduped, order preserved). */
export function normalizeConfiguredTools(tools: string[]): string[] {
  return Array.from(
    new Set(tools.map((name) => LEGACY_TOOL_ALIASES[name] ?? name)),
  );
}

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
    out[name] = builder(deps);
  }
  return out;
}
