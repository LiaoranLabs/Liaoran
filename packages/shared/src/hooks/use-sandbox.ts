import { useMutation, useQuery, type QueryClient } from "@tanstack/react-query";
import {
  DEFAULT_SANDBOX_INSTANCE,
  SANDBOX_INSTANCES,
  SANDBOX_INSTANCE_TYPES,
  type SandboxInstanceType,
} from "../agent/sandbox-instances.ts";
import {
  canChangeSandboxPerformance,
  isSandboxJobPending,
  isSandboxUp,
  SANDBOX_API,
  SANDBOX_JOB_LIST_API,
  SANDBOX_STATUS_KEY,
  SANDBOX_STATUS_LABEL_KEYS,
  type SandboxJobOutput,
  type SandboxJobSummary,
  type SandboxRunState,
  type SandboxStartProgress,
  type SandboxStatus,
} from "../agent/sandbox-tools.ts";
import type { HttpClient } from "../http/types.ts";
import {
  formatTranslation,
  translate,
  type Locale,
  type TranslationKey,
} from "../locales/index.ts";

const ACTIVE_POLL_MS = 30_000;
const STOPPING_POLL_MS = 2000;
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
      refetchInterval: ({ state }) => {
        const status = state.data?.status;
        if (status === "stopping") return STOPPING_POLL_MS;
        return isSandboxUp(status) ? ACTIVE_POLL_MS : false;
      },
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
  const action = <T = void>(run: (input: T) => Promise<unknown>) => ({
    mutationFn: run,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: SANDBOX_STATUS_KEY }),
  });
  const setPerformance = useMutation(
    action((instanceType: SandboxInstanceType) =>
      api.post(`${SANDBOX_API}/performance`, { instanceType }),
    ),
    queryClient,
  );
  const stop = useMutation(action(() => api.post(`${SANDBOX_API}/stop`, {})), queryClient);
  const restart = useMutation(action(() => api.post(`${SANDBOX_API}/restart`, {})), queryClient);
  const purge = useMutation(action(() => api.delete(SANDBOX_API)), queryClient);
  return {
    setPerformance,
    stop,
    restart,
    purge,
    isBusy: setPerformance.isPending || stop.isPending || restart.isPending || purge.isPending,
  };
}

export type SandboxPerformanceMutation = ReturnType<typeof useSandboxActions>["setPerformance"];

export function sandboxStatusLabel(locale: Locale, status: SandboxStatus | undefined) {
  const label = translate(locale, SANDBOX_STATUS_LABEL_KEYS[status?.status ?? "none"]);
  return status?.status === "running" && status.activeInstanceType
    ? `${label} · ${translate(locale, `sandbox.instance.${status.activeInstanceType}.name`)}`
    : label;
}

export function sandboxPerformanceSettings(
  locale: Locale,
  status: SandboxStatus,
  canWrite: boolean,
  busy: boolean,
  save: SandboxPerformanceMutation,
) {
  const locked = !canWrite || !canChangeSandboxPerformance(status.status);
  const selected = !locked && save.isPending
    ? save.variables
    : status.activeInstanceType ?? status.instanceType;
  let hint: TranslationKey = "sandbox.performance.hint";
  if (!canWrite) hint = "spaces.readOnly";
  else if (status.status === "stopping") hint = "sandbox.performance.stopping";
  else if (locked) hint = "sandbox.performance.locked";
  const option = (value: SandboxInstanceType) => {
    const { vcpu, memoryGib, diskGb } = SANDBOX_INSTANCES[value];
    const activeDiskGb = value === status.activeInstanceType ? status.activeDiskGb : null;
    return {
      value,
      checked: value === selected,
      isDefault: value === DEFAULT_SANDBOX_INSTANCE,
      name: translate(locale, `sandbox.instance.${value}.name`),
      use: translate(locale, `sandbox.instance.${value}.use`),
      resources: [
        `${vcpu === 1 / 16 ? "1/16" : vcpu} vCPU`,
        formatTranslation(locale, "sandbox.performance.memory", {
          amount: memoryGib < 1 ? `${memoryGib * 1024} MiB` : `${memoryGib} GiB`,
        }),
        formatTranslation(locale, "sandbox.performance.disk", { amount: `${activeDiskGb ?? diskGb} GB` }),
      ],
    };
  };
  const current = option(selected);

  return {
    locked,
    disabled: locked || busy,
    failed: !locked && save.isError,
    hint: translate(locale, hint),
    summary: [current.name, ...current.resources].join(" · "),
    options: SANDBOX_INSTANCE_TYPES.map(option),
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
  if (!current || status === "stopped" || status === "running")
    queryClient.invalidateQueries({ queryKey: SANDBOX_STATUS_KEY });
}

export function refreshSandboxJobs(queryClient: QueryClient, tenantId: string) {
  return queryClient.invalidateQueries({ queryKey: sandboxJobsKey(tenantId) });
}
