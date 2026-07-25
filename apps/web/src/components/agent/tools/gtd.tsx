import { useMemo, type ReactNode } from "react";
import {
  formatGtdToolResultText,
  parseGtdToolResult,
  type GtdToolResult,
  type ProjectsListResult,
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
      return <LiveTasksList payload={payload} />;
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
    default:
      return null;
  }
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

function renderTaskViewPayload(p: TaskViewResult): ReactNode {
  const t = p.task;
  const metas: MetaItem[] = [];
  if (t.priority)
    metas.push({ key: "priority", label: "Priority", value: t.priority });
  if (t.energyLevel)
    metas.push({ key: "energy", label: "Energy", value: t.energyLevel });
  if (t.dueDate)
    metas.push({ key: "due", label: "Due", value: t.dueDate.slice(0, 10) });
  if (t.projectId) {
    metas.push({
      key: "project",
      label: "Project",
      value: getProjectName(t.projectId) ?? t.projectId,
    });
  }
  if (t.assigneeId) {
    metas.push({
      key: "assignee",
      label: "Assignee",
      value: getAgentName(t.assigneeId) ?? t.assigneeId,
    });
  }
  if (t.blockerReason)
    metas.push({ key: "blocker", label: "Blocker", value: t.blockerReason });

  return (
    <GtdPanel
      eyebrow="Task lookup"
      title={t.title}
      actions={<StatusBadge status={t.status} />}
      subtitle={
        <>
          Task <ShortCode value={t.id} />
        </>
      }
    >
      <div className="space-y-3">
        <LiveTaskRow id={t.id} />
        {metas.length > 0 && <MetaGrid items={metas} />}
        {t.description && (
          <BodySection title="Description" lines={t.description.split("\n")} />
        )}
        {p.attachments.length > 0 && (
          <BodySection
            title={`Attachments (${p.attachments.length})`}
            lines={p.attachments.map(
              (a) => `${a.title || a.path || "(untitled)"}${a.path ? ` — ${a.path}` : ""}`,
            )}
          />
        )}
        {p.comments.length > 0 && (
          <Comments
            entries={p.comments.map((c) => ({
              author: c.author,
              time: c.createdAt.replace("T", " ").slice(0, 16),
              text: c.text,
            }))}
          />
        )}
      </div>
    </GtdPanel>
  );
}

function renderTaskUpdatePayload(p: TaskUpdateResult): ReactNode {
  const rows: ChangeRow[] = p.changes.map((c) => ({
    label: c.label,
    before: c.before,
    after: c.after,
  }));
  return (
    <GtdPanel
      eyebrow="GTD update"
      title={p.task.title || "Task updated"}
      tone="success"
      actions={
        p.task.status ? <StatusBadge status={p.task.status} /> : undefined
      }
      subtitle={
        <>
          Task <ShortCode value={p.task.id} />
        </>
      }
    >
      <div className="space-y-3">
        <LiveTaskRow id={p.task.id} />
        {p.note && (
          <div className="rounded-md border border-tool-border bg-tool-surface px-3 py-2 text-xs leading-5 text-tool-foreground">
            {p.note}
          </div>
        )}
        {p.changes.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {p.changes.map((c) => (
              <span
                key={c.field}
                className="rounded-full border border-success-border bg-success-subtle px-2 py-0.5 text-xs text-success-foreground"
              >
                {c.field}
              </span>
            ))}
          </div>
        )}
        {rows.length > 0 && <ChangeRows rows={rows} />}
      </div>
    </GtdPanel>
  );
}

function renderTaskCreatePayload(p: TaskCreateResult): ReactNode {
  return (
    <GtdPanel
      eyebrow="GTD update"
      title="Task created"
      tone="success"
      actions={<StatusBadge status={p.task.status} />}
      subtitle={
        <>
          Task <ShortCode value={p.task.id} />
        </>
      }
    >
      <div className="space-y-3">
        <LiveTaskRow
          id={p.task.id}
          fallback={
            <p className="text-sm text-tool-foreground">{p.task.title}</p>
          }
        />
        {p.task.parentTaskId && (
          <p className="text-xs text-tool-muted">
            Parent: {getTaskTitle(p.task.parentTaskId) ?? shortId(p.task.parentTaskId)}
          </p>
        )}
      </div>
    </GtdPanel>
  );
}

function renderTaskAssignPayload(p: TaskAssignResult): ReactNode {
  return (
    <GtdPanel
      eyebrow="GTD update"
      title="Task assigned"
      tone="success"
      subtitle={
        <>
          Task <ShortCode value={p.taskId} />
        </>
      }
    >
      <div className="space-y-3">
        <LiveTaskRow id={p.taskId} />
        <p className="text-sm text-tool-foreground">
          Assigned to {getAgentName(p.agentId) ?? shortId(p.agentId)} — run{" "}
          <ShortCode value={p.agentTaskId} />
        </p>
      </div>
    </GtdPanel>
  );
}

function renderTaskCommentPayload(p: TaskCommentResult): ReactNode {
  return (
    <GtdPanel
      eyebrow="GTD update"
      title="Comment posted"
      tone="success"
      subtitle={
        <>
          {p.taskTitle || "Task"} · <ShortCode value={p.taskId} />
        </>
      }
    >
      <div className="space-y-3">
        <BodySection title={`Comment by ${p.author}`} lines={p.text.split("\n")} />
        <LiveTaskRow id={p.taskId} />
      </div>
    </GtdPanel>
  );
}

function renderProjectsListPayload(payload: ProjectsListResult): ReactNode {
  const rows = payload.projects.map((p) => ({
    id: p.id,
    name: p.name,
    archived: p.archived,
    dir: p.dir ?? undefined,
    description: p.description ?? undefined,
  }));
  return (
    <GtdPanel
      eyebrow="Project list"
      title={`Projects (${rows.length}${payload.includeArchived ? " incl. archived" : ""})`}
    >
      <ProjectRows rows={rows} />
    </GtdPanel>
  );
}

/** The exact model-facing text the agent received for this tool call —
 * the same `formatGtdToolResultText` the tool's toModelOutput uses.
 * Collapsed by default; there so a run can be debugged from the terminal
 * without dumping the DO storage. Kept in English on purpose: it must
 * match what the model actually read (see the response-language contract
 * — the model's OUTPUT language is separate from its tool inputs). */
function ModelFacingOutput({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <details className="rounded-md border border-tool-border bg-tool-surface-muted">
      <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium text-tool-muted">
        What the agent read
      </summary>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words px-3 pb-2.5 text-xs leading-5 text-tool-foreground">
        {text}
      </pre>
    </details>
  );
}

function renderGtdResult(fallbackTitle: string) {
  return (_call: unknown, result?: { result?: unknown }) => {
    const raw = getResultText(result);
    if (!raw) return null;
    const payload = parseGtdToolResult(raw);
    if (payload) {
      const typed = renderTypedResult(payload);
      if (typed) {
        return (
          <div className="space-y-2">
            {typed}
            <ModelFacingOutput text={formatGtdToolResultText(payload)} />
          </div>
        );
      }
    }
    // Legacy transcripts (pre-structured markdown) and error strings
    // render as plain text — no markdown re-parsing.
    return renderNotice(raw, fallbackTitle);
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
