import type { ReactNode } from "react";
import type { ToolRenderer } from "./types";
import { colorizeLine } from "./colorize";
import {
  getAgentName,
  getProjectName,
  getTaskTitle,
  resolveCommentAuthor,
} from "./resolve-names";

type Tone = "neutral" | "success" | "warning" | "danger";

interface MetaItem {
  key: string;
  label: string;
  value: string;
}

interface ParsedDoc {
  title: string;
  meta: MetaItem[];
  bodyLines: string[];
  sections: Array<{ heading: string; lines: string[] }>;
}

interface TaskRow {
  status: string;
  id: string;
  title: string;
  meta: MetaItem[];
  note?: string;
}

interface ProjectRow {
  id: string;
  name: string;
  archived: boolean;
  description?: string;
}

interface ChangeRow {
  label: string;
  before?: string;
  after?: string;
}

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

function compactMetaValue(item: MetaItem): string {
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

function statusTone(status: string): string {
  switch (status) {
    case "done":
      return "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-300";
    case "in_progress":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
    case "next":
      return "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300";
    case "blocked":
      return "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300";
    case "waiting":
      return "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300";
    case "someday":
      return "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300";
    default:
      return "border-zinc-700 bg-zinc-800/60 text-zinc-700 dark:text-zinc-300";
  }
}

function panelTone(tone: Tone): string {
  switch (tone) {
    case "success":
      return "border-green-500/25 bg-green-500/[0.04]";
    case "warning":
      return "border-amber-500/25 bg-amber-500/[0.04]";
    case "danger":
      return "border-red-500/25 bg-red-500/[0.04]";
    default:
      return "border-zinc-800 bg-zinc-950/70";
  }
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${statusTone(status)}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

function ShortCode({ value }: { value: string }) {
  return (
    <code className="rounded border border-zinc-800 bg-zinc-900/80 px-1.5 py-0.5 font-mono text-xs text-zinc-700 dark:text-zinc-300">
      {shortId(value) || value}
    </code>
  );
}

function GtdPanel({
  eyebrow,
  title,
  subtitle,
  tone = "neutral",
  children,
  actions,
}: {
  eyebrow: string;
  title: string;
  subtitle?: ReactNode;
  tone?: Tone;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className={`overflow-hidden rounded-lg border text-xs shadow-sm ${panelTone(tone)}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800/80 px-3 py-2.5 font-sans">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-zinc-600 dark:text-zinc-500">
            {eyebrow}
          </div>
          <div className="mt-1 truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">{title}</div>
          {subtitle && <div className="mt-1 text-xs text-zinc-700 dark:text-zinc-400">{subtitle}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      {children && <div className="px-3 py-3 font-sans">{children}</div>}
    </section>
  );
}

function MetaGrid({ items }: { items: MetaItem[] }) {
  const visible = items.filter((item) => item.value !== "" && item.value !== "null");
  if (visible.length === 0) return null;

  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {visible.map((item) => (
        <div key={`${item.key}-${item.value}`} className="rounded-md border border-zinc-800/80 bg-zinc-900/40 px-2.5 py-2">
          <dt className="text-xs font-medium uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
            {item.label}
          </dt>
          <dd className="mt-0.5 break-words text-xs text-zinc-800 dark:text-zinc-200">
            {compactMetaValue(item)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function BodySection({ title, lines }: { title: string; lines: string[] }) {
  const body = lines.join("\n").trim();
  if (!body) return null;
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-semibold uppercase tracking-widest text-zinc-600 dark:text-zinc-500">
        {title}
      </h4>
      <div className="whitespace-pre-wrap rounded-md border border-zinc-800/70 bg-zinc-900/35 px-3 py-2 text-sm leading-6 text-zinc-800 dark:text-zinc-200">
        {body}
      </div>
    </section>
  );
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

function ChangeRows({ rows }: { rows: ChangeRow[] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-zinc-700 dark:text-zinc-400">No fields changed.</p>;
  }

  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <div
          key={`${row.label}-${row.before ?? ""}-${row.after ?? ""}`}
          className="rounded-md border border-zinc-800/70 bg-zinc-900/35 px-3 py-2"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-500">
            {row.label}
          </div>
          {row.before !== undefined ? (
            <div className="mt-1 grid gap-1 text-xs leading-5 sm:grid-cols-[1fr_auto_1fr] sm:items-start">
              <span className="whitespace-pre-wrap break-words text-zinc-600 dark:text-zinc-500">{row.before}</span>
              <span className="hidden text-zinc-600 sm:inline">→</span>
              <span className="whitespace-pre-wrap break-words font-medium text-zinc-800 dark:text-zinc-100">
                {row.after}
              </span>
            </div>
          ) : (
            <div className="mt-1 whitespace-pre-wrap break-words text-xs font-medium leading-5 text-zinc-800 dark:text-zinc-100">
              {row.after}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function parseComments(lines: string[]): Array<{ time: string; author: string; text: string }> {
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

function Comments({ lines }: { lines: string[] }) {
  const comments = parseComments(lines);
  if (comments.length === 0) return <BodySection title="Comments" lines={lines} />;

  return (
    <section className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-widest text-zinc-600 dark:text-zinc-500">
        Comments
      </h4>
      <div className="divide-y divide-zinc-800/70 rounded-md border border-zinc-800/70 bg-zinc-900/30">
        {comments.map((comment, index) => (
          <article key={`${comment.time}-${comment.author}-${index}`} className="px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">{comment.author}</span>
              <time className="text-xs text-zinc-600 dark:text-zinc-500">{comment.time}</time>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-zinc-700 dark:text-zinc-300">
              {comment.text}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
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

function TaskRows({ rows }: { rows: TaskRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-md border border-zinc-800/70 bg-zinc-900/30 px-3 py-4 text-center text-sm text-zinc-600 dark:text-zinc-500">
        No tasks to show.
      </div>
    );
  }

  return (
    <div className="divide-y divide-zinc-800/70 overflow-hidden rounded-md border border-zinc-800/70 bg-zinc-900/30">
      {rows.map((row) => (
        <article key={row.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start">
          <div className="shrink-0">
            <StatusBadge status={row.status} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="break-words text-sm font-medium leading-5 text-zinc-800 dark:text-zinc-100">
              {row.title}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-500">
              <ShortCode value={row.id} />
              {row.meta.map((item) => (
                <span key={`${row.id}-${item.key}-${item.value}`} className="rounded-full border border-zinc-800 bg-zinc-950/60 px-2 py-0.5">
                  {item.label}: {compactMetaValue(item)}
                </span>
              ))}
            </div>
            {row.note && (
              <div className="mt-2 rounded-md border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-xs leading-5 text-amber-800 dark:text-amber-200/90">
                {row.note}
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

function parseProjectRows(lines: string[]): ProjectRow[] {
  return lines
    .map((line) => line.match(/^\s*-\s+([^\s]+)\s+—\s+(.+)$/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => {
      const [namePart = "", ...descriptionParts] = match[2].split(" — ");
      const archived = /\s+\[archived]$/.test(namePart);
      return {
        id: match[1],
        name: namePart.replace(/\s+\[archived]$/, ""),
        archived,
        description: descriptionParts.join(" — ").trim() || undefined,
      };
    });
}

function ProjectRows({ rows }: { rows: ProjectRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-md border border-zinc-800/70 bg-zinc-900/30 px-3 py-4 text-center text-sm text-zinc-600 dark:text-zinc-500">
        No projects to show.
      </div>
    );
  }

  return (
    <div className="divide-y divide-zinc-800/70 overflow-hidden rounded-md border border-zinc-800/70 bg-zinc-900/30">
      {rows.map((row) => (
        <article key={row.id} className="px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">
              {row.name}
            </div>
            {row.archived && <StatusBadge status="archived" />}
            <ShortCode value={row.id} />
          </div>
          {row.description && (
            <p className="mt-1.5 text-xs leading-5 text-zinc-700 dark:text-zinc-400">{row.description}</p>
          )}
        </article>
      ))}
    </div>
  );
}

function renderNotice(raw: string, fallbackTitle: string) {
  const danger = /^(Refusing|Failed|Task .* not found|Project .* not found|No projectId)/.test(raw);
  const title = danger ? "Needs attention" : fallbackTitle;
  return (
    <GtdPanel eyebrow="GTD update" title={title} tone={danger ? "danger" : "success"}>
      <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-800 dark:text-zinc-200">{raw}</p>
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
        {helper && <p className="text-sm text-zinc-700 dark:text-zinc-400">{helper}</p>}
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
        {description && <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">{description}</p>}
        {helper && <p className="text-sm text-zinc-700 dark:text-zinc-400">{helper}</p>}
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
    <GtdPanel eyebrow="Projects" title={doc.title || "Projects"}>
      <div className="space-y-3">
        {helper && <p className="text-sm text-zinc-700 dark:text-zinc-400">{helper}</p>}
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
                  className="rounded-full border border-green-500/20 bg-green-500/5 px-2 py-0.5 text-xs text-green-800 dark:text-green-200"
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
        <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{match[2]}</p>
        {match[4] && (
          <p className="text-xs text-zinc-700 dark:text-zinc-400">Parent task: <ShortCode value={match[4]} /></p>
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
            <p className="text-sm text-zinc-700 dark:text-zinc-300">The comment is now visible on the task.</p>
          )}
        </div>
      </GtdPanel>
    );
  }

  const match = raw.match(/^Posted comment on task ([^.]+)\.$/);
  if (!match) return null;
  return (
    <GtdPanel eyebrow="GTD update" title="Comment posted" tone="success" subtitle={<>Task <ShortCode value={match[1]} /></>}>
      <p className="text-sm text-zinc-700 dark:text-zinc-300">The comment is now visible on the task.</p>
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
