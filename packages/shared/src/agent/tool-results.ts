import { formatByteSize } from "../billing/format.ts";

export interface ProjectsListResult {
  kind: "projects_list";
  includeArchived: boolean;
  projects: Array<{
    id: string;
    name: string;

    dir: string | null;
    archived: boolean;
    description: string | null;
  }>;
}

export interface TaskListItem {
  id: string;
  title: string;
  status: string;
  priority: string | null;

  dueDate: string | null;
  projectId: string | null;
  assigneeId: string | null;
  blockerReason: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TasksListResult {
  kind: "tasks_list";
  filters: {
    view?: string;
    status?: string;
    projectId?: string;
    assigneeId?: string;
  };

  total: number;
  tasks: TaskListItem[];
}

export type TaskChangeItem = Partial<TaskListItem> & {
  id: string;

  deleted?: true;
  assigneeId?: string | null;
};

export interface TaskChangesResult {
  kind: "task_changes";

  reset: boolean;
  resetReason: "first_use" | "history_reset" | null;

  sinceSeq: number | null;

  head: number;

  totalChangedOps: number;

  agentTouchedSkipped: number;
  changes: TaskChangeItem[];
  truncated: boolean;
  note: string;
}

export function formatTaskChangesHeader(result: TaskChangesResult): string {
  const bits = [
    `${result.changes.length} changed task${result.changes.length === 1 ? "" : "s"}`,
  ];
  if (result.truncated) bits.push("truncated");
  if (result.agentTouchedSkipped > 0) {
    bits.push(`${result.agentTouchedSkipped} agent-touched skipped`);
  }
  return bits.join(" · ");
}

export interface AttachmentLite {
  id?: string;
  title?: string;
  uri?: string;
  path?: string;
  source?: string;
  agentName?: string;
  createdAt?: string;
  updatedAt?: string;
  mimeType?: string;
  size?: number;
}

export interface TaskViewResult {
  kind: "task_view";
  task: {
    id: string;
    title: string;
    status: string;
    priority: string | null;
    energyLevel: string | null;
    dueDate: string | null;
    time?: string | null;
    timezone?: string | null;
    projectId: string | null;
    assigneeId: string | null;
    blockerReason: string | null;
    blockedBy: string | null;
    blocks: string | null;
    description: string | null;

    recurrence: string | null;
  };
  attachments: AttachmentLite[];

  commentsTotal: number;
  comments: Array<{ author: string; text: string; createdAt: string }>;
}

export interface TaskUpdateResult {
  kind: "task_update";
  task: { id: string; title: string; status: string };
  changes: Array<{
    field: string;

    label: string;
    before: string;
    after: string;
  }>;

  note?: string;
}

export interface TaskCreateResult {
  kind: "task_create";
  task: {
    id: string;
    title: string;
    status: string;
    parentTaskId: string | null;
    due?: string;
  };
}

export interface TaskAssignResult {
  kind: "task_assign";
  taskId: string;
  agentId: string;
  agentTaskId: string;
}

export interface TaskCommentResult {
  kind: "task_comment";
  taskId: string;
  taskTitle: string;
  commentId: string;
  author: string;
  authorId: string;
  createdAt: string;
  text: string;
}

export interface ProjectViewResult {
  kind: "project_view";
  project: {
    id: string;
    name: string;
    description: string | null;
    archived: boolean;
  };

  dir: string | null;
  counts: { total: number; open: number; done: number; archived: number };

  openPreview: Array<{ id: string; title: string; status: string }>;
  donePreview: Array<{ id: string; title: string; status: string }>;
  attachments: Array<{ label: string; taskId?: string }>;
}

export type GtdToolResult =
  | ProjectsListResult
  | TasksListResult
  | TaskChangesResult
  | TaskViewResult
  | TaskUpdateResult
  | TaskCreateResult
  | TaskAssignResult
  | TaskCommentResult
  | ProjectViewResult;

const GTD_RESULT_KINDS = new Set<string>([
  "projects_list",
  "tasks_list",
  "task_changes",
  "task_view",
  "task_update",
  "task_create",
  "task_assign",
  "task_comment",
  "project_view",
]);

export interface ToolError {
  code: string;
  message: string;
  retryable?: boolean;
}
export interface ToolEnvelope<T = unknown> {
  ok: boolean;
  data: T | null;
  summary?: string;
  error?: ToolError | null;
}

export interface TextResult {
  kind: "text";
  text: string;
}

export function toolOk<T>(data: T, summary?: string): ToolEnvelope<T> {
  return summary
    ? { ok: true, data, summary, error: null }
    : { ok: true, data, error: null };
}

export function toolText(
  text: string,
  summary?: string,
): ToolEnvelope<TextResult> {
  return toolOk({ kind: "text", text }, summary);
}

export function toolErr(
  code: string,
  message: string,
  retryable = false,
): ToolEnvelope<never> {
  return { ok: false, data: null, error: { code, message, retryable } };
}

export function parseToolEnvelope(raw: string): ToolEnvelope | null {
  if (!raw.startsWith("{")) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object" || typeof v.ok !== "boolean") return null;
    return {
      ok: v.ok,
      data: "data" in v ? v.data : null,
      summary: typeof v.summary === "string" ? v.summary : undefined,
      error: (v.error as ToolError | null | undefined) ?? null,
    };
  } catch {
    return null;
  }
}

export function isGtdResult(data: unknown): data is GtdToolResult {
  return (
    !!data &&
    typeof data === "object" &&
    typeof (data as { kind?: unknown }).kind === "string" &&
    GTD_RESULT_KINDS.has((data as { kind: string }).kind)
  );
}

export function isTextResult(data: unknown): data is TextResult {
  return (
    !!data &&
    typeof data === "object" &&
    (data as { kind?: unknown }).kind === "text" &&
    typeof (data as { text?: unknown }).text === "string"
  );
}

export function parseGtdToolResult(raw: string): GtdToolResult | null {
  const data = parseToolEnvelope(raw)?.data;
  return isGtdResult(data) ? data : null;
}

export const MAX_CARD_COMMENTS = 5;

export function cleanFieldValue(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s && s !== "null" && s !== "undefined" ? s : null;
}

export interface SandboxExecResult {
  kind: "sandbox";
  command: string;

  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  error?: string;
}

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

export function formatSandboxExecText(r: SandboxExecResult): string {
  const lines = [`$ ${r.command}`];
  if (r.stdout) lines.push(stripAnsi(r.stdout));
  if (r.stderr) lines.push(`[stderr]\n${stripAnsi(r.stderr)}`);
  if (r.truncated) lines.push("[output truncated]");
  lines.push(
    r.error
      ? `[error] ${stripAnsi(r.error)}`
      : `[exit ${r.exitCode}] (${Math.round(r.durationMs / 1000)}s)`,
  );
  return lines.join("\n");
}

function asObject(raw: unknown): Record<string, unknown> | null {
  const v =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return null;
          }
        })()
      : raw;
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

export function parseSandboxExecResult(raw: unknown): SandboxExecResult | null {
  const value = asObject(raw);
  if (
    value &&
    (value.kind === "sandbox" || value.kind === "exec") &&
    typeof value.command === "string"
  ) {
    return value as unknown as SandboxExecResult;
  }
  return null;
}

export interface FileReadTextResult {
  kind: "text";
  path: string;

  content: string;
  totalLines: number;
  fromLine?: number;
  toLine?: number;
}

export interface FileReadMediaResult {
  kind: "image" | "file" | "binary";
  path: string;
  mediaType?: string;
  sizeBytes?: number;
}

export interface FileReadErrorResult {
  kind: "error";
  error: string;
}

export type FileReadResult =
  FileReadTextResult | FileReadMediaResult | FileReadErrorResult;

export function parseFileReadResult(raw: unknown): FileReadResult | null {
  const record = asObject(raw);
  if (!record) return null;
  if (typeof record.error === "string") {
    return { kind: "error", error: record.error };
  }
  if (
    typeof record.path === "string" &&
    typeof record.content === "string" &&
    typeof record.totalLines === "number"
  ) {
    return {
      kind: "text",
      path: record.path,
      content: record.content,
      totalLines: record.totalLines,
      ...(typeof record.fromLine === "number"
        ? { fromLine: record.fromLine }
        : {}),
      ...(typeof record.toLine === "number" ? { toLine: record.toLine } : {}),
    };
  }
  if (
    (record.kind === "image" ||
      record.kind === "file" ||
      record.kind === "binary") &&
    typeof record.path === "string"
  ) {
    return {
      kind: record.kind,
      path: record.path,
      ...(typeof record.mediaType === "string"
        ? { mediaType: record.mediaType }
        : {}),
      ...(typeof record.sizeBytes === "number"
        ? { sizeBytes: record.sizeBytes }
        : {}),
    };
  }
  return null;
}

export function formatFileReadText(r: FileReadResult): string {
  if (r.kind === "error") return r.error;
  if (r.kind !== "text") {
    const detail = [
      r.mediaType,
      r.sizeBytes != null ? formatByteSize(r.sizeBytes) : null,
    ]
      .filter(Boolean)
      .join(", ");
    const note =
      r.kind === "binary" ? "binary file, not shown" : "sent to the model";
    return `${r.path}${detail ? ` (${detail})` : ""} — ${note}`;
  }
  const range =
    r.fromLine != null
      ? `lines ${r.fromLine}–${r.toLine ?? r.totalLines} of ${r.totalLines}`
      : `${r.totalLines} line${r.totalLines === 1 ? "" : "s"}`;
  const width = String(r.toLine ?? r.totalLines).length;
  const body = r.content
    .split("\n")
    .map((line) => {
      const numbered = /^(\d+)\t(.*)$/.exec(line);
      return numbered
        ? `${numbered[1]!.padStart(width)}  ${numbered[2]}`
        : line;
    })
    .join("\n");
  return `${r.path} · ${range}\n${body}`;
}
