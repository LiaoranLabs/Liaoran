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

/** One task row as tool results carry it (tasks_list, task_changes). */
export interface TaskListItem {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  /** Full ISO timestamp (or date) as stored; formatters slice the date. */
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
  /** Rows matching the filters before the limit was applied. */
  total: number;
  tasks: TaskListItem[];
}

/** One row of the incremental task_changes feed: the task's CURRENT
 * state (not a diff). A hard-purge tombstone carries only `id`, so
 * everything beyond the id is optional. */
export type TaskChangeItem = Partial<TaskListItem> & {
  id: string;
  /** Soft-deleted (deletedAt set) or hard-purged (tombstone). */
  deleted?: true;
  assigneeId?: string | null;
};

export interface TaskChangesResult {
  kind: "task_changes";
  /** No usable cursor — first use, sync-history reset, or a cursor
   * older than the tombstone-GC horizon. `changes` is empty then. */
  reset: boolean;
  resetReason: "first_use" | "history_reset" | null;
  /** Committed cursor the window starts after; null on reset. */
  sinceSeq: number | null;
  /** Current sync head. */
  head: number;
  /** Task ops in the delivered window, before self-filtering. */
  totalChangedOps: number;
  /** Ops skipped because an agent was the last writer. */
  agentTouchedSkipped: number;
  changes: TaskChangeItem[];
  truncated: boolean;
  note: string;
}

/** Header line the web/mobile task_changes cards share. */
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

export interface ProjectViewResult {
  kind: "project_view";
  project: {
    id: string;
    name: string;
    description: string | null;
    archived: boolean;
  };
  /** Pinned workspace dir; null when the project has none. */
  dir: string | null;
  counts: { total: number; open: number; done: number; archived: number };
  /** Per-status preview rows (already sliced to the tool's limit). */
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

/**
 * The uniform tool-return contract (2026-07 protocol change): tools
 * return JSON to the model — a structured envelope, not reconstructed
 * markdown. `data` is the canonical result the client card also reads;
 * `summary` is an optional one-line NL read-out; `error` is structured
 * so the model can branch on it (code / retryable). The model reads the
 * serialized envelope directly — there is no separate markdown channel.
 */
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

/** Display-oriented tools (search, memory recall, status confirmations)
 * wrap their human-readable text in this — the "JSON shell + markdown
 * field" pattern. The model reads `text`; the client shows it verbatim. */
export interface TextResult {
  kind: "text";
  text: string;
}

/** Success envelope. `summary` only when it adds a read-out the raw data
 * doesn't already make obvious — never duplicate business values into it. */
export function toolOk<T>(data: T, summary?: string): ToolEnvelope<T> {
  return summary
    ? { ok: true, data, summary, error: null }
    : { ok: true, data, error: null };
}

/** Success envelope carrying a plain-text/markdown body. */
export function toolText(
  text: string,
  summary?: string,
): ToolEnvelope<TextResult> {
  return toolOk({ kind: "text", text }, summary);
}

/** Structured failure — replaces the old bare error strings. */
export function toolErr(
  code: string,
  message: string,
  retryable = false,
): ToolEnvelope<never> {
  return { ok: false, data: null, error: { code, message, retryable } };
}

/**
 * Parse a transcript result string into a tool envelope, or null for
 * non-envelope output (plain strings / anything without `ok`).
 */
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

/** The envelope data is a known GTD card payload. */
export function isGtdResult(data: unknown): data is GtdToolResult {
  return (
    !!data &&
    typeof data === "object" &&
    typeof (data as { kind?: unknown }).kind === "string" &&
    GTD_RESULT_KINDS.has((data as { kind: string }).kind)
  );
}

/** The envelope data is a plain-text/markdown body. */
export function isTextResult(data: unknown): data is TextResult {
  return (
    !!data &&
    typeof data === "object" &&
    (data as { kind?: unknown }).kind === "text" &&
    typeof (data as { text?: unknown }).text === "string"
  );
}

/** Convenience: the GTD card payload alone (envelope unwrapped). */
export function parseGtdToolResult(raw: string): GtdToolResult | null {
  const data = parseToolEnvelope(raw)?.data;
  return isGtdResult(data) ? data : null;
}

/** How many trailing comments a card shows inline; the rest stay in the
 * faithful "What the agent read" text. Long threads shouldn't blow up a card. */
export const MAX_CARD_COMMENTS = 5;

/** Drop values not worth a field slot — nullish, blank, or the strings
 * "null"/"undefined" that leak in from serialized payloads. */
export function cleanFieldValue(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s && s !== "null" && s !== "undefined" ? s : null;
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

// Strip ANSI escape sequences (terminal color / cursor / erase codes) —
// display noise in a rendered exec or bash view (e.g. a test runner's
// green ✓ come through as `\x1b[32m✓\x1b[39m`).
// eslint-disable-next-line no-control-regex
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

/** Coerce a raw tool result (a JSON string or an already-parsed object)
 * to a plain object, or null if it isn't parseable / isn't an object. */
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
    // "exec" is the tool's pre-rename kind; persisted transcripts
    // still carry it.
    (value.kind === "sandbox" || value.kind === "exec") &&
    typeof value.command === "string"
  ) {
    return value as unknown as SandboxExecResult;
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
