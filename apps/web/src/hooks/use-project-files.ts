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
  opts?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ["project-files", projectId, dir],
    queryFn: () =>
      api.get<ListResponse>(
        `/projects/${projectId}/files?dir=${encodeURIComponent(dir)}`,
      ),
    enabled: !!projectId && (opts?.enabled ?? true),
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
    mutationFn: ({
      projectId,
      path,
      recursive,
    }: {
      projectId: string;
      path: string;
      /** Required when `path` is a directory. The server returns 400
       *  for a non-recursive delete of a non-empty dir. */
      recursive?: boolean;
    }) =>
      api.delete<{ ok: true }>(
        `/projects/${projectId}/file?path=${encodeURIComponent(path)}${
          recursive ? "&recursive=true" : ""
        }`,
      ),
    // The server WS broadcasts `workspace.files-changed` via the
    // user workspace's onChange hook, which `use-ws.ts` maps to the
    // matching project's `["project-files", projectId]` /
    // `["project-file", projectId]` keys via a slug→id lookup. The
    // local invalidate here is belt-and-suspenders for cases where
    // the WS broadcast races the mutation's settled callback.
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["project-files", vars.projectId] });
      qc.invalidateQueries({ queryKey: ["project-file", vars.projectId] });
    },
  });
}
