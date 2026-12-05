import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import {
  isSandboxUp,
  SANDBOX_API,
  SANDBOX_STATUS_KEY,
  type SandboxRunState,
  type SandboxStatus,
} from "../agent/sandbox-tools.ts";
import type { HttpClient } from "../http/types.ts";

const ACTIVE_POLL_MS = 30_000;

export const sandboxStatusQuery = (api: Pick<HttpClient, "get">) => ({
  queryKey: SANDBOX_STATUS_KEY,
  queryFn: () => api.get<SandboxStatus>(SANDBOX_API),
});

export function useSandboxStatus({
  api,
  queryClient,
  enabled = true,
}: {
  api: Pick<HttpClient, "get">;
  queryClient: QueryClient;
  enabled?: boolean;
}) {
  return useQuery(
    {
      ...sandboxStatusQuery(api),
      enabled,
      refetchInterval: (query) =>
        isSandboxUp(query.state.data?.status) ||
        query.state.data?.status === "stopping"
          ? ACTIVE_POLL_MS
          : false,
    },
    queryClient,
  );
}

export function useSandboxActions({
  api,
  queryClient,
}: {
  api: Pick<HttpClient, "post" | "delete">;
  queryClient: QueryClient;
}) {
  const action = (run: () => Promise<unknown>) => ({
    mutationFn: run,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: SANDBOX_STATUS_KEY }),
  });
  return {
    stop: useMutation(
      action(() => api.post(`${SANDBOX_API}/stop`, {})),
      queryClient,
    ),
    restart: useMutation(
      action(() => api.post(`${SANDBOX_API}/restart`, {})),
      queryClient,
    ),
    purge: useMutation(
      action(() => api.delete(SANDBOX_API)),
      queryClient,
    ),
  };
}

export function applySandboxStatusEvent(
  queryClient: QueryClient,
  status: SandboxRunState,
) {
  const current = queryClient.getQueryData<SandboxStatus>(SANDBOX_STATUS_KEY);
  if (current && status !== "stopped")
    queryClient.setQueryData(SANDBOX_STATUS_KEY, { ...current, status });
  else queryClient.invalidateQueries({ queryKey: SANDBOX_STATUS_KEY });
}
