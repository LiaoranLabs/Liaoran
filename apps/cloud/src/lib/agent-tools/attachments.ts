/**
 * Formatting helpers for surfacing `task.attachments` rows to agents
 * through tools like `task_view` and `project_view`.
 *
 * The DB stores attachments as JSON-stringified text; reads through
 * `taskService.getTask` / `listTasks` parse it to an array via the
 * service's `toWireTask`. Tools that touch attachments still go
 * through `readAttachments` so legacy / partially-typed rows
 * round-trip safely.
 */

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

export function readAttachments(raw: unknown): AttachmentLite[] {
  if (Array.isArray(raw)) return raw as AttachmentLite[];
  if (typeof raw === "string" && raw.length > 0) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AttachmentLite[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

/**
 * Format one attachment as a single markdown-list line for tool
 * output. Optional `taskContext` annotates the line when the same
 * attachment list mixes multiple tasks (project_view scenario).
 */
export function formatAttachmentLine(
  att: AttachmentLite,
  opts: { taskContext?: string } = {},
): string {
  const title = att.title || (att.path ? basename(att.path) : "(untitled)");
  const pathPart = att.path ? ` — \`${att.path}\`` : "";
  const who =
    att.source === "manual_upload"
      ? "uploaded by user"
      : att.agentName
        ? `by ${att.agentName}`
        : "by agent";
  const when = att.createdAt
    ? ` · ${String(att.createdAt).slice(0, 10)}`
    : "";
  const ctx = opts.taskContext ? ` [task: ${opts.taskContext}]` : "";
  return `- ${title}${pathPart} — ${who}${when}${ctx}`;
}

/**
 * Build an `## Attachments (N)` block (or empty string when there are
 * no attachments). Designed to append onto the markdown body of
 * task_view / project_view output.
 */
export function formatAttachmentsBlock(
  items: AttachmentLite[],
  opts: {
    /** Heading text override. Default: "Attachments". */
    heading?: string;
    /** Per-row task annotation (taskId or title) — keyed by attachment id. */
    taskContextById?: Map<string, string>;
  } = {},
): string {
  if (items.length === 0) return "";
  const heading = opts.heading ?? "Attachments";
  const lines: string[] = ["", `## ${heading} (${items.length})`];
  for (const att of items) {
    const ctx = att.id ? opts.taskContextById?.get(att.id) : undefined;
    lines.push(formatAttachmentLine(att, { taskContext: ctx }));
  }
  return lines.join("\n");
}
