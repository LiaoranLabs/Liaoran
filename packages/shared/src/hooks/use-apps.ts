import {
  skipToken,
  useInfiniteQuery,
  useMutation,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  uniqueAppCategories,
  type AppAction,
  type AppDirectory,
  type AppIntegration,
  type AppPage,
} from "../agent/composio.ts";
import type { HttpClient } from "../http/types.ts";
import { onAppAuthorization } from "../util/app-authorization.ts";

type AppClient = {
  queryClient: QueryClient;
  userId: string | null;
  spaceId?: string | null;
};

type AppQuery = AppClient & {
  api: Pick<HttpClient, "get">;
  enabled?: boolean;
  search?: string;
};

const appsKey = (userId: string | null, spaceId?: string | null) =>
  ["apps", userId, spaceId ?? userId] as const;
const appPath = (slug: string) => `/ai/apps/${encodeURIComponent(slug)}`;

function useAppPages<T, Page extends AppPage<T> = AppPage<T>>(
  { api, queryClient, userId, spaceId, enabled = true, search = "" }: AppQuery,
  path: string | null,
  filters: Record<string, string> = {},
) {
  const term = search.trim();
  const [keyword, setKeyword] = useState(term);
  useEffect(() => {
    if (term === keyword) return;
    const timer = setTimeout(() => setKeyword(term), 250);
    return () => clearTimeout(timer);
  }, [term, keyword]);

  const scope = appsKey(userId, spaceId);
  const query = useInfiniteQuery<
    Page,
    Error,
    InfiniteData<Page>,
    QueryKey,
    string | null
  >(
    {
      queryKey: [...scope, path, filters, keyword],
      enabled: enabled && !!userId && !!path && term === keyword,
      placeholderData: (data, previous) =>
        previous &&
        scope.every((value, index) => previous.queryKey[index] === value) &&
        previous.queryKey[scope.length] === path
          ? data
          : undefined,
      initialPageParam: null,
      queryFn: path
        ? ({ pageParam, signal }) => {
            const params = new URLSearchParams(filters);
            if (keyword) params.set("search", keyword);
            if (pageParam) params.set("cursor", pageParam);
            const suffix = params.toString();
            return api.get<Page>(suffix ? `${path}?${suffix}` : path, signal);
          }
        : skipToken,
      getNextPageParam: (page) => page.nextCursor || undefined,
    },
    queryClient,
  );
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );
  return {
    ...query,
    items,
    isDebouncing: term !== keyword || query.isPlaceholderData,
  };
}

export function useApps({
  category,
  connected,
  ...options
}: AppQuery & { category?: string | null; connected?: boolean }) {
  const filters: Record<string, string> = {};
  if (category) filters.category = category;
  if (connected) filters.connected = "true";
  const query = useAppPages<AppIntegration, AppDirectory>(
    options,
    "/ai/apps",
    filters,
  );
  const first = query.data?.pages[0];
  const categories = useMemo(
    () => uniqueAppCategories(first?.categories ?? []),
    [first?.categories],
  );
  return {
    ...query,
    categories,
    configured: first?.configured ?? true,
  };
}

export function useAppActions({
  slug,
  ...options
}: AppQuery & { slug: string | null }) {
  return useAppPages<AppAction>(
    options,
    slug ? `${appPath(slug)}/actions` : null,
  );
}

export function useAppConnections({
  api,
  queryClient,
  userId,
  spaceId,
}: AppClient & { api: Pick<HttpClient, "post" | "delete"> }) {
  const [waiting, setWaiting] = useState(false);
  const refresh = useCallback(() => {
    setWaiting(false);
    return queryClient.invalidateQueries({
      queryKey: appsKey(userId, spaceId),
    });
  }, [queryClient, userId, spaceId]);

  useEffect(() => onAppAuthorization(refresh), [refresh]);
  useEffect(() => {
    if (!waiting || typeof document === "undefined") return;
    let returned = false;
    function onReturn() {
      if (document.hidden || returned) return;
      returned = true;
      void refresh();
    }
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [waiting, refresh]);
  const connect = useMutation(
    {
      retry: false,
      networkMode: "always",
      mutationFn: (slug: string) =>
        api.post<{ url: string }>(`${appPath(slug)}/connect`, {}),
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey: appsKey(userId, spaceId),
          refetchType: "none",
        }),
    },
    queryClient,
  );
  const disconnect = useMutation(
    {
      retry: false,
      networkMode: "always",
      mutationFn: ({ slug, accountId }: { slug: string; accountId: string }) =>
        api.delete<{ ok: true }>(
          `${appPath(slug)}/connections/${encodeURIComponent(accountId)}`,
        ),
      onSuccess: refresh,
    },
    queryClient,
  );
  return { connect, disconnect, refresh, waiting, setWaiting };
}
