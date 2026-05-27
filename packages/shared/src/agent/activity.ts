import type { AgentStepLog, TimelineEntry } from "./timeline.ts";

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

function isToolError(
  entry: Extract<AgentActivitySourceEntry, { type: "tool" }>,
): boolean {
  return (
    entry.call.type === "error" ||
    entry.result?.type === "error" ||
    isErrorText(entry.result?.result)
  );
}

function logDescription(entry: AgentStepLog | ThinkingLogEntry["entry"]): string {
  return compactText(entry.text ?? entry.result ?? "");
}

function contextDescription(count: number): string {
  return count === 1 ? "Checked 1 source." : `Checked ${count} sources.`;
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
    items.push(item);
  }

  for (const entry of entries) {
    if (entry.type === "user-bubble") {
      pushItem({
        key: entry.key,
        kind: "user-message",
        tone: "discussion",
        title: "You",
        description: compactText(entry.text),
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
        description: compactText(entry.text),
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
          description: logDescription(entry.entry),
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
      title: activity?.title ?? "Ran a background step",
      timestamp: toolTimestamp(entry),
      entries: [entry],
      isExpandable: true,
    });
  }

  flushContextGroup();
  return items;
}
