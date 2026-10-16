import type { UIMessage } from "ai";
import type { Session } from "@cloudflare/think";
import type { Connection, ConnectionContext } from "agents";
import {
  historyPageStart,
  historyContextAt,
  messageHistoryContext,
  nextHistoryVersion,
  recentHistoryMessages,
  recentHistoryPage,
  type AgentHistoryPage,
} from "@liaoran/shared/agent/history";

export async function readTerminalHistory(
  session: Pick<Session, "getHistoryRowStats" | "getMessage">,
  cached: UIMessage[],
  before?: string,
): Promise<AgentHistoryPage> {
  const version = nextHistoryVersion();
  const rows = (await session.getHistoryRowStats()) ?? [];
  const cursor = before ? rows.findIndex((row) => row.id === before) : rows.length;
  const end = cursor < 0 ? rows.length : cursor;
  const start = historyPageStart(rows, end);
  const messages = (
    await Promise.all(
      rows.slice(start, end).map((row) => session.getMessage(row.id)),
    )
  ).filter((message) => message != null) as UIMessage[];
  let context = messageHistoryContext(messages[0]);
  if (!context) {
    const cachedStart = cached.findIndex(
      (message) => message.id === rows[start]?.id,
    );
    context =
      cachedStart >= 0 ? historyContextAt(cached, cachedStart) : { plan: [] };
  }
  return {
    source: "storage",
    messages,
    nextCursor: start > 0 ? rows[start].id : null,
    context,
    version,
    ...(cursor < 0 ? { reset: true } : {}),
  };
}

export function installTerminalHistory(host: {
  messages: UIMessage[];
  onRequest(request: Request): Response | Promise<Response>;
  onConnect(
    connection: Connection,
    context: ConnectionContext,
  ): void | Promise<void>;
}) {
  const onRequest = host.onRequest.bind(host);
  host.onRequest = async (request) => {
    if (new URL(request.url).pathname.endsWith("/get-messages")) {
      return Response.json(recentHistoryMessages(host.messages));
    }
    return onRequest(request);
  };
  const onConnect = host.onConnect.bind(host);
  host.onConnect = (connection, context) => {
    const send = connection.send.bind(connection);
    connection.send = (data) => send(terminalHistoryFrame(data, host.messages));
    return onConnect(connection, context);
  };
}

export function terminalHistoryFrame<
  T extends string | ArrayBuffer | ArrayBufferView,
>(
  data: T,
  snapshot?: readonly UIMessage[],
): T | string {
  if (typeof data !== "string" || !data.includes('"cf_agent_chat_messages"')) {
    return data;
  }
  if (
    snapshot &&
    data.startsWith('{"type":"cf_agent_chat_messages","messages":')
  ) {
    const { messages, ...history } = recentHistoryPage(snapshot);
    return JSON.stringify({ type: "cf_agent_chat_messages", history, messages });
  }
  let frame: {
    type?: string;
    messages?: UIMessage[];
    history?: Omit<AgentHistoryPage, "messages">;
  };
  try {
    frame = JSON.parse(data);
  } catch {
    return data;
  }
  if (
    frame.type !== "cf_agent_chat_messages" ||
    !Array.isArray(frame.messages) ||
    frame.history
  ) {
    return data;
  }
  const { messages, ...history } = recentHistoryPage(frame.messages);
  return JSON.stringify({ ...frame, history, messages });
}
