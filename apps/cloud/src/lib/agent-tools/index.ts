import type { ToolSet } from "ai";
import { createAttachToTaskTool } from "./attach-to-task";
import { createBrowserTool } from "./browser";
import { createSandboxJobTool, createSandboxTool } from "./sandbox";
import { createExposePreviewTool } from "./expose-preview";
import { createStartServerTool } from "./start-server";
import { createExecuteCodeTool } from "./execute-code";
import { createFetchUrlTool } from "./fetch-url";
import { createMemoryRecallTool } from "./memory-recall";
import { createMemorySaveTool } from "./memory-save";
import { createProjectViewTool } from "./project-view";
import { createProjectsListTool } from "./projects-list";
import { createSectionUpdateTool } from "./section-update";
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
  section_update: createSectionUpdateTool,
  web_search: createWebSearchTool,
  fetch_url: createFetchUrlTool,
  browser: createBrowserTool,
  execute_code: createExecuteCodeTool,
  sandbox: createSandboxTool,
  sandbox_job: createSandboxJobTool,
  start_server: createStartServerTool,
  expose_preview: createExposePreviewTool,
  activate_skill: createActivateSkillTool,
  read_skill_resource: createReadSkillResourceTool,
  run_skill_script: createRunSkillScriptTool,
} as const satisfies Record<CloudToolName, (deps: ToolDeps) => unknown>;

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
