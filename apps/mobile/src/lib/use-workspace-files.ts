import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { ProjectFileEntry } from "./use-project-files";

export type WorkspaceFileEntry = ProjectFileEntry;

interface ListResponse {
  dir: string;
  entries: WorkspaceFileEntry[];
}

interface FileResponse {
  path: string;
  content: string | null;
  stat: WorkspaceFileEntry;
}

export function useWorkspaceFiles(dir: string) {
  return useQuery({
    queryKey: ["workspace-files", dir],
    queryFn: () =>
      api.get<ListResponse>(
        `/workspace/files?dir=${encodeURIComponent(dir)}`,
      ),
  });
}

export function useWorkspaceFile(path: string | null) {
  return useQuery({
    queryKey: ["workspace-file", path],
    queryFn: () =>
      api.get<FileResponse>(
        `/workspace/file?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!path,
  });
}

export function useDeleteWorkspaceFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      recursive,
    }: {
      path: string;
      recursive?: boolean;
    }) =>
      api.delete<{ ok: true }>(
        `/workspace/file?path=${encodeURIComponent(path)}${
          recursive ? "&recursive=true" : ""
        }`,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-files"] });
      qc.invalidateQueries({ queryKey: ["workspace-file"] });
    },
  });
}
