import type { ReactNode } from "react";
import type { ToolRenderer } from "./types";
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
  type ProjectRow,
  type TaskRow,
} from "./gtd-view-model";

interface ParsedDoc {
  title: string;
  meta: MetaItem[];
  bodyLines: string[];
  sections: Array<{ heading: string; lines: string[] }>;
}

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

function getResultText(result?: { result?: unknown }): string | null {
  return typeof result?.result === "string" && result.result.trim()
    ? result.result.trim()
    : null;
}

function parseDocument(raw: string): ParsedDoc {
  const doc: ParsedDoc = { title: "", meta: [], bodyLines: [], sections: [] };
  let currentSection: ParsedDoc["sections"][number] | null = null;

  for (const line of raw.split("\n")) {
    if (line.startsWith("## ")) {
      currentSection = { heading: line.slice(3).trim(), lines: [] };
      doc.sections.push(currentSection);
      continue;
    }

    if (line.startsWith("# ")) {
      doc.title = line.slice(2).trim();
      currentSection = null;
      continue;
    }

    if (currentSection) {
      currentSection.lines.push(line);
      continue;
    }

    const meta = line.match(/^([A-Za-z][\w ]+):\s*(.*)$/);
    if (meta) {
      doc.meta.push({ key: meta[1], label: humanLabel(meta[1]), value: meta[2] });
      continue;
    }

    doc.bodyLines.push(line);
  }

  return doc;
}

function getMeta(meta: MetaItem[], key: string): MetaItem | undefined {
  return meta.find((item) => item.key.toLowerCase() === key.toLowerCase());
}

function callArgs(call: unknown): Record<string, unknown> {
  if (!call || typeof call !== "object") return {};
  const args = (call as { args?: unknown }).args;
  return args && typeof args === "object" && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
}

function formatArgValue(value: unknown): string {
  if (value === undefined) return "(not provided)";
  if (value === null || value === "") return "(cleared)";
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "(cleared)";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return value;
  return String(value);
}

function parseChangeRows(lines: string[]): ChangeRow[] {
  const decodeValue = (value: string) => value.replace(/\\n/g, "\n");

  return lines
    .map((line) => line.match(/^\s*-\s+([^:]+):\s*(.*)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => {
      const value = match[2].trim();
      const arrowIndex = value.indexOf(" → ");
      if (arrowIndex === -1) return { label: match[1], after: decodeValue(value) };
      return {
        label: match[1],
        before: decodeValue(value.slice(0, arrowIndex)),
        after: decodeValue(value.slice(arrowIndex + 3)),
      };
    });
}

function parseTaskTitleAndMeta(raw: string): Pick<TaskRow, "title" | "meta" | "note"> {
  const [summary = "", ...noteParts] = raw.split(" — ");
  const words = summary.split(/\s+/).filter(Boolean);
  const titleWords: string[] = [];
  const meta: MetaItem[] = [];

  for (const word of words) {
    const item = word.match(/^(proj|due|p):(.+)$/);
    if (item) {
      meta.push({
        key: item[1],
        label: item[1] === "proj" ? "Project" : item[1] === "p" ? "Priority" : "Due",
        value: item[2],
      });
    } else if (/^@[a-z0-9-]+$/i.test(word)) {
      meta.push({ key: "assignee", label: "Assignee", value: word });
    } else {
      titleWords.push(word);
    }
  }

  return {
    title: titleWords.join(" ") || summary,
    meta,
    note: noteParts.join(" — ").trim() || undefined,
  };
}

function parseTaskRows(lines: string[]): TaskRow[] {
  return lines
    .map((line) => line.match(/^\s*-\s+\[([^\]]+)]\s+([^\s]+)\s+—\s+(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => ({
      status: match[1],
      id: match[2],
      ...parseTaskTitleAndMeta(match[3]),
    }));
}

function parseProjectRows(lines: string[]): ProjectRow[] {
  return lines
    .map((line) => line.match(/^\s*-\s+([^\s]+)(?:\s+\(([^)]*)\))?\s+—\s+(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => {
      const [namePart = "", ...descriptionParts] = match[3].split(" — ");
      const archived = /\s+\[archived]$/.test(namePart);
      const dir = match[2]?.trim();
      return {
        id: match[1],
        name: namePart.replace(/\s+\[archived]$/, ""),
        archived,
        dir: dir && dir !== "no dir" ? dir : undefined,
        description: descriptionParts.join(" — ").trim() || undefined,
      };
    });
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

function renderTaskView(raw: string) {
  if (!raw.startsWith("# ")) return renderNotice(raw, "Task lookup");

  const doc = parseDocument(raw);
  const status = getMeta(doc.meta, "status")?.value;
  const id = getMeta(doc.meta, "id")?.value;
  const details = doc.meta.filter((item) => item.key !== "id" && item.key !== "status");
  const description = doc.sections.find((section) => section.heading === "Description");
  const comments = doc.sections.find((section) => section.heading.startsWith("Comments"));

  return (
    <GtdPanel
      eyebrow="Task details"
      title={doc.title || "Untitled task"}
      subtitle={id ? <>Task <ShortCode value={id} /></> : undefined}
      actions={status ? <StatusBadge status={status} /> : undefined}
    >
      <div className="space-y-3">
        <MetaGrid items={details} />
        {description && <BodySection title="Description" lines={description.lines} />}
        {comments && <Comments lines={comments.lines} />}
      </div>
    </GtdPanel>
  );
}

function allContentLines(doc: ParsedDoc): string[] {
  return [...doc.bodyLines, ...doc.sections.flatMap((section) => section.lines)];
}

function renderTasksList(raw: string, eyebrow = "Tasks") {
  const doc = parseDocument(raw);
  const lines = allContentLines(doc);
  const rows = parseTaskRows(lines);
  const helper = lines.find((line) => !/^\s*-\s+\[/.test(line) && line.trim());

  return (
    <GtdPanel eyebrow={eyebrow} title={doc.title || "Tasks"}>
      <div className="space-y-3">
        {helper && <p className="text-sm text-tool-muted">{helper}</p>}
        <TaskRows rows={rows} />
      </div>
    </GtdPanel>
  );
}

function renderProjectView(raw: string) {
  if (!raw.startsWith("# ")) return renderNotice(raw, "Project lookup");

  const doc = parseDocument(raw);
  const projectId = getMeta(doc.meta, "id")?.value;
  const taskSection = doc.sections.find((section) => section.heading.startsWith("Tasks"));
  const rows = parseTaskRows(taskSection?.lines ?? []);
  const description = doc.bodyLines.join("\n").trim();
  const helper = taskSection?.lines.find((line) => !/^\s*-\s+\[/.test(line) && line.trim());

  return (
    <GtdPanel
      eyebrow="Project overview"
      title={doc.title || "Project"}
      subtitle={projectId ? <>Project <ShortCode value={projectId} /></> : undefined}
    >
      <div className="space-y-3">
        {description && <p className="text-sm leading-6 text-tool-foreground">{description}</p>}
        {helper && <p className="text-sm text-tool-muted">{helper}</p>}
        <TaskRows rows={rows} />
      </div>
    </GtdPanel>
  );
}

function renderProjectsList(raw: string) {
  const doc = parseDocument(raw);
  const lines = allContentLines(doc);
  const rows = parseProjectRows(lines);
  const helper = lines.find((line) => !/^\s*-\s+/.test(line) && line.trim());

  return (
    <GtdPanel eyebrow="Project list" title={doc.title || "Projects"}>
      <div className="space-y-3">
        {helper && <p className="text-sm text-tool-muted">{helper}</p>}
        <ProjectRows rows={rows} />
      </div>
    </GtdPanel>
  );
}

function parseUpdateResult(raw: string, call?: unknown): ReactNode | null {
  if (raw.startsWith("# Task updated")) {
    const doc = parseDocument(raw);
    const taskId = getMeta(doc.meta, "id")?.value;
    const title = getMeta(doc.meta, "title")?.value ?? "Task updated";
    const status = getMeta(doc.meta, "status")?.value;
    const changed = getMeta(doc.meta, "changed")?.value;
    const changes = doc.sections.find((section) => section.heading === "Changes");
    const rows = parseChangeRows(changes?.lines ?? []);

    return (
      <GtdPanel
        eyebrow="GTD update"
        title={title}
        tone="success"
        actions={status ? <StatusBadge status={status} /> : undefined}
        subtitle={taskId ? <>Task <ShortCode value={taskId} /></> : undefined}
      >
        <div className="space-y-3">
          {changed && changed !== "(none)" && (
            <div className="flex flex-wrap gap-1.5">
              {changed.split(", ").map((field) => (
                <span
                  key={field}
                  className="rounded-full border border-success-border bg-success-subtle px-2 py-0.5 text-xs text-success-foreground"
                >
                  {humanLabel(field)}
                </span>
              ))}
            </div>
          )}
          <ChangeRows rows={rows} />
        </div>
      </GtdPanel>
    );
  }

  const match = raw.match(/^Updated task ([^.]+)\. Fields changed: ([^.]+)\. New status: ([^.]+)\.$/);
  if (!match) return null;
  const fields = match[2] === "(none)" ? [] : match[2].split(", ");
  const args = callArgs(call);
  const rows = fields.map((field) => ({
    label: humanLabel(field),
    after: formatArgValue(args[field]),
  }));
  return (
    <GtdPanel
      eyebrow="GTD update"
      title="Task updated"
      tone="success"
      actions={<StatusBadge status={match[3]} />}
      subtitle={<>Task <ShortCode value={match[1]} /></>}
    >
      <ChangeRows rows={rows} />
    </GtdPanel>
  );
}

function parseCreateResult(raw: string): ReactNode | null {
  const match = raw.match(/^Created task ([^\s]+) \("(.+)", status=([^,]+), parent=([^)]*)\)\.$/);
  if (!match) return null;
  return (
    <GtdPanel
      eyebrow="GTD update"
      title="Task created"
      tone="success"
      actions={<StatusBadge status={match[3]} />}
      subtitle={<>Task <ShortCode value={match[1]} /></>}
    >
      <div className="space-y-2">
        <p className="text-sm font-medium text-tool-foreground">{match[2]}</p>
        {match[4] && (
          <p className="text-xs text-tool-muted">Parent task: <ShortCode value={match[4]} /></p>
        )}
      </div>
    </GtdPanel>
  );
}

function parseAssignResult(raw: string): ReactNode | null {
  const match = raw.match(/^Assigned task ([^\s]+) to agent ([^;]+); queued agent-task ([^.]+)\.$/);
  if (!match) return null;
  return (
    <GtdPanel eyebrow="GTD update" title="Task assigned" tone="success">
      <MetaGrid
        items={[
          { key: "taskId", label: "Task", value: match[1] },
          { key: "assigneeId", label: "Agent", value: match[2] },
          { key: "agentTaskId", label: "Queued run", value: match[3] },
        ]}
      />
    </GtdPanel>
  );
}

function parseCommentResult(raw: string): ReactNode | null {
  if (raw.startsWith("# Comment posted")) {
    const doc = parseDocument(raw);
    const taskId = getMeta(doc.meta, "taskId")?.value;
    const taskTitle = getMeta(doc.meta, "title")?.value;
    const comment = doc.sections.find((section) => section.heading === "Comment");
    const details = doc.meta.filter(
      (item) => item.key !== "taskId" && item.key !== "title" && item.key !== "authorId",
    );

    return (
      <GtdPanel
        eyebrow="GTD update"
        title="Comment posted"
        tone="success"
        subtitle={
          <>
            {taskId && <>Task <ShortCode value={taskId} /></>}
            {taskTitle && <> · {taskTitle}</>}
          </>
        }
      >
        <div className="space-y-3">
          <MetaGrid items={details} />
          {comment ? (
            <BodySection title="Comment" lines={comment.lines} />
          ) : (
            <p className="text-sm text-tool-foreground">The comment is now visible on the task.</p>
          )}
        </div>
      </GtdPanel>
    );
  }

  const match = raw.match(/^Posted comment on task ([^.]+)\.$/);
  if (!match) return null;
  return (
    <GtdPanel eyebrow="GTD update" title="Comment posted" tone="success" subtitle={<>Task <ShortCode value={match[1]} /></>}>
      <p className="text-sm text-tool-foreground">The comment is now visible on the task.</p>
    </GtdPanel>
  );
}

function renderActionResult(raw: string, fallbackTitle: string, call?: unknown) {
  return (
    parseUpdateResult(raw, call) ??
    parseCreateResult(raw) ??
    parseAssignResult(raw) ??
    parseCommentResult(raw) ??
    renderNotice(raw, fallbackTitle)
  );
}

function renderGtdResult(kind: "task" | "tasks" | "project" | "projects" | "action", fallbackTitle: string) {
  return (call: unknown, result?: { result?: unknown }) => {
    const raw = getResultText(result);
    if (!raw) return null;
    if (kind === "task") return renderTaskView(raw);
    if (kind === "tasks") return renderTasksList(raw);
    if (kind === "project") return renderProjectView(raw);
    if (kind === "projects") return renderProjectsList(raw);
    return renderActionResult(raw, fallbackTitle, call);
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
  renderResult: renderGtdResult("task", "Task lookup"),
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
  renderResult: renderGtdResult("action", "Task updated"),
};

export const taskComment: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const title = getTaskTitle(args.taskId as string | undefined);
    if (title) return `Comment on task "${title}"`;
    const id = shortId(args.taskId);
    return id ? `Comment on task ${id}` : "Comment on current task";
  },
  renderResult: renderGtdResult("action", "Comment posted"),
};

export const taskCreate: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) => {
    const title = quoted(args.title);
    return title ? `Create task ${title}` : "Create task";
  },
  renderResult: renderGtdResult("action", "Task created"),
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
  renderResult: renderGtdResult("action", "Task assigned"),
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
  renderResult: renderGtdResult("tasks", "Tasks"),
};

export const projectsList: ToolRenderer = {
  ...gtdOutput,
  formatCommand: (args) =>
    args.includeArchived === true ? "List projects · Include archived" : "List projects",
  renderResult: renderGtdResult("projects", "Projects"),
};
