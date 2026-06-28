import { refreshLocalData } from "@liaoran/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { localFirstClient } from "./local-first";

export interface AutoLiaoranResult {
  taskId: string;
  agentTaskId: string;
  liaoranId: string;
  liaoranName: string;
}

type TaskDetailLiaoranVars =
  | string
  | {
      taskId: string;
      triggerCommentId?: string;
    };

function getTaskDetailLiaoranTaskId(vars: TaskDetailLiaoranVars): string {
  return typeof vars === "string" ? vars : vars.taskId;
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
      void refreshLocalData(localFirstClient);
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
    mutationFn: (vars: TaskDetailLiaoranVars) => {
      const taskId = getTaskDetailLiaoranTaskId(vars);
      const triggerCommentId =
        typeof vars === "string" ? undefined : vars.triggerCommentId;
      return api.post<AutoLiaoranResult>(`/tasks/${taskId}/ask-ai`, {
        source: "task-detail",
        ...(triggerCommentId ? { triggerCommentId } : {}),
      });
    },
    onSuccess: (_data, vars) => {
      const taskId = getTaskDetailLiaoranTaskId(vars);
      qc.invalidateQueries({ queryKey: ["agent-tasks", { taskId }] });
      qc.invalidateQueries({ queryKey: ["agent-tasks"] });
      void refreshLocalData(localFirstClient);
    },
  });
}
