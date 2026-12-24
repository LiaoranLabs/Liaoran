import type { TranslationKey } from "../locales/schema.ts";

export const PLAN_GATE_BLOCK_MARKER = "[plan-upgrade-required]";

const PLAN_GATE_MESSAGE_KEYS: Record<string, TranslationKey> = {
  webAccess: "agent.featureBlocked.message.webAccess",
  codeExecution: "agent.featureBlocked.message.codeExecution",
  skills: "agent.featureBlocked.message.skills",
};

export function parsePlanGateFeature(result: string): string | null {
  if (!result.startsWith(PLAN_GATE_BLOCK_MARKER)) return null;
  const firstLine = result.split("\n", 1)[0];
  return /feature=([\w-]+)/.exec(firstLine)?.[1] ?? "generic";
}

export function planGateMessageKey(feature: string): TranslationKey {
  return (
    PLAN_GATE_MESSAGE_KEYS[feature] ?? "agent.featureBlocked.message.generic"
  );
}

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
  sectionId?: string | null;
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
    sectionId?: string | null;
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
    sectionId?: string | null;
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
  task: { id: string; title: string; status: string; sectionId?: string | null };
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

export interface ProjectTaskPreview {
  id: string;
  title: string;
  status: string;
  sectionId?: string | null;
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
  sections?: Array<{
    id: string;
    title: string;
    description: string | null;
    taskCount?: number;
    tasks?: ProjectTaskPreview[];
  }>;
  counts: { total: number; open: number; done: number; archived: number };

  openPreview: ProjectTaskPreview[];
  donePreview: ProjectTaskPreview[];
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

export interface WebSearchResult {
  kind: "web_search";
  query: string;
  sources: Array<{
    title: string;
    url: string;
    snippet: string;
    age?: string;
  }>;
}

export function isWebSearchResult(data: unknown): data is WebSearchResult {
  if (!data || typeof data !== "object") return false;
  const result = data as Partial<WebSearchResult>;
  return (
    result.kind === "web_search" &&
    typeof result.query === "string" &&
    Array.isArray(result.sources) &&
    result.sources.every(
      (source) =>
        source &&
        typeof source.title === "string" &&
        typeof source.url === "string" &&
        typeof source.snippet === "string" &&
        (source.age === undefined || typeof source.age === "string"),
    )
  );
}

export function parseWebSearchResult(data: unknown): WebSearchResult | null {
  if (isWebSearchResult(data)) return data;
  const text = isTextResult(data)
    ? data.text
    : typeof data === "string"
      ? data
      : "";
  const match = /^# web_search "([^\n]*)"\r?\n\r?\n([\s\S]*)$/.exec(text);
  if (!match) return null;
  const body = match[2].trim();
  const result: WebSearchResult = {
    kind: "web_search",
    query: match[1],
    sources: [],
  };
  if (body === "(no matches)") return result;
  for (const block of body.split(/\r?\n\r?\n(?=\d+\. )/)) {
    const lines = block.split(/\r?\n/);
    const title = /^\d+\. (.*)$/.exec(lines[0])?.[1];
    if (!title || !/^https?:\/\/\S+$/.test(lines[1] ?? "")) return null;
    const age = /^_(.*)_$/.exec(lines[2] ?? "")?.[1];
    result.sources.push({
      title,
      url: lines[1],
      snippet: lines.slice(age === undefined ? 2 : 3).join("\n"),
      ...(age === undefined ? {} : { age }),
    });
  }
  return result;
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

export function parseToolEnvelope(raw: unknown): ToolEnvelope | null {
  if (typeof raw === "string" && !raw.startsWith("{")) return null;
  const value = parseToolObject(raw);
  if (!value || typeof value.ok !== "boolean") return null;
  return {
    ok: value.ok,
    data: "data" in value ? value.data : null,
    summary: typeof value.summary === "string" ? value.summary : undefined,
    error: (value.error as ToolError | null | undefined) ?? null,
  };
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

export function parseToolObject(raw: unknown): Record<string, unknown> | null {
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

export function isCommandTool(toolName: string): boolean {
  return ["sandbox", "sandbox_job", "bash", "exec", "run_skill_script"].includes(toolName);
}

export function parseBrowserResult(raw: unknown) {
  const output = parseToolObject(raw);
  const response = parseToolObject(output?.result);
  const remote = parseToolObject(response?.result) ?? response;
  const value = remote?.value ?? output?.result ?? raw;
  const page = parseToolObject(value);
  const url =
    typeof page?.url === "string"
      ? page.url
      : typeof value === "string" && /^https?:\/\/\S+$/i.test(value)
        ? value
        : "";
  const title = typeof page?.title === "string" ? page.title : "";
  const exception = parseToolObject(response?.exceptionDetails);
  const error =
    (typeof output?.error === "string" && output.error.trim()) ||
    (typeof exception?.text === "string" && exception.text) ||
    undefined;
  const errorText =
    typeof response?.errorText === "string" ? response.errorText : "";
  const loadFailed =
    url.startsWith("chrome-error://") ||
    Boolean(errorText) ||
    Boolean(error?.includes("net::ERR_"));
  const pageText = typeof page?.text === "string" ? page.text : "";
  const errorCode = loadFailed
    ? (errorText || error || pageText).match(/\bERR_[A-Z0-9_]+\b/)?.[0]
    : undefined;
  return {
    value: page ?? value,
    url,
    title,
    loadFailed,
    errorCode,
    error,
    failed: loadFailed || Boolean(error) || output?.status === "error",
  };
}

export function toolOutputFailed(toolName: string, output: unknown): boolean {
  if (typeof output === "string" && output.startsWith(PLAN_GATE_BLOCK_MARKER))
    return true;
  const envelope = parseToolObject(output);
  if (!envelope) return false;
  if (envelope.ok === false) return true;
  const data = parseToolObject(envelope.ok === true ? envelope.data : envelope);
  if (!data) return false;
  if (toolName === "browser") return parseBrowserResult(data).failed;
  if (typeof data.error === "string" && data.error.trim()) return true;
  if (isCommandTool(toolName) || toolName === "execute_code") {
    return (
      Boolean(data.error) ||
      (typeof data.exitCode === "number" && data.exitCode !== 0)
    );
  }
  return false;
}

export function parseSandboxExecResult(raw: unknown): SandboxExecResult | null {
  const value = parseToolObject(raw);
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
  const record = parseToolObject(raw);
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
