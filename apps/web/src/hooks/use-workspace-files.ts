import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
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

export interface WorkspaceFileShareCacheRemoval {
  id?: string;
  path: string;
  includeDescendants?: boolean;
}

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
    onSuccess: (_data, vars) => {
      invalidateWorkspacePath(qc, vars.path, vars.recursive === true);
      removeWorkspaceFileSharesFromCache(qc, [
        {
          path: vars.path,
          includeDescendants: vars.recursive === true,
        },
      ]);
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

export function useWorkspaceFileShares(options: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: workspaceFileSharesKey,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api.get<WorkspaceFileSharePage>(workspaceFileSharesPageUrl(pageParam)),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options.enabled ?? true,
    staleTime: 60_000,
  });
}

export function revokeWorkspaceFileShare(input: {
  id?: string;
  path?: string;
}) {
  return api.delete<{ ok: true }>("/workspace/file/share", input);
}

function shareMatchesRemoval(
  share: WorkspaceFileShareListItem,
  removal: WorkspaceFileShareCacheRemoval,
): boolean {
  if (removal.id) return share.id === removal.id;
  if (share.path === removal.path) return true;
  if (!removal.includeDescendants) return false;
  const prefix = removal.path === "/" ? "/" : `${removal.path}/`;
  return share.path.startsWith(prefix);
}

export function removeWorkspaceFileSharesFromPages(
  data: InfiniteData<WorkspaceFileSharePage> | undefined,
  removals: readonly WorkspaceFileShareCacheRemoval[],
): InfiniteData<WorkspaceFileSharePage> | undefined {
  if (!data) return data;
  if (removals.length === 0) return data;
  let changed = false;
  const pages = data.pages.map((page) => {
    const shares = page.shares.filter((share) => {
      const remove = removals.some((removal) =>
        shareMatchesRemoval(share, removal),
      );
      if (remove) changed = true;
      return !remove;
    });
    return shares.length === page.shares.length ? page : { ...page, shares };
  });
  return changed ? { ...data, pages } : data;
}

export function removeWorkspaceFileSharesFromCache(
  qc: QueryClient,
  removals: readonly WorkspaceFileShareCacheRemoval[],
): void {
  qc.setQueryData<InfiniteData<WorkspaceFileSharePage>>(
    workspaceFileSharesKey,
    (data) => removeWorkspaceFileSharesFromPages(data, removals),
  );
}

export type StopSharingWorkspaceFileInput =
  | string
  | { id?: string; path: string };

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
      removeWorkspaceFileSharesFromCache(qc, [target]);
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
      const skipped: Array<{ path: string; reason: "exists" }> = [];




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
    onSuccess: (data, vars) => {
      qc.invalidateQueries({ queryKey: ["workspace-files", vars.dir] });
      if (data.written.length > 0) {
        for (const written of data.written) {
          qc.invalidateQueries({
            queryKey: workspaceFileShareKey(written.path),
          });
        }
        removeWorkspaceFileSharesFromCache(
          qc,
          data.written.map(({ path }) => ({ path })),
        );
      }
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
      invalidateWorkspacePath(qc, vars.src, true);
      invalidateWorkspacePath(qc, vars.dest, true);
      removeWorkspaceFileSharesFromCache(qc, [
        { path: vars.src, includeDescendants: true },
        { path: vars.dest, includeDescendants: true },
      ]);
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
