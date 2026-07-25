/**
 * Typed GTD tool results. `kind` is the wire discriminant: cloud tools
 * return these objects (the AI SDK stores them as the tool part's
 * output and the shared timeline JSON.stringifies them into
 * transcripts), clients parse + narrow on `kind`, and each tool's
 * `toModelOutput` renders the model-facing markdown via the format*
 * functions below — one source of truth, zero client-side regex.
 *
 * Error paths keep returning plain strings from the tools: strings
 * pass through toModelOutput untouched and fail `parseGtdToolResult`
 * client-side, landing in the plain-text fallback rendering.
 *
 * The format* functions reproduce the exact markdown the tools emitted
 * before this module existed — the model transcript is byte-identical.
 */
import { formatByteSize } from "../billing/format.ts";

export interface ProjectsListResult {
  kind: "projects_list";
  includeArchived: boolean;
  projects: Array<{
    id: string;
    name: string;
    /** Default workspace directory; null when the project has none. */
    dir: string | null;
    archived: boolean;
    description: string | null;
  }>;
}

export interface TasksListResult {
  kind: "tasks_list";
  filters: {
    view?: string;
    status?: string;
    projectId?: string;
    assigneeId?: string;
  };
  /** Rows matching the filters before the limit was applied. */
  total: number;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    priority: string | null;
    /** Full ISO timestamp (or date) as stored; formatters slice the date. */
    dueDate: string | null;
    projectId: string | null;
    blockerReason: string | null;
    createdAt: string | null;
    updatedAt: string | null;
  }>;
}

/** Attachment shape stored on task rows. Single definition — the cloud
 * tools re-export this (apps/cloud .../attachments.ts) so the payload
 * type, the model-facing formatter, and project_view all share it. */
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
    projectId: string | null;
    assigneeId: string | null;
    blockerReason: string | null;
    blockedBy: string | null;
    blocks: string | null;
    description: string | null;
    /** Compact JSON of the recurrence rule, or null. Surfaced so the
     * agent can see a task is recurring and never blindly clears it. */
    recurrence: string | null;
  };
  attachments: AttachmentLite[];
  /** Total comment count on the task; `comments` holds the latest few. */
  commentsTotal: number;
  comments: Array<{ author: string; text: string; createdAt: string }>;
}

export interface TaskUpdateResult {
  kind: "task_update";
  task: { id: string; title: string; status: string };
  changes: Array<{
    field: string;
    /** Human label ("Blocker", "Due", …) resolved cloud-side. */
    label: string;
    before: string;
    after: string;
  }>;
  /** Outcome the raw before/after can't convey — e.g. a done-mark that
   * rolled a recurring task forward (status reads "next"→"next", which
   * otherwise looks like a no-op and makes agents retry). Rendered
   * prominently so the caller understands what happened. */
  note?: string;
}

export interface TaskCreateResult {
  kind: "task_create";
  task: {
    id: string;
    title: string;
    status: string;
    parentTaskId: string | null;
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

export type GtdToolResult =
  | ProjectsListResult
  | TasksListResult
  | TaskViewResult
  | TaskUpdateResult
  | TaskCreateResult
  | TaskAssignResult
  | TaskCommentResult;

const GTD_RESULT_KINDS = new Set<string>([
  "projects_list",
  "tasks_list",
  "task_view",
  "task_update",
  "task_create",
  "task_assign",
  "task_comment",
]);

/**
 * Parse a transcript result string into a typed payload, or null for
 * legacy markdown, error strings, and non-GTD output.
 */
export function parseGtdToolResult(raw: string): GtdToolResult | null {
  if (!raw.startsWith("{")) return null;
  try {
    const value = JSON.parse(raw) as { kind?: unknown };
    if (typeof value.kind === "string" && GTD_RESULT_KINDS.has(value.kind)) {
      return value as unknown as GtdToolResult;
    }
    return null;
  } catch {
    return null;
  }
}

function isoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  return new Date(value).toISOString().slice(0, 10);
}

export function formatProjectsListText(r: ProjectsListResult): string {
  const lines: string[] = [
    `# Projects (${r.projects.length}${r.includeArchived ? " incl. archived" : ""})`,
  ];
  if (r.projects.length === 0) {
    lines.push("");
    lines.push("(no projects)");
  } else {
    for (const p of r.projects) {
      const archived = p.archived ? " [archived]" : "";
      const desc = p.description ? ` — ${p.description.slice(0, 80)}` : "";
      lines.push(`- ${p.id} (${p.dir ?? "no dir"}) — ${p.name}${archived}${desc}`);
    }
  }
  return lines.join("\n");
}

export function formatTasksListText(r: TasksListResult): string {
  const filterParts: string[] = [];
  if (r.filters.view) filterParts.push(`view=${r.filters.view}`);
  if (r.filters.status) filterParts.push(`status=${r.filters.status}`);
  if (r.filters.projectId) filterParts.push(`projectId=${r.filters.projectId}`);
  if (r.filters.assigneeId)
    filterParts.push(`assigneeId=${r.filters.assigneeId}`);
  const filterDesc =
    filterParts.length > 0 ? `(${filterParts.join(", ")})` : "(no filters)";

  const lines: string[] = [
    `# Tasks ${filterDesc} — ${r.tasks.length} of ${r.total} total`,
  ];
  if (r.tasks.length === 0) {
    lines.push("");
    lines.push("(no matching tasks)");
  } else {
    for (const t of r.tasks) {
      const project = t.projectId ? ` proj:${t.projectId.slice(0, 8)}` : "";
      const due = t.dueDate ? ` due:${isoDate(t.dueDate)}` : "";
      const priority = t.priority ? ` p:${t.priority}` : "";
      const blocker =
        t.status === "blocked" && t.blockerReason
          ? ` — ${t.blockerReason.slice(0, 80)}`
          : "";
      const created = t.createdAt ? ` created:${isoDate(t.createdAt)}` : "";
      const updated = t.updatedAt ? ` updated:${isoDate(t.updatedAt)}` : "";
      lines.push(
        `- [${t.status}] ${t.id} — ${t.title}${project}${due}${priority}${blocker}${created}${updated}`,
      );
    }
    if (r.total > r.tasks.length) {
      lines.push(
        `… ${r.total - r.tasks.length} more not shown (raise the limit to see them).`,
      );
    }
  }
  return lines.join("\n");
}

/**
 * Format one attachment as a single markdown-list line. Optional
 * `taskContext` annotates the line when one list mixes multiple tasks
 * (project_view). Hoisted from the cloud's attachments.ts so the
 * transcript format has exactly one implementation.
 */
export function formatAttachmentLine(
  att: AttachmentLite,
  opts: { taskContext?: string } = {},
): string {
  const title =
    att.title ||
    (att.path ? att.path.slice(att.path.lastIndexOf("/") + 1) : "(untitled)");
  const pathPart = att.path ? ` — \`${att.path}\`` : "";
  const who =
    att.source === "manual_upload"
      ? "uploaded by user"
      : att.agentName
        ? `by ${att.agentName}`
        : "by agent";
  const when = att.createdAt ? ` · ${String(att.createdAt).slice(0, 10)}` : "";
  const ctx = opts.taskContext ? ` [task: ${opts.taskContext}]` : "";
  return `- ${title}${pathPart} — ${who}${when}${ctx}`;
}

export function formatTaskViewText(r: TaskViewResult): string {
  const { task } = r;
  const lines = [`# ${task.title}`, `id: ${task.id}`, `status: ${task.status}`];
  if (task.priority) lines.push(`priority: ${task.priority}`);
  if (task.energyLevel) lines.push(`energy: ${task.energyLevel}`);
  if (task.dueDate) lines.push(`due: ${isoDate(task.dueDate)}`);
  if (task.projectId) lines.push(`project: ${task.projectId}`);
  if (task.assigneeId) lines.push(`assignee: ${task.assigneeId}`);
  if (task.blockerReason) lines.push(`blocker reason: ${task.blockerReason}`);
  if (task.blockedBy) lines.push(`blockedBy: ${task.blockedBy}`);
  if (task.blocks) lines.push(`blocks: ${task.blocks}`);
  if (task.recurrence) {
    lines.push(
      `recurrence: ${task.recurrence} — recurring; marking it done auto-advances the due date. Do NOT pass recurrence when completing it.`,
    );
  }
  if (task.description) {
    lines.push("");
    lines.push("## Description");
    lines.push(task.description);
  }

  if (r.attachments.length > 0) {
    lines.push("");
    lines.push(`## Attachments (${r.attachments.length})`);
    for (const att of r.attachments) lines.push(formatAttachmentLine(att));
  }

  if (r.comments.length > 0) {
    lines.push("");
    lines.push(
      `## Comments (${r.commentsTotal} total, showing latest ${r.comments.length})`,
    );
    for (const c of r.comments) {
      const ts = new Date(c.createdAt)
        .toISOString()
        .replace("T", " ")
        .slice(0, 16);
      lines.push(`- [${ts}] ${c.author}: ${c.text}`);
    }
  }
  return lines.join("\n");
}

export function formatTaskUpdateText(r: TaskUpdateResult): string {
  const changeLines = r.changes.map(
    (c) => `- ${c.label}: ${c.before} → ${c.after}`,
  );
  return [
    "# Task updated",
    ...(r.note ? [`NOTE: ${r.note}`, ""] : []),
    `id: ${r.task.id}`,
    `title: ${r.task.title}`,
    `status: ${r.task.status}`,
    `changed: ${r.changes.map((c) => c.field).join(", ") || "(none)"}`,
    "",
    "## Changes",
    ...(changeLines.length > 0 ? changeLines : ["- No fields changed."]),
  ].join("\n");
}

export function formatTaskCreateText(r: TaskCreateResult): string {
  return `Created task ${r.task.id} ("${r.task.title}", status=${r.task.status}, parent=${r.task.parentTaskId ?? "(none)"}).`;
}

export function formatTaskAssignText(r: TaskAssignResult): string {
  return `Assigned task ${r.taskId} to agent ${r.agentId}; queued agent-task ${r.agentTaskId}.`;
}

/** The one `toModelOutput` every GTD tool uses: strings (error paths)
 * pass through, payloads render as the legacy model-facing markdown. */
export function gtdToModelOutput({
  output,
}: {
  // Deliberately loose: a precise `GtdToolResult | string` here makes
  // the AI SDK's tool() overload inference collapse (it tries to infer
  // OUTPUT from this handler). Each tool's execute return type already
  // guarantees the shape.
  output: unknown;
}): { type: "text"; value: string } {
  return {
    type: "text",
    value:
      typeof output === "string"
        ? output
        : formatGtdToolResultText(output as GtdToolResult),
  };
}

/** Render any GTD payload as the legacy model-facing markdown. */
export function formatGtdToolResultText(r: GtdToolResult): string {
  switch (r.kind) {
    case "projects_list":
      return formatProjectsListText(r);
    case "tasks_list":
      return formatTasksListText(r);
    case "task_view":
      return formatTaskViewText(r);
    case "task_update":
      return formatTaskUpdateText(r);
    case "task_create":
      return formatTaskCreateText(r);
    case "task_assign":
      return formatTaskAssignText(r);
    case "task_comment":
      return formatTaskCommentText(r);
  }
}

export function formatTaskCommentText(r: TaskCommentResult): string {
  return [
    "# Comment posted",
    `taskId: ${r.taskId}`,
    `title: ${r.taskTitle}`,
    `commentId: ${r.commentId}`,
    `author: ${r.author}`,
    `authorId: ${r.authorId}`,
    `createdAt: ${r.createdAt}`,
    "",
    "## Comment",
    r.text.trim(),
  ].join("\n");
}

// ── Sandbox exec (Task Workbench) ─────────────────────────
export interface SandboxExecResult {
  kind: "sandbox";
  command: string;
  /** null = the command never completed (provision failure, timeout kill). */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  error?: string;
}

export function formatSandboxExecText(r: SandboxExecResult): string {
  const lines = [`$ ${r.command}`];
  if (r.stdout) lines.push(r.stdout);
  if (r.stderr) lines.push(`[stderr]\n${r.stderr}`);
  if (r.truncated) lines.push("[output truncated]");
  lines.push(
    r.error
      ? `[error] ${r.error}`
      : `[exit ${r.exitCode}] (${Math.round(r.durationMs / 1000)}s)`,
  );
  return lines.join("\n");
}

export function parseSandboxExecResult(raw: unknown): SandboxExecResult | null {
  const value =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return null;
          }
        })()
      : raw;
  if (
    value &&
    typeof value === "object" &&
    // "exec" is the tool's pre-rename kind; persisted transcripts
    // still carry it.
    ((value as { kind?: unknown }).kind === "sandbox" ||
      (value as { kind?: unknown }).kind === "exec") &&
    typeof (value as { command?: unknown }).command === "string"
  ) {
    return value as SandboxExecResult;
  }
  return null;
}

// ── Workspace file read (Think `read` tool) ───────────────
// The tool's execute returns an object ({ path, content, totalLines,
// fromLine?, toLine? } for text; { kind, mediaType, sizeBytes } for
// media; { error } on failure) which the step log stores JSON-encoded.
// Rendering that JSON raw — escaped newlines and all — is what the
// terminal used to show; these helpers turn it back into the numbered
// text the model saw.

export interface FileReadTextResult {
  kind: "text";
  path: string;
  /** Line-numbered content, `N<TAB>line` per row. */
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
  | FileReadTextResult
  | FileReadMediaResult
  | FileReadErrorResult;

export function parseFileReadResult(raw: unknown): FileReadResult | null {
  const value =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return null;
          }
        })()
      : raw;
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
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
