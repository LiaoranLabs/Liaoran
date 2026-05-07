import type { UIMessage } from "ai";

/**
 * Single line in the terminal feed. The legacy run-driver streamed these
 * over WebSocket; today they're derived from a Think `UIMessage[]` via
 * `messagesToLogs`. The shape is preserved so the existing tool/log block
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

export type FeedEntry =
  | { type: "tool"; call: AgentStepLog; result?: AgentStepLog }
  | { type: "log"; entry: AgentStepLog };

function getLogKey(entry: AgentStepLog): string {
  return `${entry.step}:${entry.type}`;
}

function getTypeRank(entry: AgentStepLog): number {
  switch (entry.type) {
    case "tool_call":
      return 0;
    case "thinking":
      return 1;
    case "text":
      return 2;
    case "error":
      return 3;
    case "tool_result":
      return 4;
    default:
      return 5;
  }
}

function mergeLogs(stored: AgentStepLog[], live: AgentStepLog[]): AgentStepLog[] {
  const merged = new Map<string, AgentStepLog>();
  for (const entry of stored) merged.set(getLogKey(entry), entry);
  for (const entry of live) merged.set(getLogKey(entry), entry);
  return [...merged.values()].sort((a, b) => {
    const t = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    if (t !== 0) return t;
    const stepDiff = a.step - b.step;
    if (stepDiff !== 0) return stepDiff;
    return getTypeRank(a) - getTypeRank(b);
  });
}

export function buildFeedEntries(
  stored: AgentStepLog[] = [],
  live: AgentStepLog[] = [],
): FeedEntry[] {
  const logs = mergeLogs(stored, live);
  const result: FeedEntry[] = [];
  const toolIndexByStep = new Map<number, number>();

  for (const entry of logs) {
    if (entry.type === "tool_call") {
      toolIndexByStep.set(entry.step, result.length);
      result.push({ type: "tool", call: entry });
    } else if (entry.type === "tool_result") {
      const idx = toolIndexByStep.get(entry.step);
      if (idx !== undefined) {
        const existing = result[idx];
        if (existing.type === "tool") {
          result[idx] = { type: "tool", call: existing.call, result: entry };
        }
        toolIndexByStep.delete(entry.step);
      }
    } else {
      result.push({ type: "log", entry });
    }
  }

  return result;
}

export function isNearBottom(element: HTMLDivElement, threshold = 50): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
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

export interface UserMessageBubble {
  id: string;
  text: string;
  timestamp: string;
}

/**
 * Resolves a stable timestamp for a given key. The terminal feed lifts
 * one of these out of a useRef so the same key always returns the same
 * ISO timestamp across re-renders — `messagesToLogs` and friends are
 * pure recomputes that fire on every streaming chunk, and without a
 * stable cache they'd stamp every entry with the latest `Date.now()`
 * each time, making the displayed clock tick forward in lockstep with
 * the stream.
 */
export type StampFn = (key: string) => string;

/**
 * Pull `createdAt` out of a UIMessage's metadata if the server set it.
 * LiaoranTaskAgent's /get-messages override injects this from the
 * Session's sqlite-backed history; in-flight messages from the live
 * stream may not have it yet, in which case we fall back to the local
 * stamp cache.
 */
function messageCreatedAt(message: UIMessage): string | null {
  const meta = message.metadata;
  if (meta && typeof meta === "object" && "createdAt" in meta) {
    const ts = (meta as { createdAt?: unknown }).createdAt;
    if (typeof ts === "string") return ts;
  }
  return null;
}

/**
 * Pull user-authored text out of the Think session for rendering as
 * chat bubbles in the terminal feed. Each user message becomes one
 * bubble (concatenating its text parts).
 */
export function messagesToUserBubbles(
  messages: UIMessage[],
  stamp: StampFn,
): UserMessageBubble[] {
  const bubbles: UserMessageBubble[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    const text = (message.parts as ToolPart[])
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join("\n")
      .trim();
    if (!text) continue;
    bubbles.push({
      id: message.id,
      text,
      timestamp: messageCreatedAt(message) ?? stamp(`user:${message.id}`),
    });
  }
  return bubbles;
}

/**
 * Flatten a Think `UIMessage[]` stream into the terminal's existing
 * `AgentStepLog[]` shape so the Tool/Log block renderers don't need to
 * know about UIMessage parts.
 *
 * - Assistant `text` parts → `{ type: "text", text }` log entries
 * - Tool parts (`tool-foo`, `dynamic-tool`) → paired `tool_call` +
 *   `tool_result` entries when output is available, or just the `call`
 *   while still streaming
 * - User parts are extracted separately via `messagesToUserBubbles`.
 * - Step counter is monotonic across the whole message array, mirroring
 *   how the legacy run-driver numbered steps
 */
export function messagesToLogs(
  messages: UIMessage[],
  stamp: StampFn,
): AgentStepLog[] {
  const logs: AgentStepLog[] = [];
  let step = 0;

  for (const message of messages) {
    if (message.role === "user") continue;
    // The server-side createdAt is per-message; we use it as the floor
    // for every part inside that message. Tool result + assistant text
    // produced inside the same model turn share that timestamp, which
    // matches what Think persists.
    const messageTs = messageCreatedAt(message);
    let partIndex = 0;
    for (const rawPart of message.parts as ToolPart[]) {
      const baseKey = `${message.id}:${partIndex}`;
      partIndex += 1;

      if (rawPart.type === "text" && message.role === "assistant") {
        const text = rawPart.text ?? "";
        if (!text) continue;
        logs.push({
          step,
          type: "text",
          text,
          timestamp: messageTs ?? stamp(`${baseKey}:text`),
        });
        step += 1;
        continue;
      }

      const toolName = partToolName(rawPart);
      if (!toolName) continue;

      logs.push({
        step,
        type: "tool_call",
        toolName,
        args: asArgs(rawPart.input),
        timestamp: messageTs ?? stamp(`${baseKey}:call`),
      });

      const hasOutput =
        rawPart.state === "output-available" || rawPart.output !== undefined;
      const hasError =
        rawPart.state === "output-error" ||
        (typeof rawPart.errorText === "string" && rawPart.errorText.length > 0);

      if (hasOutput || hasError) {
        const result = hasError
          ? `ERROR: ${rawPart.errorText ?? "tool errored"}`
          : asResultText(rawPart.output);
        logs.push({
          step,
          type: "tool_result",
          toolName,
          result,
          // The result arrives in a separate chunk than the call — stamp
          // it under its own key so the gap between call and result is
          // visible in the rendered times.
          timestamp: messageTs ?? stamp(`${baseKey}:result`),
        });
      }
      step += 1;
    }
  }

  return logs;
}
