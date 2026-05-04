import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { LiaoranRun } from "@liaoran/shared";

export function useLastInboxLiaoranRun() {
  return useQuery<LiaoranRun | null>({
    queryKey: ["liaoran", "inbox-last"],
    queryFn: () => api.get<LiaoranRun | null>("/inbox/liaoran-runs"),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data && (data.status === "pending" || data.status === "running")) {
        return 2000;
      }
      return false;
    },
  });
}

export function useLiaoranRuns() {
  return useQuery<LiaoranRun[]>({
    queryKey: ["liaoran", "runs"],
    queryFn: () => api.get<LiaoranRun[]>("/liaoran-runs"),
    refetchInterval: (query) => {
      const data = query.state.data ?? [];
      if (data.some((r) => r.status === "pending" || r.status === "running")) {
        return 2000;
      }
      return false;
    },
  });
}

export function useLiaoranRun(runId: string | null | undefined) {
  return useQuery<LiaoranRun | null>({
    queryKey: ["liaoran", "run", runId ?? "none"],
    queryFn: async () => {
      if (!runId) return null;
      const list = await api.get<LiaoranRun[]>("/liaoran-runs");
      return list.find((r) => r.id === runId) ?? null;
    },
    enabled: !!runId,
  });
}

export function useDismissLiaoranRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      api.post<{ ok: true }>(`/liaoran-runs/${runId}/dismiss`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["liaoran"] });
    },
  });
}

export function useDismissAllLiaoranRuns() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{ ok: true; count: number }>("/liaoran-runs/dismiss-all", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["liaoran"] });
    },
  });
}

export function useAckLiaoranReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<{ ok: true }>(`/tasks/${taskId}/ack-review`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["liaoran"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      // Filter pages query under ["tasks-query"]; that prefix doesn't
      // match ["tasks"] so it has to be invalidated explicitly.
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

export function useLiaoranReviewCount() {
  return useQuery<number>({
    queryKey: ["liaoran", "review-count"],
    queryFn: async () => {
      const res = await api.get<{ count: number }>("/to-review/count");
      return res?.count ?? 0;
    },
    refetchInterval: 5000,
  });
}
