import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAgent } from "agents/react";
import { useCallback, useEffect, useMemo } from "react";
import {
  mergeHistoryPage,
  mergeLiveHistory,
  prependHistoryPage,
  parseHistoryFrame,
  recentHistoryMessages,
  type AgentHistoryPage,
} from "../agent/history.ts";
import type { HttpClient } from "../http/types.ts";
import { spaceRequestHeaders } from "../organizations.ts";

const INERT_AGENT_NAME = "__inert__";

const noopIdentityChange = () => {};

export interface AgentTaskChatAuth {
  token: string;

  host: string;

  protocol: "ws" | "wss";

  spaceId?: string;
}

export interface UseAgentTaskChatOptions {
  agentTaskId: string | null | undefined;

  auth?: AgentTaskChatAuth;
  api: Pick<HttpClient, "get">;
  cacheScope: string;

  spaceId?: string;
}

export function useAgentTaskChat({
  agentTaskId,
  auth,
  api,
  cacheScope,
  spaceId: selectedSpaceId,
}: UseAgentTaskChatOptions) {
  const spaceId = auth?.spaceId ?? selectedSpaceId;
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => [
      "agent-terminal-history",
      auth?.host ?? "same-origin",
      cacheScope,
      spaceId ?? "personal",
      agentTaskId,
    ],
    [auth?.host, cacheScope, spaceId, agentTaskId],
  );
  const knownIds = useMemo(
    () =>
      new Set(
        queryClient
          .getQueryData<AgentHistoryPage>(queryKey)
          ?.messages.map((message) => message.id),
      ),
    [queryClient, queryKey],
  );
  const history = useQuery({
    queryKey,
    enabled: !!agentTaskId,
    gcTime: 5 * 60_000,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const page = await api.get<AgentHistoryPage>(
        `/agents/tasks/${encodeURIComponent(agentTaskId!)}/messages`,
        signal,
      );
      return mergeHistoryPage(queryClient.getQueryData(queryKey), page);
    },
  });
  useEffect(() => {
    for (const message of history.data?.messages ?? [])
      knownIds.add(message.id);
  }, [history.data, knownIds]);
  const onMessage = useCallback(
    (event: MessageEvent) => {
      const page = parseHistoryFrame(event.data);
      if (!page) return;
      queryClient.setQueryData<AgentHistoryPage>(queryKey, (current) =>
        mergeHistoryPage(current, page),
      );
    },
    [queryClient, queryKey],
  );
  const protocol =
    auth?.protocol ??
    (typeof window !== "undefined" && window.location?.protocol === "https:"
      ? "wss"
      : "ws");

  const agent = useAgent({
    agent: "LiaoranTaskAgent",
    name: agentTaskId ?? INERT_AGENT_NAME,
    host: auth?.host,
    protocol,
    query: auth
      ? { token: auth.token, ...(spaceId ? { spaceId } : {}) }
      : spaceId
        ? { spaceId }
        : undefined,
    enabled: !!agentTaskId,
    onIdentityChange: noopIdentityChange,
    onMessage,
  });

  const headers = useMemo<Record<string, string> | undefined>(
    () =>
      auth || spaceId
        ? {
            ...spaceRequestHeaders(spaceId),
            ...(auth ? { Authorization: `Bearer ${auth.token}` } : {}),
          }
        : undefined,
    [auth?.token, spaceId],
  );
  const initialMessages = useMemo(
    () =>
      recentHistoryMessages(
        queryClient.getQueryData<AgentHistoryPage>(queryKey)?.messages ?? [],
      ),
    [queryClient, queryKey],
  );

  const chat = useAgentChat({
    agent,
    headers,
    getInitialMessages: null,
    messages: initialMessages,
    syncMessagesToServer: false,
    experimental_throttle: 100,
  });

  const earlier = useMutation({
    mutationFn: async () => {
      const current = queryClient.getQueryData<AgentHistoryPage>(queryKey);
      const cursor = current?.nextCursor;
      if (!cursor) return;
      const page = await api.get<AgentHistoryPage>(
        `/agents/tasks/${encodeURIComponent(agentTaskId!)}/messages?before=${encodeURIComponent(cursor)}`,
      );
      const latest = queryClient.getQueryData<AgentHistoryPage>(queryKey);
      if (latest?.nextCursor !== cursor) return;
      const merged = prependHistoryPage(latest, page);
      queryClient.setQueryData(queryKey, merged);
      if (page.reset && merged === page) chat.setMessages(page.messages);
      return merged;
    },
  });

  const messages = useMemo(
    () =>
      mergeLiveHistory(history.data, chat.messages, chat.isStreaming, knownIds),
    [history.data, chat.messages, chat.isStreaming, knownIds],
  );

  const readyState: number = agent?.readyState ?? -1;

  return {
    ...chat,
    messages,
    readyState,
    historyContext: history.data?.context,
    hasEarlier: !!history.data?.nextCursor,
    isLoadingHistory: !history.data && history.isFetching,
    isLoadingEarlier: earlier.isPending,
    historyError: earlier.error ?? (!history.data ? history.error : null),
    loadEarlier: earlier.mutateAsync,
    retryHistory: history.refetch,
  };
}
