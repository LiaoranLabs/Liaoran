import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { CoachRun } from "@liaoran/shared";

export function useLastInboxCoachRun() {
  return useQuery<CoachRun | null>({
    queryKey: ["coach", "inbox-last"],
    queryFn: () => api.get<CoachRun | null>("/inbox/coach-runs"),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data && (data.status === "pending" || data.status === "running")) {
        return 2000;
      }
      return false;
    },
  });
}

export function useCoachRuns() {
  return useQuery<CoachRun[]>({
    queryKey: ["coach", "runs"],
    queryFn: () => api.get<CoachRun[]>("/coach-runs"),
    refetchInterval: (query) => {
      const data = query.state.data ?? [];
      if (data.some((r) => r.status === "pending" || r.status === "running")) {
        return 2000;
      }
      return false;
    },
  });
}

export function useCoachRun(runId: string | null | undefined) {
  return useQuery<CoachRun | null>({
    queryKey: ["coach", "run", runId ?? "none"],
    queryFn: async () => {
      if (!runId) return null;
      const list = await api.get<CoachRun[]>("/coach-runs");
      return list.find((r) => r.id === runId) ?? null;
    },
    enabled: !!runId,
  });
}

export function useDismissCoachRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) =>
      api.post<{ ok: true }>(`/coach-runs/${runId}/dismiss`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["coach"] });
    },
  });
}

export function useDismissAllCoachRuns() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<{ ok: true; count: number }>("/coach-runs/dismiss-all", {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["coach"] });
    },
  });
}

export function useAckCoachReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<{ ok: true }>(`/tasks/${taskId}/coach-review`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["coach"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useCoachReviewCount() {
  return useQuery<number>({
    queryKey: ["coach", "review-count"],
    queryFn: async () => {
      const res = await api.get<{ count: number }>("/coach-review/count");
      return res?.count ?? 0;
    },
    refetchInterval: 5000,
  });
}
