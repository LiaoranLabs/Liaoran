import type { LiaoranRun } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

interface StartReviewRunResponse {
  agentTaskId: string;
  liaoranId: string;
  liaoranName: string;
}

/**
 * Kicks off a gtd-review agent run. On success, callers typically open the
 * agent terminal for the returned agentTaskId. 409 surfaces as a normal
 * mutation error; the response body has the existing run id so the caller
 * can open that terminal instead. Note: that existing run id may belong
 * to a gtd-inbox run since single-flight is per-Liaoran-agent.
 */
export function useStartReviewRun() {
  const qc = useQueryClient();
  return useMutation<StartReviewRunResponse, Error, void>({
    mutationFn: () => api.post<StartReviewRunResponse>("/review/run", {}),
    onSuccess: () => {
      // The dashboard reads the user row (lastReviewedAt) and the
      // last-run row to flip into the running state.
      qc.invalidateQueries({ queryKey: ["users", "me"] });
      qc.invalidateQueries({ queryKey: ["review", "last-run"] });
    },
  });
}

/**
 * The latest gtd-review run (or null). Polls every 2s while the run is
 * pending/running so the dashboard's running-state bar stays live without
 * waiting on WS round-trips. Mirrors useLastInboxLiaoranRun's shape.
 */
export function useLastReviewRun() {
  return useQuery<LiaoranRun | null>({
    queryKey: ["review", "last-run"],
    queryFn: () => api.get<LiaoranRun | null>("/review/last-run"),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data && (data.status === "pending" || data.status === "running")) {
        return 2000;
      }
      return false;
    },
  });
}
