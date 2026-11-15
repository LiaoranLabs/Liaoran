import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { ApiError, extractErrorMessage } from "@liaoran/shared";
import { api, scopedHeaders } from "@/api/client";
import { assertSpaceWritable } from "@/lib/space-session";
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

export interface WorkspaceFileShare {
  id: string;
  url: string;
  createdAt: string;
}

export interface WorkspaceFileShareResponse {
  path: string;
  share: WorkspaceFileShare | null;
}

export interface WorkspaceFileShareListItem {
  id: string;
  path: string;
  fileSize: number;
  createdAt: string;
}

export interface WorkspaceFileSharePage {
  shares: WorkspaceFileShareListItem[];
  nextCursor: string | null;
}

export const workspaceFileSharesKey = ["workspace-file-shares"] as const;
const WORKSPACE_FILE_SHARES_PAGE_SIZE = 100;

export const workspaceFileShareKeyPrefix = ["workspace-file-share"] as const;

export const workspaceFileShareKey = (path: string) =>
  [...workspaceFileShareKeyPrefix, path] as const;

function invalidateWorkspacePath(
  qc: QueryClient,
  path: string,
  includeShareDescendants = false,
): void {
  qc.invalidateQueries({ queryKey: ["workspace-files", dirOf(path)] });
  qc.invalidateQueries({ queryKey: ["workspace-file", path] });
  qc.invalidateQueries({
    queryKey: includeShareDescendants
      ? workspaceFileShareKeyPrefix
      : workspaceFileShareKey(path),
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
    mutationFn: ({ path, recursive }: { path: string; recursive?: boolean }) =>
      api.delete<{ ok: true }>(
        `/workspace/file?path=${encodeURIComponent(path)}${
          recursive ? "&recursive=true" : ""
        }`,
      ),
    onSuccess: (_data, vars) => {
      invalidateWorkspacePath(qc, vars.path, vars.recursive === true);
      qc.invalidateQueries({ queryKey: workspaceFileSharesKey });
    },
  });
}

export function useShareWorkspaceFile() {
  const qc = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (path: string) =>
      api.post<WorkspaceFileShareResponse>("/workspace/file/share", { path }),
    onSuccess: (data, path) => {
      qc.setQueryData<WorkspaceFileShareResponse>(
        workspaceFileShareKey(path),
        data,
      );
      qc.invalidateQueries({ queryKey: workspaceFileSharesKey });
    },
  });
}

export function useWorkspaceFileShare(path: string | null) {
  return useQuery({
    queryKey: workspaceFileShareKey(path ?? ""),
    queryFn: () =>
      api.get<WorkspaceFileShareResponse>(
        `/workspace/file/share?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!path,
    staleTime: 60_000,
  });
}

export function workspaceFileSharesPageUrl(cursor = ""): string {
  const params = new URLSearchParams({
    limit: String(WORKSPACE_FILE_SHARES_PAGE_SIZE),
  });
  if (cursor) params.set("cursor", cursor);
  return `/workspace/file/shares?${params.toString()}`;
}

export async function fetchAllWorkspaceFileShares(
  fetchPage: (url: string) => Promise<WorkspaceFileSharePage> = (url) =>
    api.get<WorkspaceFileSharePage>(url),
): Promise<WorkspaceFileShareListItem[]> {
  const shares: WorkspaceFileShareListItem[] = [];
  const seenCursors = new Set<string>();
  let cursor = "";

  while (true) {
    if (seenCursors.has(cursor)) {
      throw new Error("Workspace file share pagination cursor repeated");
    }
    seenCursors.add(cursor);

    const page = await fetchPage(workspaceFileSharesPageUrl(cursor));
    shares.push(...page.shares);
    if (!page.nextCursor) return shares;
    cursor = page.nextCursor;
  }
}

export function useWorkspaceFileShares(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: workspaceFileSharesKey,
    queryFn: () => fetchAllWorkspaceFileShares(),
    enabled: options.enabled ?? true,
    staleTime: 0,
    refetchOnMount: "always",
  });
}

export function revokeWorkspaceFileShare(input: {
  id?: string;
  path?: string;
}) {
  return api.delete<{ ok: true }>("/workspace/file/share", input);
}

export type StopSharingWorkspaceFileInput =
  string | { id?: string; path: string };

export function useStopSharingWorkspaceFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StopSharingWorkspaceFileInput) =>
      revokeWorkspaceFileShare(
        typeof input === "string" ? { path: input } : input,
      ),
    onSuccess: (_data, input) => {
      const target = typeof input === "string" ? { path: input } : input;
      qc.setQueryData<WorkspaceFileShareResponse>(
        workspaceFileShareKey(target.path),
        {
          path: target.path,
          share: null,
        },
      );
      qc.invalidateQueries({ queryKey: workspaceFileSharesKey });
    },
  });
}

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
      assertSpaceWritable();
      const skipped: Array<{ path: string; reason: "exists" }> = [];

      for (const file of files) {
        const target = joinPath(dir, getUploadRelativePath(file));
        const res = await fetch(workspaceUploadUrl(target, conflict), {
          method: "PUT",
          credentials: "include",
          headers: {
            ...scopedHeaders(),
            "Content-Type": file.type || "application/octet-stream",
          },
          body: file,
        });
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
    onSuccess: (data, vars) => {
      qc.invalidateQueries({ queryKey: ["workspace-files", vars.dir] });
      if (data.written.length > 0) {
        for (const written of data.written) {
          qc.invalidateQueries({
            queryKey: workspaceFileShareKey(written.path),
          });
        }
        qc.invalidateQueries({ queryKey: workspaceFileSharesKey });
      }
    },
  });
}

export function useMkdirWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, recursive }: { path: string; recursive?: boolean }) =>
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
      invalidateWorkspacePath(qc, vars.src, true);
      invalidateWorkspacePath(qc, vars.dest, true);
      qc.invalidateQueries({ queryKey: workspaceFileSharesKey });
    },
  });
}

export function useWorkspaceGlob(
  pattern: string,
  opts?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ["workspace-glob", pattern],
    queryFn: () =>
      api.get<GlobResponse>(
        `/workspace/glob?pattern=${encodeURIComponent(pattern)}`,
      ),
    enabled: (opts?.enabled ?? true) && pattern.length > 0,
  });
}
