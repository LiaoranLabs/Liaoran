// React-DOM renderer registry. Pure formatters live in
// @liaoran/shared/agent/tool-format; this file owns renderResult /
// colorizeLine / preserveFormatting.
import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";
import type { ToolRenderer } from "./types";

import { renderer as fileRead } from "./file-read";
import { renderer as fileEdit } from "./file-edit";
import { renderer as fileWrite } from "./file-write";
import { exec } from "./exec";
import {
  projectsList,
  taskAssign,
  taskComment,
  taskCreate,
  taskUpdate,
  taskView,
  tasksList,
} from "./gtd";

export {
  formatCommand,
  getPureRenderer,
  shouldFoldByDefault,
} from "@liaoran/shared/agent/tool-format";

const RENDERERS: Record<string, ToolRenderer> = {
  read: fileRead,
  write: fileWrite,
  edit: fileEdit,
  task_view: taskView,
  task_update: taskUpdate,
  task_comment: taskComment,
  task_create: taskCreate,
  task_assign: taskAssign,
  tasks_list: tasksList,
  projects_list: projectsList,
  sandbox: exec,
  exec,
};

function get(toolName?: string): ToolRenderer | undefined {
  return toolName ? RENDERERS[toolName] : undefined;
}

export function renderCustomResult(
  call: AgentStepLog,
  result?: AgentStepLog,
): React.ReactNode | null {
  return get(call.toolName)?.renderResult?.(call, result) ?? null;
}

export function getResultFormat(toolName?: string): {
  colorizeLine?: (line: string) => React.ReactNode;
  preserveFormatting?: boolean;
} {
  const r = get(toolName);
  return {
    colorizeLine: r?.colorizeLine,
    preserveFormatting: r?.preserveFormatting,
  };
}
