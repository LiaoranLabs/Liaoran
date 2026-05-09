/**
 * Tool renderer registry — covers exactly the tool surface the cloud
 * agent emits today: the @cloudflare/think workspace tools (read,
 * write, edit, list, find, grep, delete) and the GTD tools defined
 * in apps/cloud/src/lib/ai-tools.ts. Everything else (legacy server
 * tool names, browser, memory, web, code-exec, skills, kanban) was
 * dead inventory and got removed alongside this cleanup.
 */
import type { AgentStepLog } from "@/components/agent/agent-task-log-feed.helpers";
import type { ToolRenderer } from "./types";

import { renderer as fileRead } from "./file-read";
import { renderer as fileEdit } from "./file-edit";
import { renderer as fileWrite } from "./file-write";
import { renderer as glob } from "./glob";
import { renderer as ls } from "./ls";
import {
  projectsList,
  taskAssign,
  taskComment,
  taskCreate,
  taskUpdate,
  taskView,
  tasksList,
} from "./gtd";

// Workspace surface differs from the legacy renderers in two places:
// `grep` takes `query` (not `pattern`), and `delete` had no legacy
// equivalent. Define both inline rather than spinning up tiny files.
const grepRenderer: ToolRenderer = {
  foldByDefault: true,
  formatCommand: (a) => {
    const q = typeof a.query === "string" ? a.query : "";
    return q ? `grep "${q}"` : "grep";
  },
};

const deleteRenderer: ToolRenderer = {
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path : "";
    return p ? `rm ${p}` : "rm";
  },
};

const RENDERERS: Record<string, ToolRenderer> = {
  // Think workspace tools (auto-registered off this.workspace)
  read: fileRead,
  write: fileWrite,
  edit: fileEdit,
  list: ls,
  find: glob,
  grep: grepRenderer,
  delete: deleteRenderer,
  // GTD tools (apps/cloud/src/lib/agent-tools)
  task_view: taskView,
  task_update: taskUpdate,
  task_comment: taskComment,
  task_create: taskCreate,
  task_assign: taskAssign,
  tasks_list: tasksList,
  projects_list: projectsList,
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
    if (value === undefined) continue;
    // JSON.stringify(undefined) is undefined (not "undefined"), so the
    // `value === undefined` guard above keeps us safe; callers do still
    // pass `null`, which stringifies to "null" and is fine to render.
    const str =
      typeof value === "string" ? value : (JSON.stringify(value) ?? "");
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
  preserveFormatting?: boolean;
} {
  const r = get(toolName);
  return {
    colorizeLine: r?.colorizeLine,
    preserveFormatting: r?.preserveFormatting,
  };
}
