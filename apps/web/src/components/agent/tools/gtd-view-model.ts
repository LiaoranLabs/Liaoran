import {
  getAgentName,
  getProjectName,
  getTaskTitle,
  resolveCommentAuthor,
} from "./resolve-names";

export type Tone = "neutral" | "success" | "warning" | "danger";

export interface MetaItem {
  key: string;
  label: string;
  value: string;
}

export interface TaskRow {
  status: string;
  id: string;
  title: string;
  meta: MetaItem[];
  note?: string;
}

export interface ProjectRow {
  id: string;
  name: string;
  archived: boolean;
  dir?: string;
  description?: string;
}

export interface ChangeRow {
  label: string;
  before?: string;
  after?: string;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function shortId(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  return raw.length > 12 ? raw.slice(0, 8) : raw;
}

export function compactMetaValue(item: MetaItem): string {
  const k = item.key.toLowerCase();
  // task-view emits lowercase keys (project, assignee) for human reads;
  // the action result parsers emit the field names (projectId, assigneeId).
  // Resolve both forms.
  if (k === "project" || k === "projectid") {
    return getProjectName(item.value) ?? shortId(item.value) ?? item.value;
  }
  if (k === "assignee" || k === "assigneeid") {
    return getAgentName(item.value) ?? shortId(item.value) ?? item.value;
  }
  if (k === "taskid" || k === "parenttaskid" || k === "parent") {
    return getTaskTitle(item.value) ?? shortId(item.value) ?? item.value;
  }
  if (k.endsWith("id") || k === "id") {
    return shortId(item.value) || item.value;
  }
  return item.value;
}

export function statusTone(status: string): string {
  switch (status) {
    case "done":
      return "border-success-border bg-success text-success-foreground";
    case "in_progress":
      return "border-status-in-progress-border bg-status-in-progress text-status-in-progress-foreground";
    case "next":
      return "border-status-next-border bg-status-next text-status-next-foreground";
    case "blocked":
      return "border-status-blocked-border bg-status-blocked text-status-blocked-foreground";
    case "waiting":
      return "border-status-waiting-border bg-status-waiting text-status-waiting-foreground";
    case "someday":
      return "border-status-next-border bg-status-next text-status-next-foreground";
    default:
      return "border-neutral-border-strong bg-neutral-strong text-tool-foreground";
  }
}

export function panelTone(tone: Tone): string {
  switch (tone) {
    case "success":
      return "border-success-border bg-success-subtle";
    case "warning":
      return "border-warning-border bg-warning-subtle";
    case "danger":
      return "border-danger-border bg-danger-subtle";
    default:
      return "border-tool-border-strong bg-tool-surface-strong";
  }
}

export function parseComments(
  lines: string[],
): Array<{ time: string; author: string; text: string }> {
  return lines
    .map((line) => line.match(/^\s*-\s+\[([^\]]+)]\s+([^:]+):\s*(.*)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => ({
      time: match[1],
      // Last-chance resolution for transcripts authored before the
      // server-side getUserNameAndBotStatus fallback landed — see
      // resolveCommentAuthor for the lookup chain.
      author: resolveCommentAuthor(match[2]),
      text: match[3],
    }));
}
