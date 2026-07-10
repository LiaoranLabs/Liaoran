import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { ApiError, extractErrorMessage } from "@liaoran/shared";
import { api } from "@/api/client";
import {
  getUploadRelativePath,
  workspaceUploadUrl,
  type WorkspaceUploadConflict,
} from "@/lib/workspace-upload";
import { dirOf, joinPath } from "@/lib/workspace-paths";
import type { ProjectFileEntry } from "./use-project-files";

export type WorkspaceFileEntry = ProjectFileEntry;

export interface WorkspaceGlobMatch {
  path: string;
}

interface ListResponse {
  dir: string;
  entries: WorkspaceFileEntry[];
}

interface FileResponse {
  path: string;
  content: string | null;
  stat: WorkspaceFileEntry;
}

interface GlobResponse {
  pattern: string;
  matches: WorkspaceGlobMatch[];
  truncated: boolean;
}

/** Invalidate the workspace-files entry for one directory + the
 *  matching workspace-file. WS fan-out via workspace.files-changed
 *  handles cross-tab; the local call closes the response-vs-broadcast
 *  race for the originating tab. */
function invalidateForPath(qc: QueryClient, path: string): void {
  qc.invalidateQueries({ queryKey: ["workspace-files", dirOf(path)] });
  qc.invalidateQueries({ queryKey: ["workspace-file", path] });
}

export function useWorkspaceFiles(dir: string, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["workspace-files", dir],
    queryFn: () =>
      api.get<ListResponse>(
        `/workspace/files?dir=${encodeURIComponent(dir)}`,
      ),
    enabled: opts?.enabled ?? true,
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
    onSuccess: (_data, vars) => invalidateForPath(qc, vars.path),
  });
}

// Bypasses the shared `api` client because that helper hard-codes
// Content-Type: application/json and JSON.stringify's the body, both
// of which break multipart uploads.
export function useUploadWorkspaceFiles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      dir,
      files,
      conflict = "overwrite",
    }: {
      dir: string;
      files: File[];
      conflict?: WorkspaceUploadConflict;
    }): Promise<{
      ok: true;
      written: Array<{ path: string; size: number }>;
      skipped: Array<{ path: string; reason: "exists" }>;
      conflict: WorkspaceUploadConflict;
    }> => {
      const written: Array<{ path: string; size: number }> = [];
      const skipped: Array<{ path: string; reason: "exists" }> = [];
      // One streaming PUT per file — the raw body flows straight through
      // the Worker into the workspace (never parseBody-buffered), so the
      // 100MB Worker-memory ceiling is gone. Serial keeps quota checks
      // and error reporting simple.
      for (const file of files) {
        const target = joinPath(dir, getUploadRelativePath(file));
        const res = await fetch(
          workspaceUploadUrl(target, conflict),
          {
            method: "PUT",
            credentials: "include",
            headers: {
              "Content-Type": file.type || "application/octet-stream",
            },
            body: file,
          },
        );
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new ApiError(
            extractErrorMessage(body, res.status),
            res.status,
            body,
          );
        }
        const data = (await res.json()) as {
          path: string;
          size?: number | null;
          skipped?: boolean;
        };
        if (data.skipped) {
          skipped.push({ path: data.path, reason: "exists" });
        } else {
          written.push({ path: data.path, size: data.size ?? file.size });
        }
      }
      return { ok: true, written, skipped, conflict };
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["workspace-files", vars.dir] });
    },
  });
}

export function useMkdirWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      recursive,
    }: {
      path: string;
      recursive?: boolean;
    }) =>
      api.post<{ ok: true; path: string }>("/workspace/mkdir", {
        path,
        recursive,
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["workspace-files", dirOf(vars.path)] });
    },
  });
}

export function useMvWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ src, dest }: { src: string; dest: string }) =>
      api.post<{ ok: true; src: string; dest: string; noop?: true }>(
        "/workspace/mv",
        { src, dest },
      ),
    onSuccess: (_data, vars) => {
      invalidateForPath(qc, vars.src);
      invalidateForPath(qc, vars.dest);
    },
  });
}

export function useWorkspaceGlob(pattern: string, opts?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["workspace-glob", pattern],
    queryFn: () =>
      api.get<GlobResponse>(
        `/workspace/glob?pattern=${encodeURIComponent(pattern)}`,
      ),
    enabled: (opts?.enabled ?? true) && pattern.length > 0,
  });
}
