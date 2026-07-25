import { useMemo, type ReactNode } from "react";
import {
  isGtdResult,
  isTextResult,
  parseToolEnvelope,
  type GtdToolResult,
  type ToolError,
  type ProjectsListResult,
  type ProjectViewResult,
  type TaskAssignResult,
  type TaskCommentResult,
  type TaskCreateResult,
  type TasksListResult,
  type TaskUpdateResult,
  type TaskViewResult,
} from "@liaoran/shared/agent/tool-results";
import { TaskItem } from "@/components/task-item";
import { useTask, useTasks } from "@/hooks/use-tasks";
import { getResultText, type ToolRenderer } from "./types";
import { colorizeLine } from "./colorize";
import {
  getAgentName,
  getProjectName,
  getTaskTitle,
} from "./resolve-names";
import {
  BodySection,
  ChangeRows,
  Comments,
  GtdPanel,
  MetaGrid,
  ProjectRows,
  ShortCode,
  StatusBadge,
  TaskRows,
} from "./gtd-view-components";
import {
  shortId,
  type ChangeRow,
  type MetaItem,
  type TaskRow,
} from "./gtd-view-model";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function quoted(value: unknown): string {
  const raw = text(value);
  return raw ? `"${raw}"` : "";
}

function humanLabel(key: string): string {
  const normalized = key.trim();
  const labels: Record<string, string> = {
    assignee: "Assignee",
    assigneeId: "Assignee",
    author: "Author",
    authorId: "Author ID",
    blockedBy: "Blocked by",
    blocks: "Blocks",
    blockerReason: "Blocker",
    "blocker reason": "Blocker",
    commentId: "Comment",
    contexts: "Contexts",
    createdAt: "Created",
    due: "Due",
    dueDate: "Due",
    energy: "Energy",
    id: "ID",
    isFocusedToday: "Today",
    labels: "Labels",
    limit: "Limit",
    parent: "Parent",
    parentTaskId: "Parent",
    priority: "Priority",
    project: "Project",
    projectId: "Project",
    sectionId: "Section",
    status: "Status",
    taskId: "Task",
    title: "Title",
    view: "View",
  };
  return labels[normalized] ?? normalized.replace(/Id$/, " ID");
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

function withFilters(base: string, args: Record<string, unknown>, keys: string[]): string {
  const filters = keys
    .map((key) => {
      const value = args[key];
      if (value === undefined || value === null || value === "") return "";
      if (Array.isArray(value)) return `${humanLabel(key)}: ${value.join(", ")}`;
      const displayed =
        typeof value === "string" ? resolveIdValue(key, value) : String(value);
      return `${humanLabel(key)}: ${displayed}`;
    })
    .filter(Boolean);

  return filters.length > 0 ? `${base} · ${filters.join(" · ")}` : base;
}

function renderNotice(raw: string, fallbackTitle: string) {
  const danger = /^(Refusing|Failed|Task .* not found|Project .* not found|No projectId)/.test(raw);
  const title = danger ? "Needs attention" : fallbackTitle;
  return (
    <GtdPanel eyebrow="GTD update" title={title} tone={danger ? "danger" : "success"}>
      <p className="whitespace-pre-wrap text-sm leading-6 text-tool-foreground">{raw}</p>
    </GtdPanel>
  );
}

/**
 * Typed-payload rendering. Structured results (parseGtdToolResult)
 * take priority; the legacy markdown paths below survive only for
 * transcripts persisted before the tools returned payloads.
 *
 * Task rows render the app's REAL `TaskItem` resolved from the local
 * DB by id (live state, fully interactive); the payload snapshot is
 * the fallback for rows that no longer exist locally.
 */
function renderTypedResult(payload: GtdToolResult): ReactNode | null {
  switch (payload.kind) {
    case "projects_list":
      return renderProjectsListPayload(payload);
    case "tasks_list":
      return renderTasksListPayload(payload);
    case "task_view":
      return renderTaskViewPayload(payload);
    case "task_update":
      return renderTaskUpdatePayload(payload);
    case "task_create":
      return renderTaskCreatePayload(payload);
    case "task_assign":
      return renderTaskAssignPayload(payload);
    case "task_comment":
      return renderTaskCommentPayload(payload);
    case "project_view":
      return renderProjectViewPayload(payload);
    default:
      return null;
  }
}

function renderProjectViewPayload(p: ProjectViewResult): ReactNode {
  const fields: Array<{ label: string; value: string }> = [];
  if (p.dir) fields.push({ label: "Dir", value: p.dir });
  fields.push({
    label: "Tasks",
    value: `${p.counts.total} · ${p.counts.open} open · ${p.counts.done} done · ${p.counts.archived} archived`,
  });
  const previewSection = (
    label: string,
    shown: ProjectViewResult["openPreview"],
    total: number,
  ) =>
    shown.length > 0 ? (
      <div className="border-t border-tool-border py-1">
        <div className="px-3 py-1 text-[10px] font-medium uppercase tracking-wide text-tool-muted">
          {label}
          {total > shown.length
            ? ` (showing ${shown.length} of ${total})`
            : ` (${total})`}
        </div>
        {shown.map((t) => (
          <div
            key={t.id}
            className="flex items-baseline gap-x-2 px-3 py-1 text-xs leading-5"
          >
            <span className="w-14 shrink-0 truncate text-[10px] font-medium uppercase tracking-wide text-tool-muted">
              {t.status}
            </span>
            <span className="min-w-0 flex-1 truncate text-tool-foreground">
              {t.title}
            </span>
          </div>
        ))}
      </div>
    ) : null;
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <InlineFields fields={fields} />
      {p.project.description && (
        <div className="border-t border-tool-border px-3 py-2">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-tool-muted">
            Description
          </div>
          <div className="whitespace-pre-wrap break-words text-xs leading-5 text-tool-foreground">
            {p.project.description}
          </div>
        </div>
      )}
      {previewSection("Open", p.openPreview, p.counts.open)}
      {previewSection("Done", p.donePreview, p.counts.done)}
      {p.attachments.length > 0 && (
        <div className="border-t border-tool-border px-3 py-2">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-tool-muted">
            Attachments ({p.attachments.length})
          </div>
          <div className="space-y-0.5">
            {p.attachments.map((a, i) => (
              <div
                key={i}
                className="break-words text-xs leading-5 text-tool-foreground"
              >
                {a.label}
                {a.taskId && (
                  <span className="text-tool-muted">
                    {" "}
                    · task {a.taskId.slice(0, 8)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Live task row by id; renders the snapshot fallback when the row is
 * gone from the local DB (deleted task, unsynced client). */
function LiveTaskRow({
  id,
  fallback,
}: {
  id: string;
  fallback?: ReactNode;
}) {
  const { data: task } = useTask(id);
  if (!task) return <>{fallback ?? null}</>;
  return <TaskItem task={task} />;
}

function snapshotTaskRow(t: TasksListResult["tasks"][number]): TaskRow {
  const meta: MetaItem[] = [];
  if (t.projectId) {
    meta.push({
      key: "project",
      label: "Project",
      value: getProjectName(t.projectId) ?? t.projectId.slice(0, 8),
    });
  }
  if (t.dueDate)
    meta.push({ key: "due", label: "Due", value: t.dueDate.slice(0, 10) });
  if (t.priority)
    meta.push({ key: "priority", label: "Priority", value: t.priority });
  return {
    id: t.id,
    status: t.status,
    title: t.title,
    meta,
    ...(t.status === "blocked" && t.blockerReason
      ? { note: t.blockerReason }
      : {}),
  };
}

function LiveTasksList({ payload }: { payload: TasksListResult }) {
  const { data: allTasks = [] } = useTasks({
    kind: "all",
    includeArchived: true,
  });
  // The feed re-renders per streaming chunk; rebuilding an O(all tasks)
  // map each time is wasted work — key it on the selector result.
  const byId = useMemo(
    () => new Map(allTasks.map((task) => [task.id, task])),
    [allTasks],
  );
  const { live, missing } = useMemo(() => {
    const liveRows: typeof payload.tasks = [];
    const missingRows: typeof payload.tasks = [];
    for (const t of payload.tasks) {
      (byId.has(t.id) ? liveRows : missingRows).push(t);
    }
    return { live: liveRows, missing: missingRows };
  }, [payload.tasks, byId]);
  const filterParts = Object.entries(payload.filters).map(
    ([key, value]) => `${key}=${value}`,
  );

  return (
    <GtdPanel
      eyebrow="Tasks"
      title={`Tasks — ${payload.tasks.length} of ${payload.total}`}
      subtitle={filterParts.length > 0 ? filterParts.join(" · ") : undefined}
    >
      <div className="space-y-3">
        {payload.tasks.length === 0 && <TaskRows rows={[]} />}
        {live.length > 0 && (
          <div className="divide-y divide-tool-border overflow-hidden rounded-md border border-tool-border bg-background">
            {live.map((t) => (
              <TaskItem key={t.id} task={byId.get(t.id)!} />
            ))}
          </div>
        )}
        {missing.length > 0 && <TaskRows rows={missing.map(snapshotTaskRow)} />}
        {payload.total > payload.tasks.length && (
          <p className="text-xs text-tool-muted">
            … {payload.total - payload.tasks.length} more not shown
          </p>
        )}
      </div>
    </GtdPanel>
  );
}

/** How many trailing comments a card shows inline; the rest stay in the
 * faithful "What the agent read" text. Long threads (a recurring +1
 * task) shouldn't blow up the card. */
const MAX_CARD_COMMENTS = 5;

/** Drop values not worth a field slot — nullish, blank, or the strings
 * "null"/"undefined" that leak in from serialized payloads. */
function cleanFieldValue(v: string | null | undefined): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s && s !== "null" && s !== "undefined" ? s : null;
}

/** `LABEL value` pairs packed inline, wrapping — the shared field
 * grammar for every card (task_view, task_create, …). */
function InlineFields({
  fields,
}: {
  fields: Array<{ label: string; value: string }>;
}) {
  if (fields.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-3 py-2.5 text-xs leading-5">
      {fields.map((f) => (
        <span key={f.label} className="inline-flex items-baseline gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-tool-muted">
            {f.label}
          </span>
          <span className="break-words text-tool-foreground">{f.value}</span>
        </span>
      ))}
    </div>
  );
}

function renderTaskViewPayload(p: TaskViewResult): ReactNode {
  // Redesigned card (terminal rewrite): the tool row above names the
  // task, so this is a compact state readout — fields packed inline
  // (not one row each), then description / attachments / comments as
  // light sub-sections. No embedded interactive row, no duplicate
  // header — that was the "太大一坨".
  const t = p.task;
  const fields: Array<{ label: string; value: string }> = [];
  const push = (label: string, v: string | null | undefined) => {
    const value = cleanFieldValue(v);
    if (value) fields.push({ label, value });
  };
  push("Status", t.status);
  push("Priority", t.priority);
  push("Energy", t.energyLevel);
  push("Due", t.dueDate ? t.dueDate.slice(0, 10) : null);
  push(
    "Project",
    t.projectId ? (getProjectName(t.projectId) ?? t.projectId) : null,
  );
  push(
    "Assignee",
    t.assigneeId ? (getAgentName(t.assigneeId) ?? t.assigneeId) : null,
  );
  push("Blocker", t.blockerReason);

  const shownComments = p.comments.slice(-MAX_CARD_COMMENTS);
  const hiddenComments = p.comments.length - shownComments.length;

  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <InlineFields fields={fields} />
      {t.description && (
        <div className="border-t border-tool-border px-3 py-2">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-tool-muted">
            Description
          </div>
          <div className="whitespace-pre-wrap break-words text-xs leading-5 text-tool-foreground">
            {t.description}
          </div>
        </div>
      )}
      {p.attachments.length > 0 && (
        <div className="border-t border-tool-border px-3 py-2">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-tool-muted">
            Attachments ({p.attachments.length})
          </div>
          <div className="space-y-0.5">
            {p.attachments.map((a, i) => (
              <div
                key={i}
                className="break-words text-xs leading-5 text-tool-foreground"
              >
                {a.title || a.path || "(untitled)"}
                {a.path && <span className="text-tool-muted"> — {a.path}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {p.comments.length > 0 && (
        <div className="border-t border-tool-border px-3 py-2">
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-tool-muted">
            {p.comments.length} comment{p.comments.length > 1 ? "s" : ""}
          </div>
          {hiddenComments > 0 && (
            <div className="mb-1.5 text-xs text-tool-muted">
              + {hiddenComments} earlier — full thread under “What the agent
              read”
            </div>
          )}
          <div className="space-y-2">
            {shownComments.map((c, i) => (
              <div key={i}>
                <div className="text-xs text-tool-muted">
                  {c.author} · {c.createdAt.replace("T", " ").slice(0, 16)}
                </div>
                <div className="whitespace-pre-wrap break-words text-xs leading-5 text-tool-foreground">
                  {c.text}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function renderTaskUpdatePayload(p: TaskUpdateResult): ReactNode {
  // Redesigned card (terminal rewrite): the tool row above already
  // names the task, so the card is just the outcome — an optional note
  // (things raw before/after can't convey, e.g. a recurring roll) plus
  // the changed fields as clean `label · before → after` rows.
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      {p.note && (
        <div className="border-b border-tool-border px-3 py-2 text-xs leading-5 text-tool-foreground">
          {p.note}
        </div>
      )}
      {p.changes.length > 0 ? (
        <div className="divide-y divide-tool-border">
          {p.changes.map((c) => (
            <div
              key={c.field}
              className="flex gap-x-3 px-3 py-2 text-xs leading-5"
            >
              <span className="w-24 shrink-0 font-semibold uppercase tracking-wide text-tool-muted">
                {c.label}
              </span>
              <span className="min-w-0 flex-1">
                {c.before && c.before !== c.after ? (
                  <>
                    <span className="text-tool-muted line-through">
                      {c.before}
                    </span>
                    <span className="mx-1.5 text-tool-muted">→</span>
                    <span className="text-tool-foreground">{c.after}</span>
                  </>
                ) : (
                  <span className="text-tool-foreground">{c.after}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="px-3 py-2 text-xs text-tool-muted">
          No fields changed.
        </div>
      )}
    </div>
  );
}

function renderTaskCreatePayload(p: TaskCreateResult): ReactNode {
  // The tool row already reads "Create task «title»" — the card is just
  // the resulting status (+ parent, for a subtask).
  const fields: Array<{ label: string; value: string }> = [];
  const status = cleanFieldValue(p.task.status);
  if (status) fields.push({ label: "Status", value: status });
  if (p.task.parentTaskId)
    fields.push({
      label: "Parent",
      value: getTaskTitle(p.task.parentTaskId) ?? shortId(p.task.parentTaskId),
    });
  if (fields.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <InlineFields fields={fields} />
    </div>
  );
}

function renderTaskAssignPayload(p: TaskAssignResult): ReactNode {
  return (
    <div className="rounded-md border border-tool-border bg-tool-surface px-3 py-2 text-xs leading-5 text-tool-foreground">
      Assigned to{" "}
      <span className="font-medium">
        {getAgentName(p.agentId) ?? shortId(p.agentId)}
      </span>
      <span className="text-tool-muted"> · run {shortId(p.agentTaskId)}</span>
    </div>
  );
}

function renderTaskCommentPayload(p: TaskCommentResult): ReactNode {
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-tool-muted">
        {p.author} · {p.createdAt.replace("T", " ").slice(0, 16)}
      </div>
      <div className="whitespace-pre-wrap break-words px-3 py-2 text-xs leading-5 text-tool-foreground">
        {p.text}
      </div>
    </div>
  );
}

function renderProjectsListPayload(payload: ProjectsListResult): ReactNode {
  const projects = payload.projects;
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-tool-muted">
        {projects.length} project{projects.length === 1 ? "" : "s"}
        {payload.includeArchived ? " · incl. archived" : ""}
      </div>
      {projects.length > 0 ? (
        <div className="divide-y divide-tool-border">
          {projects.map((p) => (
            <div
              key={p.id}
              className="flex items-baseline gap-x-2 px-3 py-1.5 text-xs leading-5"
            >
              <span className="min-w-0 flex-1 truncate text-tool-foreground">
                {p.name}
                {p.archived && (
                  <span className="ml-1.5 text-[10px] uppercase text-tool-muted">
                    archived
                  </span>
                )}
              </span>
              {p.dir && (
                <span className="shrink-0 font-mono text-tool-muted">
                  {p.dir}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="px-3 py-2 text-xs text-tool-muted">No projects.</div>
      )}
    </div>
  );
}

function renderTasksListPayload(payload: TasksListResult): ReactNode {
  const tasks = payload.tasks;
  const filterBits: string[] = [];
  if (payload.filters.view) filterBits.push(payload.filters.view);
  if (payload.filters.status) filterBits.push(payload.filters.status);
  const filterSummary =
    filterBits.length > 0 ? ` · ${filterBits.join(" / ")}` : "";
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-tool-muted">
        {payload.total} task{payload.total === 1 ? "" : "s"}
        {filterSummary}
        {payload.total > tasks.length ? ` · showing ${tasks.length}` : ""}
      </div>
      {tasks.length > 0 ? (
        <div className="divide-y divide-tool-border">
          {tasks.map((t) => {
            const meta = [
              t.projectId
                ? (getProjectName(t.projectId) ?? t.projectId.slice(0, 8))
                : null,
              t.dueDate ? t.dueDate.slice(5, 10) : null,
              cleanFieldValue(t.priority),
            ].filter(Boolean);
            return (
              <div
                key={t.id}
                className="flex items-baseline gap-x-2 px-3 py-1.5 text-xs leading-5"
              >
                <span className="w-14 shrink-0 truncate text-[10px] font-medium uppercase tracking-wide text-tool-muted">
                  {t.status}
                </span>
                <span className="min-w-0 flex-1 truncate text-tool-foreground">
                  {t.title}
                </span>
                {meta.length > 0 && (
                  <span className="shrink-0 text-tool-muted">
                    {meta.join(" · ")}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="px-3 py-2 text-xs text-tool-muted">No tasks match.</div>
      )}
    </div>
  );
}

/** The exact JSON the agent read for this tool call — the serialized
 * envelope the model receives (tools return JSON, not reconstructed
 * markdown). Collapsed by default; pretty-printed so a run can be
 * debugged from the terminal. Kept verbatim: it must match what the
 * model actually read. */
function ModelFacingOutput({ raw }: { raw: string }) {
  const pretty = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }, [raw]);
  if (!pretty.trim()) return null;
  return (
    <details className="rounded-md border border-tool-border bg-tool-surface-muted">
      <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium text-tool-muted">
        What the agent read
      </summary>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words px-3 pb-2.5 text-xs leading-5 text-tool-foreground">
        {pretty}
      </pre>
    </details>
  );
}

function ToolErrorCard({ error }: { error: ToolError }) {
  return (
    <div className="rounded-md border border-tool-border bg-tool-surface px-3 py-2 text-xs leading-5">
      <span className="font-semibold uppercase tracking-wide text-danger-foreground">
        {error.code}
      </span>
      {error.retryable && (
        <span className="ml-1.5 text-[10px] uppercase tracking-wide text-tool-muted">
          retryable
        </span>
      )}
      <div className="mt-0.5 text-tool-foreground">{error.message}</div>
    </div>
  );
}

/** Plain-text/markdown body for TextResult envelopes and raw output. */
function TextBody({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-tool-border bg-tool-surface-muted px-3 py-2 text-xs leading-5 text-tool-foreground">
      {text}
    </pre>
  );
}

/** Render any tool envelope: GTD card / text body / structured error,
 * with the raw JSON under "What the agent read". Returns null for
 * non-envelope output (so callers fall back to plain text). */
export function renderEnvelopeDetail(raw: string): ReactNode | null {
  const env = parseToolEnvelope(raw);
  if (!env) return null;
  const data = env.data;
  // GTD payloads get their card plus the raw envelope under "What the
  // agent read".
  if (isGtdResult(data)) {
    return (
      <div className="space-y-2">
        {env.error && <ToolErrorCard error={env.error} />}
        {renderTypedResult(data)}
        <ModelFacingOutput raw={raw} />
      </div>
    );
  }
  // Everything else shows the human-facing body directly: a text body,
  // or structured data (list/grep/bash/…) pretty-printed.
  const text = isTextResult(data)
    ? data.text
    : typeof data === "string"
      ? data
      : data && typeof data === "object"
        ? JSON.stringify(data, null, 2)
        : null;
  if (!env.error && text == null) return <ModelFacingOutput raw={raw} />;
  return (
    <div className="space-y-2">
      {env.error && <ToolErrorCard error={env.error} />}
      {text != null && <TextBody text={text} />}
    </div>
  );
}

function renderGtdResult(fallbackTitle: string) {
  return (_call: unknown, result?: { result?: unknown }) => {
    const raw = getResultText(result);
    if (!raw) return null;
    // Non-envelope output (plain strings) falls back to plain text.
    return renderEnvelopeDetail(raw) ?? renderNotice(raw, fallbackTitle);
  };
}

const gtdOutput: Pick<ToolRenderer, "colorizeLine" | "preserveFormatting"> = {
  colorizeLine,
  preserveFormatting: true,
};

export const taskView: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const title = getTaskTitle(args.taskId as string | undefined);
    if (title) return `View task "${title}"`;
    const id = shortId(args.taskId);
    return id ? `View task ${id}` : "View current task";
  },
  renderResult: renderGtdResult("Task lookup"),
};

export const taskUpdate: ToolRenderer = {
  ...gtdOutput,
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
  renderResult: renderGtdResult("Task updated"),
};

export const taskComment: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const title = getTaskTitle(args.taskId as string | undefined);
    if (title) return `Comment on task "${title}"`;
    const id = shortId(args.taskId);
    return id ? `Comment on task ${id}` : "Comment on current task";
  },
  renderResult: renderGtdResult("Comment posted"),
};

export const taskCreate: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const title = quoted(args.title);
    return title ? `Create task ${title}` : "Create task";
  },
  renderResult: renderGtdResult("Task created"),
};

export const taskAssign: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const taskId = shortId(args.taskId);
    const agentId = shortId(args.agentId);
    if (taskId && agentId) return `Assign task ${taskId} → agent ${agentId}`;
    if (taskId) return `Assign task ${taskId}`;
    return "Assign task";
  },
  renderResult: renderGtdResult("Task assigned"),
};

export const tasksList: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) =>
    withFilters("List tasks", args, [
      "view",
      "status",
      "projectId",
      "assigneeId",
      "limit",
    ]),
  renderResult: renderGtdResult("Tasks"),
};

export const projectsList: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) =>
    args.includeArchived === true ? "List projects · Include archived" : "List projects",
  renderResult: renderGtdResult("Projects"),
};
