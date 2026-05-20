import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { ProjectFileEntry } from "./use-project-files";

// The entry shape mirrors @cloudflare/shell's Workspace.readDir,
// same as the project-scoped listing. Paths are shell-native — the
// user and the agent see the same names, so there's no displayName /
// displayPath resolver layer.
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

// Single-directory listing rooted at any absolute path. Cached per
// (dir) — refetch on workspace.files-changed (see use-ws.ts).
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
    // WS fan-out via workspace.files-changed handles cross-tab
    // invalidation; the local invalidate is for callers without a
    // WS subscriber and to close any race between the response and
    // the broadcast.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-files"] });
      qc.invalidateQueries({ queryKey: ["workspace-file"] });
    },
  });
}

// Multipart upload. `dir` is the target absolute directory; the server
// sanitizes the filename and writes into `<dir>/<safeName>`. Bypasses
// the shared `api` client because that helper hard-codes
// Content-Type: application/json and JSON.stringify's the body, both
// of which break multipart uploads.
export function useUploadWorkspaceFiles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      dir,
      files,
    }: {
      dir: string;
      files: File[];
    }): Promise<{ ok: true; written: Array<{ path: string; size: number }> }> => {
      const fd = new FormData();
      fd.append("dir", dir);
      for (const f of files) fd.append("files", f, f.name);
      const res = await fetch("/api/workspace/upload", {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      return res.json() as Promise<{
        ok: true;
        written: Array<{ path: string; size: number }>;
      }>;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-files"] });
      qc.invalidateQueries({ queryKey: ["workspace-file"] });
    },
  });
}

// Server-side glob over the user's whole workspace. Results are
// capped at GLOB_LIMIT in the route; `truncated` lets the UI warn.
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
