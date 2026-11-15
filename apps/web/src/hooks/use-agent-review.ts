import { isSpaceReadOnly } from "@/lib/space-session";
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
  });
}

export function useAutoAckTaskOnMount(taskId: string | null | undefined) {
  const ack = useAckAgentReview();
  const ackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (isSpaceReadOnly()) return;
    if (!taskId) return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ack.mutate(taskId);
  }, [taskId]);
}

export function useAgentReviewCount() {
  const data = useLocalDbSelector(
    (db) => db.listTasks().filter(isAwaitingReviewTask).length,
  );
  return { data, isLoading: false, isError: false };
}
