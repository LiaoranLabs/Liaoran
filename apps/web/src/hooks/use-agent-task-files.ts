import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { ProjectFileEntry } from "./use-project-files";

interface ListResponse {
  dir: string;
  entries: ProjectFileEntry[];
}

interface FileResponse {
  path: string;
  content: string | null;
  stat: ProjectFileEntry;
}

// List a single directory inside this agent_task's workspace. Routes
// through the LiaoranTaskAgent DO, which follows whichever target it's
// currently bound to (per-task scratch by default; the bound project
// workspace once `set_workspace` runs).
export function useAgentTaskFiles(
  agentTaskId: string | null | undefined,
  dir: string,
) {
  return useQuery({
    queryKey: ["agent-task-files", agentTaskId, dir],
    queryFn: () =>
      api.get<ListResponse>(
        `/agents/tasks/${agentTaskId}/workspace/files?dir=${encodeURIComponent(dir)}`,
      ),
    enabled: !!agentTaskId,
  });
}

export function useAgentTaskFile(
  agentTaskId: string | null | undefined,
  path: string | null,
) {
  return useQuery({
    queryKey: ["agent-task-file", agentTaskId, path],
    queryFn: () =>
      api.get<FileResponse>(
        `/agents/tasks/${agentTaskId}/workspace/file?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!agentTaskId && !!path,
  });
}

export function useDeleteAgentTaskFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentTaskId,
      path,
    }: {
      agentTaskId: string;
      path: string;
    }) =>
      api.delete<{ ok: true }>(
        `/agents/tasks/${agentTaskId}/workspace/file?path=${encodeURIComponent(path)}`,
      ),
    // For project-bound runs the WS broadcast is `project.files-changed`
    // (handled in use-ws.ts), so we don't know which key to bump from
    // this site — the WS handler covers it. For scratch the DO emits
    // `agent-task.files-changed`. The local invalidate covers both
    // cache shapes belt-and-suspenders.
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({
        queryKey: ["agent-task-files", vars.agentTaskId],
      });
      qc.invalidateQueries({
        queryKey: ["agent-task-file", vars.agentTaskId],
      });
    },
  });
}
