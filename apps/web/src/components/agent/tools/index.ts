/**
 * Tool renderer registry.
 * Each tool has its own file: tools/{tool}.ts
 * Add new tools by creating a file and registering it here.
 */
import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";
import type { ToolRenderer } from "./types";

// File tools
import { renderer as fileRead } from "./file-read";
import { renderer as fileEdit } from "./file-edit";
import { renderer as fileWrite } from "./file-write";

// Search & navigation
import { renderer as glob } from "./glob";
import { renderer as grep } from "./grep";
import { renderer as ls } from "./ls";
import { renderer as shell } from "./shell";
import { renderer as lsp } from "./lsp";

// Kanban tools
import { renderer as boardView } from "./kanban/board-view";
import { renderer as cardCreate } from "./kanban/card-create";
import { renderer as cardUpdate } from "./kanban/card-update";
import { renderer as cardComment } from "./kanban/card-comment";
import { renderer as listCreate } from "./kanban/list-create";
import { renderer as listUpdate } from "./kanban/list-update";
import { renderer as cardExplain } from "./card-explain";
import { renderer as agentDispatch } from "./kanban/agent-dispatch";
import { renderer as agentCreate } from "./kanban/agent-create";
import {
  projectView as gtdProjectView,
  projectsList,
  taskAssign,
  taskComment,
  taskCreate,
  taskUpdate,
  taskView,
  tasksList,
} from "./gtd";

// Memory tools
import { renderer as memoryRead } from "./memory/memory-read";
import { renderer as memoryWrite } from "./memory/memory-write";
import { renderer as memoryDelete } from "./memory/memory-delete";

// Skills
import { renderer as skillInvoke } from "./skill-invoke";
import { renderer as discoverSkills } from "./discover-skills";
import { renderer as toolSearch } from "./tool-search";

// Web tools
import { renderer as webFetch } from "./web-fetch";
import { renderer as webSearch } from "./web-search";

// Code execution
import { renderer as executeCode } from "./execute-code";

// Browser tools
import {
  navigate, snapshot, click, type_, scroll,
  press, back, getImages, vision, console_,
} from "./browser/browser";

const RENDERERS: Record<string, ToolRenderer> = {
  // File
  file_read: fileRead,
  file_edit: fileEdit,
  file_write: fileWrite,
  // Search & navigation
  glob, grep, ls, shell, lsp,
  // Kanban
  board_view: boardView,
  card_create: cardCreate,
  card_update: cardUpdate,
  card_comment: cardComment,
  card_explain: cardExplain,
  list_create: listCreate,
  list_update: listUpdate,
  agent_dispatch: agentDispatch,
  agent_create: agentCreate,
  // GTD task workflow
  task_view: taskView,
  task_update: taskUpdate,
  task_comment: taskComment,
  task_create: taskCreate,
  task_assign: taskAssign,
  tasks_list: tasksList,
  projects_list: projectsList,
  // Current project_view output is GTD-shaped.
  project_view: gtdProjectView,
  // Memory
  memory_read: memoryRead,
  memory_write: memoryWrite,
  memory_delete: memoryDelete,
  // Skills
  skill_invoke: skillInvoke,
  discover_skills: discoverSkills,
  tool_search: toolSearch,
  // Web
  web_fetch: webFetch,
  web_search: webSearch,
  // Code
  execute_code: executeCode,
  // Browser
  browser_navigate: navigate,
  browser_snapshot: snapshot,
  browser_click: click,
  browser_type: type_,
  browser_scroll: scroll,
  browser_press: press,
  browser_back: back,
  browser_get_images: getImages,
  browser_vision: vision,
  browser_console: console_,
};

// ─── Public API ─────────────────────────────────────────

function get(toolName?: string): ToolRenderer | undefined {
  return toolName ? RENDERERS[toolName] : undefined;
}

export function formatCommand(entry: AgentStepLog): string {
  const args = entry.args ?? {};
  const fmt = get(entry.toolName)?.formatCommand;
  if (fmt) return fmt(args);

  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    const str = typeof value === "string" ? value : JSON.stringify(value);
    if (str.includes(" ") || str.includes("\n")) {
      parts.push(`${key}="${str}"`);
    } else {
      parts.push(str);
    }
  }
  return parts.length > 0 ? parts.join(" ") : "(no args)";
}

export function shouldFoldByDefault(toolName?: string): boolean {
  return get(toolName)?.foldByDefault ?? false;
}

export function renderCustomResult(call: AgentStepLog, result?: AgentStepLog): React.ReactNode | null {
  return get(call.toolName)?.renderResult?.(call, result) ?? null;
}

export function getResultFormat(toolName?: string): {
  colorizeLine?: (line: string) => React.ReactNode;
  preserveFormatting: boolean;
} {
  const r = get(toolName);
  return {
    colorizeLine: r?.colorizeLine,
    preserveFormatting: r?.preserveFormatting ?? false,
  };
}
