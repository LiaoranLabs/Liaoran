import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { getAutoLiaoranCopy } from "./auto-liaoran-copy";

export interface AutoLiaoranResult {
  taskId: string;
  agentTaskId: string;
  liaoranId: string;
  liaoranName: string;
}

export function useAutoLiaoran() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AutoLiaoranResult>(`/tasks/${taskId}/ask-ai`, {
        source: "auto-create",
      }),
    onSuccess: (_data, taskId) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId }] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-collection"] });
    },
    onError: () => {
      // Capture shows the user-facing alert at the call site so the
      // task-saved context is clear.
    },
  });
}

export function useTaskDetailLiaoran() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AutoLiaoranResult>(`/tasks/${taskId}/ask-ai`, {
        source: "task-detail",
      }),
    onSuccess: (_data, taskId) => {
      qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId }] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-collection"] });
    },
  });
}

export function autoLiaoranFailedMessage() {
  return getAutoLiaoranCopy().failed;
}

export function autoLiaoranLabel() {
  return getAutoLiaoranCopy().badge;
}

export function autoLiaoranDetailAccessibilityLabel() {
  return getAutoLiaoranCopy().detailA11y;
}

export function autoLiaoranDetailFailedMessage() {
  return getAutoLiaoranCopy().detailFailed;
}
