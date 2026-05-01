import type { ToolRenderer } from "./types";
import { colorizeLine } from "./kanban/colorize";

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

function withFilters(base: string, args: Record<string, unknown>, keys: string[]): string {
  const filters = keys
    .map((key) => {
      const value = args[key];
      if (value === undefined || value === null || value === "") return "";
      if (Array.isArray(value)) return `${key}=[${value.join(", ")}]`;
      return `${key}=${String(value)}`;
    })
    .filter(Boolean);

  return filters.length > 0 ? `${base} ${filters.join(" ")}` : base;
}

const gtdOutput: Pick<ToolRenderer, "colorizeLine" | "preserveFormatting"> = {
  colorizeLine,
  preserveFormatting: true,
};

export const taskView: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const id = shortId(args.taskId);
    return id ? `view task ${id}` : "view current task";
  },
};

export const taskUpdate: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) =>
    withFilters("update task", args, [
      "taskId",
      "status",
      "priority",
      "contexts",
      "dueDate",
      "projectId",
      "areaId",
      "sectionId",
      "isFocusedToday",
    ]),
};

export const taskComment: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const id = shortId(args.taskId);
    return id ? `comment on task ${id}` : "comment on current task";
  },
};

export const taskCreate: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const title = quoted(args.title);
    return title ? `create task ${title}` : "create task";
  },
};

export const taskAssign: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const taskId = shortId(args.taskId);
    const agentId = shortId(args.agentId);
    if (taskId && agentId) return `assign task ${taskId} → agent ${agentId}`;
    if (taskId) return `assign task ${taskId}`;
    return "assign task";
  },
};

export const tasksList: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) =>
    withFilters("list tasks", args, [
      "status",
      "projectId",
      "areaId",
      "assigneeId",
      "limit",
    ]),
};

export const projectView: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const id = shortId(args.projectId);
    const status = text(args.status);
    const base = id ? `view project ${id}` : "view current project";
    return status ? `${base} status=${status}` : base;
  },
};

export const projectsList: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) =>
    args.includeArchived === true ? "list projects includeArchived=true" : "list projects",
};
