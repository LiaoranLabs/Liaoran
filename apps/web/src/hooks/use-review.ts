import type { Clarify } from "@liaoran/shared";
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
    mutationFn: () => api.post<StartReviewRunResponse>("/review/process", {}),
    onSuccess: () => {
      // The dashboard reads the user row (lastReviewedAt) and the
      // last-run row to flip into the running state.
      qc.invalidateQueries({ queryKey: ["users", "me"] });
      qc.invalidateQueries({ queryKey: ["review", "last-run"] });
    },
  });
}

/**
 * The latest gtd-review Clarify (or null).
 * Push-driven: use-ws invalidates ["review"] on every agent. event.
 */
export function useLastReviewRun() {
  return useQuery<Clarify | null>({
    queryKey: ["review", "last-run"],
    queryFn: () => api.get<Clarify | null>("/review/last-clarify"),
  });
}
