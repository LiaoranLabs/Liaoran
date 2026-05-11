import type { UIMessage } from "ai";

/**
 * Single line in the terminal feed. The legacy run-driver streamed these
 * over WebSocket; today they're derived from a Think `UIMessage[]` via
 * `buildTimeline`. The shape is preserved so the existing tool/log block
 * renderers don't need to know the source changed.
 */
export interface AgentStepLog {
  step: number;
  type: string;
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}

/**
 * One row in the terminal timeline. Order is the order produced by
 * `/get-messages` — we never re-sort by timestamp.
 */
export type TimelineEntry =
  | { type: "user-bubble"; key: string; text: string; timestamp: string }
  | {
      type: "agent-bubble";
      key: string;
      text: string;
      timestamp: string;
      authorName: string;
    }
  | { type: "tool"; key: string; call: AgentStepLog; result?: AgentStepLog }
  | { type: "log"; key: string; entry: AgentStepLog };

export function isNearBottom(element: HTMLDivElement, threshold = 50): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

// Tool names whose `path` arg points at a file saved into the
// agent's current workspace. Used by ToolCallBlock to render a
// deep-link chip on file-producing tool calls.
const FILE_PRODUCING_TOOLS = new Set(["write", "edit"]);

export function extractProducedPath(call: AgentStepLog): string | null {
  if (!call.toolName || !FILE_PRODUCING_TOOLS.has(call.toolName)) return null;
  const p = call.args?.path;
  return typeof p === "string" && p.startsWith("/") ? p : null;
}

export function formatStepTimestamp(timestamp: string): string {
  const d = new Date(timestamp);
  return d.toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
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

/**
 * Resolves a stable timestamp for a given key. The terminal feed lifts
 * one of these out of a useRef so the same key always returns the same
 * ISO timestamp across re-renders — `buildTimeline` is a pure recompute
 * that fires on every streaming chunk, and without a stable cache it'd
 * stamp every entry with the latest `Date.now()` each time, making the
 * displayed clock tick forward in lockstep with the stream.
 *
 * Used as a fallback when a message hasn't been persisted yet (i.e.
 * still streaming, server hasn't written `metadata.createdAt`).
 */
export type StampFn = (key: string) => string;

/**
 * Pull `createdAt` out of a UIMessage's metadata if the server set it.
 * LiaoranTaskAgent's /get-messages override injects this from the
 * Session's sqlite-backed history. In-flight messages from the live
 * stream may not have it yet, in which case the caller falls back to
 * the local stamp cache.
 */
function messageCreatedAt(message: UIMessage): string | null {
  const meta = message.metadata;
  if (meta && typeof meta === "object" && "createdAt" in meta) {
    const ts = (meta as { createdAt?: unknown }).createdAt;
    if (typeof ts === "string") return ts;
  }
  return null;
}

interface BuildTimelineOpts {
  /** Display name for the agent — used as `authorName` on agent bubbles. */
  agentName: string;
  /**
   * Current task id. `task_comment` calls targeted at a different task
   * are dropped; calls with no `taskId` arg are included.
   */
  taskId: string | null;
}

/**
 * Walk `messages` in array order — the same order `/get-messages`
 * returned them — and emit one `TimelineEntry` per renderable feature.
 *
 * - User messages → one `user-bubble` per message (text parts joined).
 * - Assistant `text` parts → `log` entries.
 * - `task_comment` tool calls → `agent-bubble` at the call's position.
 *   These are the agent's voice in the task UI; rendering as a bubble
 *   instead of a tool block keeps the conversation inline.
 * - Any other tool part → paired `tool` entry (call + optional result
 *   when the part has output / error available).
 *
 * Step counter is monotonic across the whole array, mirroring how the
 * legacy run-driver numbered steps. No timestamp sort happens — order
 * is purely positional.
 */
export function buildTimeline(
  messages: UIMessage[],
  stamp: StampFn,
  opts: BuildTimelineOpts,
): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let step = 0;

  for (const message of messages) {
    // Once the message lands in the Session's sqlite history, its
    // createdAt covers every part inside it (Think persists per-message,
    // not per-part). We use it as the floor for all parts and only fall
    // back to the local stamp cache while the message is still in flight.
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
        text,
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
        // Filter on the trimmed version so whitespace-only parts
        // (Think tends to emit a `"\n"` or `"  "` between tool
        // calls — `state: "done", text: "\n"`) don't render as
        // empty yellow rows in the terminal. Display the original
        // text so intentional indentation/leading whitespace in
        // real content survives.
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
          // Falls back to its own stamp key (separate from `call`) so the
          // gap between call and result is visible in the rendered times
          // while streaming. Once the message persists, both share the
          // message's createdAt — Think records per-message, not per-part.
          timestamp: messageTs ?? stamp(`${baseKey}:result`),
        };
      }

      entries.push({ type: "tool", key: `tool:${baseKey}`, call, result });
      step += 1;
    }
  }

  return entries;
}
