import { useMemo, type ReactNode } from "react";
import {
  cleanFieldValue,
  formatTaskChangesHeader,
  isGtdResult,
  isTextResult,
  MAX_CARD_COMMENTS,
  parseToolEnvelope,
  type GtdToolResult,
  type ToolError,
  type ProjectsListResult,
  type ProjectViewResult,
  type TaskAssignResult,
  type TaskCommentResult,
  type TaskChangesResult,
  type TaskCreateResult,
  type TasksListResult,
  type TaskUpdateResult,
  type TaskViewResult,
} from "@liaoran/shared/agent/tool-results";
import { getResultText, type ToolRenderer } from "./types";
import { getAgentName, getProjectName, getTaskTitle } from "./resolve-names";
import { GtdPanel } from "./gtd-view-components";
import { shortId } from "./gtd-view-model";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function renderNotice(raw: string, fallbackTitle: string) {
  const danger =
    /^(Refusing|Failed|Task .* not found|Project .* not found|No projectId)/.test(
      raw,
    );
  const title = danger ? "Needs attention" : fallbackTitle;
  return (
    <GtdPanel
      eyebrow="GTD update"
      title={title}
      tone={danger ? "danger" : "success"}
    >
      <p className="whitespace-pre-wrap text-sm leading-6 text-tool-foreground">
        {raw}
      </p>
    </GtdPanel>
  );
}

function renderTypedResult(payload: GtdToolResult): ReactNode | null {
  switch (payload.kind) {
    case "projects_list":
      return renderProjectsListPayload(payload);
    case "tasks_list":
      return renderTasksListPayload(payload);
    case "task_changes":
      return renderTaskChangesPayload(payload);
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

function TaskToolRow({
  status,
  title,
  meta,
  deleted,
}: {
  status: string;
  title: string;
  meta: string[];
  deleted?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-x-2 px-3 py-1.5 text-xs leading-5">
      <span className="w-14 shrink-0 truncate text-[10px] font-medium uppercase tracking-wide text-tool-muted">
        {status}
      </span>
      <span
        className={`min-w-0 flex-1 truncate ${deleted ? "text-tool-muted line-through" : "text-tool-foreground"}`}
      >
        {title}
      </span>
      {meta.length > 0 && (
        <span className="shrink-0 text-tool-muted">{meta.join(" · ")}</span>
      )}
    </div>
  );
}

function taskToolRowMeta(t: {
  projectId?: string | null;
  dueDate?: string | null;
  priority?: string | null;
}): string[] {
  return [
    t.projectId
      ? (getProjectName(t.projectId) ?? t.projectId.slice(0, 8))
      : null,
    t.dueDate ? t.dueDate.slice(5, 10) : null,
    cleanFieldValue(t.priority),
  ].filter((v): v is string => Boolean(v));
}

function renderTaskChangesPayload(payload: TaskChangesResult): ReactNode {
  if (payload.reset) {
    return (
      <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
        <div className="border-b border-tool-border px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-tool-muted">
          {payload.resetReason === "history_reset"
            ? "Sync history reset"
            : "First incremental read"}
        </div>
        <div className="px-3 py-2 text-xs text-tool-muted">{payload.note}</div>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-md border border-tool-border bg-tool-surface">
      <div className="border-b border-tool-border px-3 py-1.5 text-[10px] font-medium uppercase tracking-wide text-tool-muted">
        {formatTaskChangesHeader(payload)}
      </div>
      {payload.changes.length > 0 ? (
        <div className="divide-y divide-tool-border">
          {payload.changes.map((t) => (
            <TaskToolRow
              key={t.id}
              status={t.deleted ? "deleted" : (t.status ?? "")}
              title={t.title ?? getTaskTitle(t.id) ?? t.id.slice(0, 8)}
              meta={taskToolRowMeta(t)}
              deleted={t.deleted}
            />
          ))}
        </div>
      ) : (
        <div className="px-3 py-2 text-xs text-tool-muted">
          No changes since the last completed run.
        </div>
      )}
    </div>
  );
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
          {tasks.map((t) => (
            <TaskToolRow
              key={t.id}
              status={t.status}
              title={t.title}
              meta={taskToolRowMeta(t)}
            />
          ))}
        </div>
      ) : (
        <div className="px-3 py-2 text-xs text-tool-muted">No tasks match.</div>
      )}
    </div>
  );
}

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

function TextBody({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-tool-border bg-tool-surface-muted px-3 py-2 text-xs leading-5 text-tool-foreground">
      {text}
    </pre>
  );
}

export function renderEnvelopeDetail(raw: string): ReactNode | null {
  const env = parseToolEnvelope(raw);
  if (!env) return null;
  const data = env.data;

  if (isGtdResult(data)) {
    return (
      <div className="space-y-2">
        {env.error && <ToolErrorCard error={env.error} />}
        {renderTypedResult(data)}
        <ModelFacingOutput raw={raw} />
      </div>
    );
  }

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

    return renderEnvelopeDetail(raw) ?? renderNotice(raw, fallbackTitle);
  };
}

export const taskView: ToolRenderer = {
  renderResult: renderGtdResult("Task lookup"),
};

export const taskUpdate: ToolRenderer = {
  renderResult: renderGtdResult("Task updated"),
};

export const taskComment: ToolRenderer = {
  renderResult: renderGtdResult("Comment posted"),
};

export const taskCreate: ToolRenderer = {
  renderResult: renderGtdResult("Task created"),
};

export const taskAssign: ToolRenderer = {
  renderResult: renderGtdResult("Task assigned"),
};

export const tasksList: ToolRenderer = {
  renderResult: renderGtdResult("Tasks"),
};

export const projectsList: ToolRenderer = {
  renderResult: renderGtdResult("Projects"),
};
