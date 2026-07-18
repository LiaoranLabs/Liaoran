import { userBubbleDisplayText } from "./brief-display.ts";
import type { UIMessage } from "ai";
import { formatLocalTime } from "../util/date.ts";

/**
 * Platform-agnostic timeline derivation for the agent terminal.
 * Order is positional — never sorted by timestamp.
 */

export interface AgentStepLog {
  step: number;
  type: "text" | "tool_call" | "tool_result" | "error";
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}

/** Captured per `tool` entry so file-producing chips (write/edit)
 * deep-link to the workspace the tool actually wrote to — even when
 * the agent flipped `set_workspace` mid-turn. */
export interface WorkspaceBinding {
  projectId: string | null;
  projectName: string | null;
}

export type TimelineEntry =
  | { type: "user-bubble"; key: string; text: string; timestamp: string }
  | {
      type: "agent-bubble";
      key: string;
      text: string;
      timestamp: string;
      authorName: string;
    }
  | {
      type: "tool";
      key: string;
      call: AgentStepLog;
      result?: AgentStepLog;
      workspaceBinding: WorkspaceBinding;
    }
  | { type: "log"; key: string; entry: AgentStepLog };

const FILE_PRODUCING_TOOLS = new Set(["write", "edit"]);

export function extractProducedPath(call: AgentStepLog): string | null {
  if (!call.toolName || !FILE_PRODUCING_TOOLS.has(call.toolName)) return null;
  const p = call.args?.path;
  return typeof p === "string" && p.startsWith("/") ? p : null;
}

export function formatStepTimestamp(timestamp: string): string {
  const d = new Date(timestamp);
  return formatLocalTime(d, { seconds: true });
}

interface ToolPart {
  type: string;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  text?: string;
  toolName?: string;
}

function partToolName(part: ToolPart): string | null {
  if (part.type === "dynamic-tool") {
    return typeof part.toolName === "string" ? part.toolName : "(unknown)";
  }
  if (part.type.startsWith("tool-")) {
    return part.type.slice("tool-".length);
  }
  return null;
}

function asArgs(input: unknown): Record<string, unknown> {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return { value: input };
}

function asResultText(output: unknown): string {
  if (typeof output === "string") return output;
  if (output == null) return "";
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

/** Caller-supplied stamp cache so re-renders don't tick the displayed
 * clock forward on every chunk. Used only when the message hasn't
 * been persisted yet — once it has, metadata.createdAt wins. */
export type StampFn = (key: string) => string;

function messageCreatedAt(message: UIMessage): string | null {
  const meta = message.metadata;
  if (meta && typeof meta === "object" && "createdAt" in meta) {
    const ts = (meta as { createdAt?: unknown }).createdAt;
    if (typeof ts === "string") return ts;
  }
  return null;
}

export interface BuildTimelineOpts {
  agentName: string;
  /** `task_comment` calls targeting a different task are dropped. */
  taskId: string | null;
  /** Seed binding for tool entries that appear before the first
   * `set_workspace` result in the message history. */
  initialWorkspaceBinding: WorkspaceBinding;
}

function parseSetWorkspaceResult(resultText: string): WorkspaceBinding | null {
  if (!resultText || resultText.startsWith("ERROR:")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(resultText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as { ok?: unknown; bound?: unknown };
  if (obj.ok !== true) return null;
  if (obj.bound === null) {
    return { projectId: null, projectName: null };
  }
  if (obj.bound && typeof obj.bound === "object") {
    const bound = obj.bound as { id?: unknown; name?: unknown };
    if (typeof bound.id === "string") {
      return {
        projectId: bound.id,
        projectName: typeof bound.name === "string" ? bound.name : null,
      };
    }
  }
  return null;
}

export function buildTimeline(
  messages: UIMessage[],
  stamp: StampFn,
  opts: BuildTimelineOpts,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let step = 0;
  let currentBinding: WorkspaceBinding = opts.initialWorkspaceBinding;

  for (const message of messages) {
    const messageTs = messageCreatedAt(message);

    if (message.role === "user") {
      const text = (message.parts as ToolPart[])
        .filter((p) => p.type === "text")
        .map((p) => p.text ?? "")
        .join("\n")
        .trim();
      if (!text) continue;
      entries.push({
        type: "user-bubble",
        key: `user:${message.id}`,
        // Comment-triggered briefs display as just the user's comment.
        text: userBubbleDisplayText(text),
        timestamp: messageTs ?? stamp(`user:${message.id}`),
      });
      continue;
    }

    if (message.role !== "assistant") continue;

    let partIndex = 0;
    for (const rawPart of message.parts as ToolPart[]) {
      const baseKey = `${message.id}:${partIndex}`;
      partIndex += 1;

      if (rawPart.type === "text") {
        const text = rawPart.text ?? "";
        if (!text.trim()) continue;
        entries.push({
          type: "log",
          key: `log:${baseKey}:text`,
          entry: {
            step,
            type: "text",
            text,
            timestamp: messageTs ?? stamp(`${baseKey}:text`),
          },
        });
        step += 1;
        continue;
      }

      const toolName = partToolName(rawPart);
      if (!toolName) continue;

      const args = asArgs(rawPart.input);

      if (toolName === "task_comment") {
        const text = typeof args.text === "string" ? args.text.trim() : "";
        const targetTaskId =
          typeof args.taskId === "string" ? args.taskId : null;
        if (text && (!targetTaskId || targetTaskId === opts.taskId)) {
          entries.push({
            type: "agent-bubble",
            key: `bubble:${baseKey}`,
            text,
            timestamp: messageTs ?? stamp(`${baseKey}:call`),
            authorName: opts.agentName,
          });
        }
        step += 1;
        continue;
      }

      const call: AgentStepLog = {
        step,
        type: "tool_call",
        toolName,
        args,
        timestamp: messageTs ?? stamp(`${baseKey}:call`),
      };

      const hasOutput =
        rawPart.state === "output-available" || rawPart.output !== undefined;
      const hasError =
        rawPart.state === "output-error" ||
        (typeof rawPart.errorText === "string" && rawPart.errorText.length > 0);

      let result: AgentStepLog | undefined;
      if (hasOutput || hasError) {
        const resultText = hasError
          ? `ERROR: ${rawPart.errorText ?? "tool errored"}`
          : asResultText(rawPart.output);
        result = {
          step,
          type: "tool_result",
          toolName,
          result: resultText,
          timestamp: messageTs ?? stamp(`${baseKey}:result`),
        };
      }

      entries.push({
        type: "tool",
        key: `tool:${baseKey}`,
        call,
        result,
        workspaceBinding: currentBinding,
      });
      step += 1;

      // Mutate *after* push so the set_workspace row itself renders
      // with its pre-call binding while later tool rows see the new one.
      if (toolName === "set_workspace" && result?.result) {
        const next = parseSetWorkspaceResult(result.result);
        if (next) currentBinding = next;
      }
    }
  }

  return entries;
}
