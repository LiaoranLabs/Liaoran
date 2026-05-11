import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

export interface ProjectFileEntry {
  path: string;
  name: string;
  type: "file" | "directory" | "symlink";
  mimeType: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  target?: string;
}

interface ListResponse {
  dir: string;
  entries: ProjectFileEntry[];
}

interface FileResponse {
  path: string;
  content: string | null;
  stat: ProjectFileEntry;
}

// List a single directory inside the project's ProjectWorkspace DO.
// React Query caches per (projectId, dir); refetch with invalidate.
export function useProjectFiles(
  projectId: string | null | undefined,
  dir: string,
) {
  return useQuery({
    queryKey: ["project-files", projectId, dir],
    queryFn: () =>
      api.get<ListResponse>(
        `/projects/${projectId}/files?dir=${encodeURIComponent(dir)}`,
      ),
    enabled: !!projectId,
  });
}

export function useProjectFile(
  projectId: string | null | undefined,
  path: string | null,
) {
  return useQuery({
    queryKey: ["project-file", projectId, path],
    queryFn: () =>
      api.get<FileResponse>(
        `/projects/${projectId}/file?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!projectId && !!path,
  });
}

export function useDeleteProjectFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, path }: { projectId: string; path: string }) =>
      api.delete<{ ok: true }>(
        `/projects/${projectId}/file?path=${encodeURIComponent(path)}`,
      ),
    // The server WS broadcasts `project.files-changed` via the
    // workspace's onChange hook, which `use-ws.ts` already turns
    // into invalidations on `["project-files", projectId]` and
    // `["project-file", projectId]`. The local invalidate here is
    // belt-and-suspenders for cases where the WS broadcast races
    // the mutation's settled callback.
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["project-files", vars.projectId] });
      qc.invalidateQueries({ queryKey: ["project-file", vars.projectId] });
    },
  });
}
