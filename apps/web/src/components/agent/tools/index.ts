


import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";
import { getResultText, type ToolRenderer } from "./types";

import { renderer as fileRead } from "./file-read";
import { renderer as fileEdit } from "./file-edit";
import { renderer as fileWrite } from "./file-write";
import { exec } from "./exec";
import {
  attachView,
  bashView,
  deleteView,
  fetchView,
  findView,
  grepView,
  listView,
} from "./workspace-views";
import {
  projectsList,
  renderEnvelopeDetail,
  taskAssign,
  taskComment,
  taskCreate,
  taskUpdate,
  taskView,
  tasksList,
} from "./gtd";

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
  list: listView,
  find: findView,
  grep: grepView,
  delete: deleteView,
  bash: bashView,
  attach_to_task: attachView,
  fetch_url: fetchView,
};

function get(toolName?: string): ToolRenderer | undefined {
  return toolName ? RENDERERS[toolName] : undefined;
}

export function renderCustomResult(
  call: AgentStepLog,
  result?: AgentStepLog,
): React.ReactNode | null {
  const specific = get(call.toolName)?.renderResult?.(call, result);
  if (specific) return specific;



  const raw = getResultText(result);
  return raw ? renderEnvelopeDetail(raw) : null;
}
