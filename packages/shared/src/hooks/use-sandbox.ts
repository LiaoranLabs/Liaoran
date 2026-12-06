import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import {
  isSandboxJobPending,
  isSandboxUp,
  SANDBOX_API,
  SANDBOX_JOB_LIST_API,
  SANDBOX_STATUS_KEY,
  type SandboxJobOutput,
  type SandboxJobSummary,
  type SandboxRunState,
  type SandboxStartProgress,
  type SandboxStatus,
} from "../agent/sandbox-tools.ts";
import type { HttpClient } from "../http/types.ts";

const ACTIVE_POLL_MS = 30_000;
const JOB_POLL_MS = 5000;
const sandboxJobsKey = (tenantId: string | null) => ["sandbox-jobs", tenantId] as const;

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

export function useSandboxJobs({
  api,
  queryClient,
  tenantId,
  enabled,
  keepJobId,
}: {
  api: Pick<HttpClient, "get" | "post">;
  queryClient: QueryClient;
  tenantId: string | null;
  enabled: boolean;
  keepJobId: string | null;
}) {
  const queryKey = sandboxJobsKey(tenantId);
  const jobs = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.get<SandboxJobSummary[]>(SANDBOX_JOB_LIST_API, signal),
    enabled: enabled && tenantId !== null,
    select: (jobs) => jobs.filter((job) => isSandboxJobPending(job.status) || job.jobId === keepJobId),
    refetchInterval: ({ state }) => state.data?.some((job) => isSandboxJobPending(job.status))
      ? JOB_POLL_MS
      : ACTIVE_POLL_MS,
  }, queryClient);
  const stopJob = useMutation({
    mutationFn: (jobId: string) =>
      api.post<SandboxJobSummary>(`${SANDBOX_JOB_LIST_API}/${encodeURIComponent(jobId)}/stop`),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  }, queryClient);
  return { jobs, stopJob };
}

export function useSandboxJobOutput({
  api,
  queryClient,
  tenantId,
  jobId,
}: {
  api: Pick<HttpClient, "get">;
  queryClient: QueryClient;
  tenantId: string | null;
  jobId: string | null;
}) {
  return useQuery({
    queryKey: [...sandboxJobsKey(tenantId), "output", jobId],
    queryFn: ({ signal }) => api.get<SandboxJobOutput>(
      `${SANDBOX_JOB_LIST_API}/${encodeURIComponent(jobId ?? "")}`,
      signal,
    ),
    enabled: tenantId !== null && jobId !== null,
    refetchInterval: ({ state }) => isSandboxJobPending(state.data?.status) ? JOB_POLL_MS : false,
    gcTime: 0,
  }, queryClient);
}

export function applySandboxStatusEvent(
  queryClient: QueryClient,
  status: SandboxRunState,
  progress?: SandboxStartProgress,
) {
  const current = queryClient.getQueryData<SandboxStatus>(SANDBOX_STATUS_KEY);
  if (current && status !== "stopped")
    queryClient.setQueryData(SANDBOX_STATUS_KEY, { ...current, status, progress });
  else queryClient.invalidateQueries({ queryKey: SANDBOX_STATUS_KEY });
}

export function refreshSandboxJobs(queryClient: QueryClient, tenantId: string) {
  return queryClient.invalidateQueries({ queryKey: sandboxJobsKey(tenantId) });
}
