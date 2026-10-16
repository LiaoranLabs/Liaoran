import type { UIMessage } from "ai";
import { runHistoryContext, type RunHistoryContext } from "./run-view.ts";

export const AGENT_HISTORY_PAGE_SIZE = 50;
export const AGENT_HISTORY_PAGE_BYTES = 512 * 1024;

let historyVersion = 0;

export function nextHistoryVersion(): number {
  historyVersion = Math.max(Date.now() * 1000, historyVersion + 1);
  return historyVersion;
}

export interface AgentHistoryPage {
  source: "storage" | "snapshot";
  messages: UIMessage[];
  nextCursor: string | null;
  context: RunHistoryContext;
  version: number;
  reset?: boolean;
}

export function historyPageStart(
  rows: readonly { bytes: number }[],
  end: number,
): number {
  let start = end;
  let bytes = 0;
  while (start > 0 && end - start < AGENT_HISTORY_PAGE_SIZE) {
    const size = rows[start - 1].bytes;
    if (start < end && bytes + size > AGENT_HISTORY_PAGE_BYTES) break;
    bytes += size;
    start--;
  }
  return start;
}

export function messageHistoryContext(message: UIMessage | undefined) {
  return (message?.metadata as { terminalContext?: RunHistoryContext } | undefined)
    ?.terminalContext;
}

export function historyContextAt(
  messages: readonly UIMessage[],
  index = messages.length,
): RunHistoryContext {
  for (let start = Math.min(index, messages.length - 1); start >= 0; start--) {
    const context = messageHistoryContext(messages[start]);
    if (context) return runHistoryContext(messages.slice(start, index), context);
  }
  return runHistoryContext(messages.slice(0, index));
}

export function recentHistoryMessages(
  messages: readonly UIMessage[],
): UIMessage[] {
  const encoder = new TextEncoder();
  const recent = messages.slice(-AGENT_HISTORY_PAGE_SIZE);
  const rows = recent.map((message) => ({
    bytes: encoder.encode(JSON.stringify(message)).byteLength,
  }));
  return recent.slice(historyPageStart(rows, rows.length));
}

export function recentHistoryPage(
  messages: readonly UIMessage[],
): AgentHistoryPage {
  const recent = recentHistoryMessages(messages);
  const start = messages.length - recent.length;
  return {
    source: "snapshot",
    messages: recent,
    nextCursor: start > 0 ? messages[start].id : null,
    context: historyContextAt(messages, start),
    version: nextHistoryVersion(),
  };
}

export function mergeHistoryPage(
  current: AgentHistoryPage | undefined,
  recent: AgentHistoryPage,
): AgentHistoryPage {
  if (!current) return recent;
  const newest = recent.version >= current.version ? recent : current;
  if (recent.reset || recent.messages.length === 0) return newest;
  const positions = new Map(
    current.messages.map((message, index) => [message.id, index]),
  );
  const incomingIndex = recent.messages.findIndex((message) =>
    positions.has(message.id),
  );
  if (incomingIndex < 0) return newest;
  const currentIndex = positions.get(recent.messages[incomingIndex].id)!;
  let prefix = currentIndex >= incomingIndex ? current : recent;
  if (current.source !== recent.source) {
    prefix = current.source === "storage" ? current : recent;
  }
  const prefixEnd = prefix === current ? currentIndex : incomingIndex;
  const tailStart = newest === current ? currentIndex : incomingIndex;
  if (prefix === current && newest === current) return current;
  return {
    ...newest,
    source: prefix.source,
    messages: [
      ...prefix.messages.slice(0, prefixEnd),
      ...newest.messages.slice(tailStart),
    ],
    nextCursor: prefix.nextCursor,
    context: prefix.context,
  };
}

export function prependHistoryPage(
  current: AgentHistoryPage,
  earlier: AgentHistoryPage,
): AgentHistoryPage {
  if (earlier.reset) return mergeHistoryPage(current, earlier);
  const ids = new Set(current.messages.map((message) => message.id));
  return {
    ...earlier,
    version: current.version,
    messages: [
      ...earlier.messages.filter((message) => !ids.has(message.id)),
      ...current.messages,
    ],
  };
}

export function mergeLiveHistory(
  history: AgentHistoryPage | undefined,
  live: readonly UIMessage[],
  streaming = false,
  knownIds?: ReadonlySet<string>,
): UIMessage[] {
  if (!history) return [...live];
  if (live.length === 0) return history.messages;
  const updates = streaming
    ? new Map(live.map((message) => [message.id, message]))
    : null;
  const ids = new Set(history.messages.map((message) => message.id));
  return [
    ...(updates
      ? history.messages.map((message) => updates.get(message.id) ?? message)
      : history.messages),
    ...live.filter((message) =>
      !ids.has(message.id) && !knownIds?.has(message.id),
    ),
  ];
}

export function parseHistoryFrame(data: unknown): AgentHistoryPage | null {
  if (typeof data !== "string" || !data.includes('"cf_agent_chat_messages"')) {
    return null;
  }
  try {
    const frame = JSON.parse(data) as {
      type?: string;
      messages?: UIMessage[];
      history?: Omit<AgentHistoryPage, "messages">;
    };
    if (
      frame.type !== "cf_agent_chat_messages" ||
      !Array.isArray(frame.messages) ||
      !frame.history
    ) return null;
    return { ...frame.history, messages: frame.messages };
  } catch {
    return null;
  }
}
