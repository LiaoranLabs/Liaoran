import type { AgentStepLog } from "./timeline";

/**
 * Platform-agnostic tool-call summary formatters. Each app's renderer
 * layer adds its own React.ReactNode-returning hooks on top of this.
 */
export interface PureToolRenderer {
  formatCommand?: (args: Record<string, unknown>) => string;
  foldByDefault?: boolean;
}

/** Apps register id → name resolvers at startup. Defaults return null
 * (formatter falls back to a short id slice). */
export interface AgentResolvers {
  getTaskTitle: (id: string | null | undefined) => string | null;
  getProjectName: (id: string | null | undefined) => string | null;
  getAgentName: (id: string | null | undefined) => string | null;
}

let resolvers: AgentResolvers = {
  getTaskTitle: () => null,
  getProjectName: () => null,
  getAgentName: () => null,
};

export function setAgentResolvers(next: Partial<AgentResolvers>): void {
  resolvers = { ...resolvers, ...next };
}

function getTaskTitle(id: string | null | undefined): string | null {
  return resolvers.getTaskTitle(id);
}

function getProjectName(id: string | null | undefined): string | null {
  return resolvers.getProjectName(id);
}

function getAgentName(id: string | null | undefined): string | null {
  return resolvers.getAgentName(id);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function shortId(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  return raw.length > 12 ? raw.slice(0, 8) : raw;
}

function quoted(value: unknown): string {
  const raw = text(value);
  return raw ? `"${raw}"` : "";
}

const HUMAN_LABELS: Record<string, string> = {
  assignee: "Assignee",
  assigneeId: "Assignee",
  contexts: "Contexts",
  dueDate: "Due",
  energy: "Energy",
  isFocusedToday: "Today",
  labels: "Labels",
  limit: "Limit",
  parentTaskId: "Parent",
  priority: "Priority",
  projectId: "Project",
  sectionId: "Section",
  status: "Status",
  taskId: "Task",
  title: "Title",
  view: "View",
};

function humanLabel(key: string): string {
  return HUMAN_LABELS[key] ?? key.replace(/Id$/, " ID");
}

function resolveIdValue(key: string, value: string): string {
  if (key === "taskId" || key === "parentTaskId") {
    return getTaskTitle(value) ?? shortId(value) ?? value;
  }
  if (key === "projectId") {
    return getProjectName(value) ?? shortId(value) ?? value;
  }
  if (key === "assigneeId") {
    return getAgentName(value) ?? shortId(value) ?? value;
  }
  return value;
}

function withFilters(
  base: string,
  args: Record<string, unknown>,
  keys: string[],
): string {
  const filters = keys
    .map((key) => {
      const value = args[key];
      if (value === undefined || value === null || value === "") return "";
      if (Array.isArray(value))
        return `${humanLabel(key)}: ${value.join(", ")}`;
      const displayed =
        typeof value === "string" ? resolveIdValue(key, value) : String(value);
      return `${humanLabel(key)}: ${displayed}`;
    })
    .filter(Boolean);
  return filters.length > 0 ? `${base} · ${filters.join(" · ")}` : base;
}

const fileRead: PureToolRenderer = {
  foldByDefault: true,
  formatCommand: (a) => {
    const path = typeof a.path === "string" ? a.path : "";
    return path ? `read ${path}` : "read file";
  },
};

const fileWrite: PureToolRenderer = {
  foldByDefault: true,
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path : "";
    return p ? `write ${p}` : "write file";
  },
};

const fileEdit: PureToolRenderer = {
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path : "";
    return p ? `edit ${p}` : "edit file";
  },
};

const list: PureToolRenderer = {
  formatCommand: (a) => {
    const path = typeof a.path === "string" ? a.path : ".";
    return `ls ${path}`;
  },
};

const find: PureToolRenderer = {
  foldByDefault: true,
  formatCommand: (a) => {
    const pattern = typeof a.pattern === "string" ? a.pattern : "";
    return pattern ? `glob ${pattern}` : "glob";
  },
};

const grep: PureToolRenderer = {
  foldByDefault: true,
  formatCommand: (a) => {
    const q = typeof a.query === "string" ? a.query : "";
    return q ? `grep "${q}"` : "grep";
  },
};

const del: PureToolRenderer = {
  formatCommand: (a) => {
    const p = typeof a.path === "string" ? a.path : "";
    return p ? `rm ${p}` : "rm";
  },
};

const taskView: PureToolRenderer = {
  formatCommand: (args) => {
    const title = getTaskTitle(
      typeof args.taskId === "string" ? args.taskId : undefined,
    );
    if (title) return `View task "${title}"`;
    const id = shortId(args.taskId);
    return id ? `View task ${id}` : "View current task";
  },
};

const taskUpdate: PureToolRenderer = {
  formatCommand: (args) =>
    withFilters("Update task", args, [
      "taskId",
      "status",
      "priority",
      "contexts",
      "dueDate",
      "projectId",
      "sectionId",
      "isFocusedToday",
    ]),
};

const taskComment: PureToolRenderer = {
  formatCommand: (args) => {
    const title = getTaskTitle(
      typeof args.taskId === "string" ? args.taskId : undefined,
    );
    if (title) return `Comment on task "${title}"`;
    const id = shortId(args.taskId);
    return id ? `Comment on task ${id}` : "Comment on current task";
  },
};

const taskCreate: PureToolRenderer = {
  formatCommand: (args) => {
    const title = quoted(args.title);
    return title ? `Create task ${title}` : "Create task";
  },
};

const taskAssign: PureToolRenderer = {
  formatCommand: (args) => {
    const taskId = shortId(args.taskId);
    const agentId = shortId(args.agentId);
    if (taskId && agentId) return `Assign task ${taskId} → agent ${agentId}`;
    if (taskId) return `Assign task ${taskId}`;
    return "Assign task";
  },
};

const tasksList: PureToolRenderer = {
  formatCommand: (args) =>
    withFilters("List tasks", args, [
      "view",
      "status",
      "projectId",
      "assigneeId",
      "limit",
    ]),
};

const taskChanges: PureToolRenderer = {
  formatCommand: (args) =>
    withFilters("Changed tasks since last run", args, ["limit"]),
};

const projectsList: PureToolRenderer = {
  formatCommand: (args) =>
    args.includeArchived === true
      ? "List projects · Include archived"
      : "List projects",
};

const projectView: PureToolRenderer = {
  formatCommand: (args) => {
    const name = getProjectName(
      typeof args.projectId === "string" ? args.projectId : undefined,
    );
    if (name) return `View project "${name}"`;
    const id = shortId(args.projectId);
    return id ? `View project ${id}` : "View project";
  },
};

const delegate: PureToolRenderer = {
  // The brief is a full paragraph — show the short label on the
  // command line and leave the brief to the expandable result area.
  formatCommand: (args) => {
    const title = text(args.title);
    if (title) return `Delegate: ${title}`;
    const brief = text(args.brief);
    return brief
      ? `Delegate: ${brief.length > 60 ? `${brief.slice(0, 59)}…` : brief}`
      : "Delegate subtask";
  },
};

const RENDERERS: Record<string, PureToolRenderer> = {
  delegate,
  read: fileRead,
  write: fileWrite,
  edit: fileEdit,
  list,
  find,
  grep,
  delete: del,
  task_view: taskView,
  task_update: taskUpdate,
  task_comment: taskComment,
  task_create: taskCreate,
  task_assign: taskAssign,
  tasks_list: tasksList,
  task_changes: taskChanges,
  projects_list: projectsList,
  project_view: projectView,
};

export function getPureRenderer(
  toolName?: string,
): PureToolRenderer | undefined {
  return toolName ? RENDERERS[toolName] : undefined;
}

export function formatCommand(entry: AgentStepLog): string {
  const args = entry.args ?? {};
  const fmt = getPureRenderer(entry.toolName)?.formatCommand;
  if (fmt) return fmt(args);

  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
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
