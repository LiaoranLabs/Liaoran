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

// List a single directory inside the user's workspace. Routes through
// UserWorkspace via the agent-task workspace route (the agentTaskId is
// preserved in the URL for backward compat with existing callers but
// no longer scopes the listing — `dir` is an absolute path).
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
    // File events come through `workspace.files-changed` (handled in
    // use-ws.ts), which invalidates the agent-task-files / agent-task-file
    // query keys at top level. The local invalidate here is belt-and-
    // suspenders for callers that mutate but don't have a WS subscriber.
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
