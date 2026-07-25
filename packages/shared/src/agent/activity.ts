import type { AgentStepLog, TimelineEntry } from "./timeline.ts";
import { parseToolEnvelope } from "./tool-results.ts";

export type AgentActivityKind =
  | "user-message"
  | "agent-message"
  | "context"
  | "task-action"
  | "file-action"
  | "comment-action"
  | "error"
  | "status"
  | "background";

export type AgentActivityTone =
  | "neutral"
  | "discussion"
  | "success"
  | "warning"
  | "danger";

type LogTimelineEntry = Extract<TimelineEntry, { type: "log" }>;

export type ThinkingLogEntry = Omit<LogTimelineEntry, "entry"> & {
  entry: Omit<AgentStepLog, "type"> & { type: "thinking" };
};

export type AgentActivitySourceEntry = TimelineEntry | ThinkingLogEntry;

export interface AgentActivityItem {
  key: string;
  kind: AgentActivityKind;
  tone: AgentActivityTone;
  title: string;
  description?: string;
  timestamp: string;
  entries: AgentActivitySourceEntry[];
  isExpandable: boolean;
}

export interface BuildActivityTimelineOptions {
  agentName?: string;
  fullAgentMessages?: boolean;
}

const CONTEXT_TOOLS = new Set([
  "read",
  "grep",
  "find",
  "list",
  "task_view",
  "tasks_list",
  "projects_list",
]);

const TOOL_ACTIVITY: Record<
  string,
  Pick<AgentActivityItem, "kind" | "tone" | "title">
> = {
  task_update: {
    kind: "task-action",
    tone: "success",
    title: "Updated task details",
  },
  task_create: {
    kind: "task-action",
    tone: "success",
    title: "Created a task",
  },
  task_comment: {
    kind: "comment-action",
    tone: "discussion",
    title: "Added a comment",
  },
  task_assign: {
    kind: "task-action",
    tone: "success",
    title: "Assigned a task",
  },
  write: {
    kind: "file-action",
    tone: "success",
    title: "Generated a file",
  },
  edit: {
    kind: "file-action",
    tone: "success",
    title: "Updated a file",
  },
  delete: {
    kind: "file-action",
    tone: "danger",
    title: "Deleted a file",
  },
};

const BACKGROUND_STEP_TITLE = "Ran a background step";

function compactText(text: string): string {
  const compacted = text.replace(/\s+/g, " ").trim();
  if (compacted.length <= 180) return compacted;
  return `${compacted.slice(0, 177).trimEnd()}...`;
}

function toolTimestamp(
  entry: Extract<AgentActivitySourceEntry, { type: "tool" }>,
): string {
  return entry.call.timestamp;
}

function timestampOf(entry: AgentActivitySourceEntry): string {
  switch (entry.type) {
    case "user-bubble":
    case "agent-bubble":
      return entry.timestamp;
    case "tool":
      return toolTimestamp(entry);
    case "log":
      return entry.entry.timestamp;
  }
}

function isErrorText(text: string | undefined): boolean {
  return typeof text === "string" && text.trimStart().startsWith("ERROR:");
}

/** A tool envelope that came back `ok:false` (structured error). */
function isEnvelopeError(text: string | undefined): boolean {
  const env = typeof text === "string" ? parseToolEnvelope(text) : null;
  return env ? env.ok === false : false;
}

function isToolError(
  entry: Extract<AgentActivitySourceEntry, { type: "tool" }>,
): boolean {
  return (
    entry.call.type === "error" ||
    entry.result?.type === "error" ||
    isErrorText(entry.result?.result) ||
    isEnvelopeError(entry.result?.result)
  );
}

function agentMessageDescription(
  text: string,
  opts?: BuildActivityTimelineOptions,
): string {
  return opts?.fullAgentMessages ? text.trim() : compactText(text);
}

function logDescription(
  entry: AgentStepLog | ThinkingLogEntry["entry"],
  opts?: BuildActivityTimelineOptions,
): string {
  const text = entry.text ?? entry.result ?? "";
  if (opts?.fullAgentMessages && entry.type === "text") {
    return text.trim();
  }
  return compactText(text);
}

function contextDescription(count: number): string {
  return count === 1 ? "Checked 1 source." : `Checked ${count} sources.`;
}

function backgroundStepTitle(count: number): string {
  return count === 1
    ? BACKGROUND_STEP_TITLE
    : `Ran ${count} background steps`;
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function activityMergeTitle(item: AgentActivityItem): string {
  return item.kind === "background" && item.tone === "neutral"
    ? BACKGROUND_STEP_TITLE
    : item.title;
}

function isMergeableActivity(item: AgentActivityItem): boolean {
  return (
    item.kind !== "context" &&
    item.tone !== "danger" &&
    item.isExpandable &&
    (item.description === undefined || item.entries.length > 1) &&
    item.entries.every((entry) => entry.type === "tool")
  );
}

function hasSameMergeGroup(
  a: AgentActivityItem,
  b: AgentActivityItem,
): boolean {
  return (
    a.kind === b.kind &&
    a.tone === b.tone &&
    activityMergeTitle(a) === activityMergeTitle(b)
  );
}

function mergedActivityDescription(item: AgentActivityItem): string | undefined {
  const count = item.entries.length;
  switch (activityMergeTitle(item)) {
    case BACKGROUND_STEP_TITLE:
      return undefined;
    case "Updated task details":
      return `${count} ${pluralize(count, "update")}.`;
    case "Created a task":
      return `Created ${count} ${pluralize(count, "task")}.`;
    case "Added a comment":
      return `Added ${count} ${pluralize(count, "comment")}.`;
    case "Assigned a task":
      return `Assigned ${count} ${pluralize(count, "task")}.`;
    case "Generated a file":
      return `Generated ${count} ${pluralize(count, "file")}.`;
    case "Updated a file":
      return `Updated ${count} ${pluralize(count, "file")}.`;
    default:
      return `${count} ${pluralize(count, "action")}.`;
  }
}

function applyMergedActivitySummary(item: AgentActivityItem): void {
  if (activityMergeTitle(item) === BACKGROUND_STEP_TITLE) {
    item.title = backgroundStepTitle(item.entries.length);
    item.description = undefined;
    return;
  }
  item.description = mergedActivityDescription(item);
}

export function buildActivityTimeline(
  entries: AgentActivitySourceEntry[],
  opts?: BuildActivityTimelineOptions,
): AgentActivityItem[] {
  const items: AgentActivityItem[] = [];
  let contextGroup: AgentActivitySourceEntry[] = [];

  function flushContextGroup(): void {
    if (contextGroup.length === 0) return;

    const group = contextGroup;
    contextGroup = [];
    items.push({
      key: `context:${group[0].key}`,
      kind: "context",
      tone: "neutral",
      title: "Reviewed related context",
      description: contextDescription(group.length),
      timestamp: timestampOf(group[0]),
      entries: group,
      isExpandable: true,
    });
  }

  function pushItem(item: AgentActivityItem): void {
    flushContextGroup();
    const previous = items.at(-1);
    if (
      previous &&
      isMergeableActivity(previous) &&
      isMergeableActivity(item) &&
      hasSameMergeGroup(previous, item)
    ) {
      previous.entries.push(...item.entries);
      applyMergedActivitySummary(previous);
      return;
    }
    items.push(item);
  }

  for (const entry of entries) {
    if (entry.type === "user-bubble") {
      pushItem({
        key: entry.key,
        kind: "user-message",
        tone: "discussion",
        title: "You",
        // The user's own words are the run's instruction — terminals
        // (fullAgentMessages) must never truncate them.
        description: agentMessageDescription(entry.text, opts),
        timestamp: entry.timestamp,
        entries: [entry],
        isExpandable: false,
      });
      continue;
    }

    if (entry.type === "agent-bubble") {
      pushItem({
        key: entry.key,
        kind: "agent-message",
        tone: "success",
        title: entry.authorName,
        description: agentMessageDescription(entry.text, opts),
        timestamp: entry.timestamp,
        entries: [entry],
        isExpandable: false,
      });
      continue;
    }

    if (entry.type === "log") {
      if (entry.entry.type === "thinking") continue;

      if (entry.entry.type === "error") {
        pushItem({
          key: entry.key,
          kind: "error",
          tone: "danger",
          title: "Run error",
          description: logDescription(entry.entry),
          timestamp: entry.entry.timestamp,
          entries: [entry],
          isExpandable: true,
        });
        continue;
      }

      if (entry.entry.type === "text") {
        pushItem({
          key: entry.key,
          kind: "agent-message",
          tone: "success",
          title: opts?.agentName ?? "Assistant",
          description: logDescription(entry.entry, opts),
          timestamp: entry.entry.timestamp,
          entries: [entry],
          isExpandable: false,
        });
      }
      continue;
    }

    const toolName = entry.call.toolName;

    if (isToolError(entry)) {
      pushItem({
        key: entry.key,
        kind: "error",
        tone: "danger",
        title: "Background step failed",
        description: "Open details for the error output.",
        timestamp: toolTimestamp(entry),
        entries: [entry],
        isExpandable: true,
      });
      continue;
    }

    if (toolName && CONTEXT_TOOLS.has(toolName)) {
      contextGroup.push(entry);
      continue;
    }

    const activity = toolName ? TOOL_ACTIVITY[toolName] : undefined;
    pushItem({
      key: entry.key,
      kind: activity?.kind ?? "background",
      tone: activity?.tone ?? "neutral",
      title: activity?.title ?? BACKGROUND_STEP_TITLE,
      timestamp: toolTimestamp(entry),
      entries: [entry],
      isExpandable: true,
    });
  }

  flushContextGroup();
  return items;
}
