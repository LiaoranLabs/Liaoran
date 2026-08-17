/**
 * Cloud-side tool catalog. Each tool is built by a factory that closes
 * over `ToolDeps` and returns an AI SDK `tool({ inputSchema, execute })`.
 * Workspace file tools (read/write/edit/list/grep/find) are auto-
 * registered by Think off `this.workspace`, so they're not listed here.
 */
import type { ToolSet } from "ai";
import { createAttachToTaskTool } from "./attach-to-task";
import { createSandboxTool } from "./sandbox";
import { createExposePreviewTool } from "./expose-preview";
import { createSandboxCpTool } from "./sandbox-cp";
import { createStartServerTool } from "./start-server";
import { createExecuteCodeTool } from "./execute-code";
import { createFetchUrlTool } from "./fetch-url";
import { createMemoryRecallTool } from "./memory-recall";
import { createMemorySaveTool } from "./memory-save";
import { createProjectViewTool } from "./project-view";
import { createProjectsListTool } from "./projects-list";
import { createTaskAssignTool } from "./task-assign";
import { createTaskChangesTool } from "./task-changes";
import { createTaskCommentTool } from "./task-comment";
import { createTaskCreateTool } from "./task-create";
import { createTaskUpdateTool } from "./task-update";
import { createTaskViewTool } from "./task-view";
import { createTasksListTool } from "./tasks-list";
import { createUpdatePlanTool } from "./update-plan";
import { createWebSearchTool } from "./web-search";
import {
  createActivateSkillTool,
  createReadSkillResourceTool,
  createRunSkillScriptTool,
} from "./skill-tools";
// TYPE-ONLY import — erased at compile time. A runtime import of
// ai-tools here would close the module cycle index → builders →
// services/agent → personas → ai-tools.
import type { CloudToolName } from "../ai-tools";
import type { ToolDeps } from "./types";

export type { ToolDeps } from "./types";

const ALL_BUILDERS = {
  tasks_list: createTasksListTool,
  task_changes: createTaskChangesTool,
  task_view: createTaskViewTool,
  task_create: createTaskCreateTool,
  task_update: createTaskUpdateTool,
  task_assign: createTaskAssignTool,
  task_comment: createTaskCommentTool,
  update_plan: createUpdatePlanTool,
  attach_to_task: createAttachToTaskTool,
  memory_save: createMemorySaveTool,
  memory_recall: createMemoryRecallTool,
  projects_list: createProjectsListTool,
  project_view: createProjectViewTool,
  web_search: createWebSearchTool,
  fetch_url: createFetchUrlTool,
  execute_code: createExecuteCodeTool,
  sandbox: createSandboxTool,
  sandbox_cp: createSandboxCpTool,
  start_server: createStartServerTool,
  expose_preview: createExposePreviewTool,
  activate_skill: createActivateSkillTool,
  read_skill_resource: createReadSkillResourceTool,
  run_skill_script: createRunSkillScriptTool,
  // `satisfies Record<CloudToolName, …>` locks this registry to the
  // catalog descriptors in ai-tools.ts in BOTH directions — a builder
  // without a catalog entry or a catalog name without a builder is a
  // type error.
} as const satisfies Record<CloudToolName, (deps: ToolDeps) => unknown>;

/**
 * Build an AI SDK `ToolSet` for the run's deps, optionally filtered by
 * an `allowed` whitelist (e.g. botConfig.tools).
 *
 * Builders that depend on optional deps (execute_code needs
 * `deps.codemode`, the skill tools need `deps.skillTools`) return null
 * when their inputs are absent — the name is simply skipped, so the
 * same registry serves consumers with different capabilities (parent
 * agent, sub-agent, codemode sandbox).
 *
 * @param deps run context (db, workspace, broadcast, etc.)
 * @param allowed optional whitelist; if omitted, every tool is enabled
 */
export function buildToolSet(deps: ToolDeps, allowed?: string[]): ToolSet {
  const filter = allowed ? new Set(allowed) : null;
  const out: ToolSet = {};
  for (const [name, builder] of Object.entries(ALL_BUILDERS)) {
    if (filter && !filter.has(name)) continue;
    const tool = builder(deps);
    if (tool == null) continue;
    out[name] = tool;
  }
  return out;
}
