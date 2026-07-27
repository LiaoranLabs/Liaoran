import {
  isAwaitingReviewTask,
  refreshLocalData,
  TaskSchema,
  useLocalDbSelector,
} from "@liaoran/shared";
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "@/api/client";
import { localFirstClient } from "@/lib/local-first";
import { useTaskOverridesStore } from "@/stores/task-overrides";

// Push-driven: agent events still invalidate Liaoran command surfaces.
// Review counts are local-db derived, so plain task updates do not need
// a server refetch.

export interface AckAgentReviewResult {
  ok: true;
  task?: unknown;
}

export async function applyAckAgentReviewResult(
  result: AckAgentReviewResult,
  queryClient: QueryClient,
): Promise<void> {
  const parsed = result.task ? TaskSchema.safeParse(result.task) : null;
  if (parsed?.success) {
    if (parsed.data.agentReviewedAt) {
      useTaskOverridesStore.getState().setPatch(parsed.data.id, {
        agentReviewedAt: parsed.data.agentReviewedAt,
      });
    }
    await refreshLocalData(localFirstClient);
  } else {
    await refreshLocalData(localFirstClient);
    void queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
  }
}

export function useAckAgentReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AckAgentReviewResult>(`/tasks/${taskId}/ack-review`, {}),
    onSuccess: (result) => applyAckAgentReviewResult(result, queryClient),
    // The route still broadcasts task.updated for other clients/tabs,
    // but the initiating client writes the HTTP response immediately
    // so review badges don't depend on websocket delivery timing.
  });
}

/**
 * Fires `ack-review` once when a view that "consumes" the task
 * mounts. Single-fires per taskId change via a ref so React Query
 * refetches (or StrictMode double-mounts in dev) don't re-ack the
 * same row. Use from the task detail dialog, the agent terminal,
 * the agent detail page's run panel — anywhere opening the view
 * counts as the user having seen the agent activity.
 *
 * Pass `null` / `undefined` while the parent's data is still
 * loading; the hook waits.
 */
export function useAutoAckTaskOnMount(taskId: string | null | undefined) {
  const ack = useAckAgentReview();
  const ackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!taskId) return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ack.mutate(taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);
}

export function useAgentReviewCount() {
  const data = useLocalDbSelector(
    (db) => db.listTasks().filter(isAwaitingReviewTask).length,
  );
  return { data, isLoading: false, isError: false };
}
