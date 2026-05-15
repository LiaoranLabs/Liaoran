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
 * Workspace binding at a point in the timeline — captured for each
 * `tool` entry so file-producing chips (write/edit) deep-link to the
 * workspace the tool actually wrote to, even when the agent flipped
 * `set_workspace` mid-turn.
 */
export interface WorkspaceBinding {
  projectId: string | null;
  projectName: string | null;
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
  | {
      type: "tool";
      key: string;
      call: AgentStepLog;
      result?: AgentStepLog;
      workspaceBinding: WorkspaceBinding;
    }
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
  /**
   * Workspace binding to seed the walk with — used as the binding for
   * any tool entries that appear *before* the first `set_workspace`
   * tool result in the message history. Typically the run's currently
   * effective binding from the server (post all mutations); fine as a
   * seed because the walk overwrites it as soon as it sees a
   * set_workspace result.
   */
  initialWorkspaceBinding: WorkspaceBinding;
}

/**
 * Parse a `set_workspace` tool result string into the next binding.
 * The tool returns one of:
 *   - `{ ok: true, bound: null, ... }` — cleared to scratch
 *   - `{ ok: true, bound: { id, name }, ... }` — bound to a project
 *   - `{ ok: false, error: ... }` — no-op
 * Returns `null` when the result didn't change the binding (error,
 * unparseable, or still streaming).
 */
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
  // Walk forward, mutating on each `set_workspace` result. Each `tool`
  // entry snapshots the binding *at the time the tool ran*, so a write
  // that follows `set_workspace(null)` mid-turn renders a scratch chip
  // even though the run's overall binding (detail.workspaceProjectId)
  // may have since reverted via the task.projectId fallback.
  let currentBinding: WorkspaceBinding = opts.initialWorkspaceBinding;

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

      entries.push({
        type: "tool",
        key: `tool:${baseKey}`,
        call,
        result,
        workspaceBinding: currentBinding,
      });
      step += 1;

      // Mutate the running binding *after* the entry is pushed, so a
      // set_workspace call is rendered with the binding it ran under
      // (the pre-call one), but subsequent tool entries see the new
      // binding the call established. Skip when the result hasn't
      // streamed yet or the tool errored — neither changes the bind.
      if (toolName === "set_workspace" && result?.result) {
        const next = parseSetWorkspaceResult(result.result);
        if (next) currentBinding = next;
      }
    }
  }

  return entries;
}
