import * as FileSystem from "expo-file-system/legacy";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { extractErrorMessage } from "@liaoran/shared";
import {
  workspaceUploadWirePath,
  type WorkspaceUploadConflict,
} from "@liaoran/shared/files/workspace-upload";
import {
  getSpaceHeaders,
  assertCurrentSpace,
  isCurrentSpace,
  canWriteSpace,
  useSpaceSnapshot,
} from "../stores/space-store";
import { tokens } from "../auth/tokens";
import { useSpaceApi } from "./space-api";
import { CLOUD_URL } from "./env";
import type { ProjectFileEntry } from "./use-project-files";

export type WorkspaceFileEntry = ProjectFileEntry;

export interface WorkspaceUploadAsset {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
  relativePath: string;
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

export interface WorkspaceFileShare {
  id: string;
  url: string;
  createdAt: string;
}

export interface WorkspaceFileShareStatus {
  path: string;
  share: WorkspaceFileShare | null;
}

export const workspaceFileShareKeyPrefix = ["workspace-file-share"] as const;

export const workspaceFileShareKey = (path: string) =>
  [...workspaceFileShareKeyPrefix, path] as const;

export function useWorkspaceFiles(dir: string) {
  const api = useSpaceApi();
  return useQuery({
    queryKey: ["workspace-files", dir],
    queryFn: () =>
      api.get<ListResponse>(`/workspace/files?dir=${encodeURIComponent(dir)}`),
  });
}

export function useWorkspaceFile(path: string | null) {
  const api = useSpaceApi();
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
  const api = useSpaceApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, recursive }: { path: string; recursive?: boolean }) =>
      api.delete<{ ok: true }>(
        `/workspace/file?path=${encodeURIComponent(path)}${
          recursive ? "&recursive=true" : ""
        }`,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-files"] });
      qc.invalidateQueries({ queryKey: ["workspace-file"] });
      qc.invalidateQueries({ queryKey: workspaceFileShareKeyPrefix });
    },
  });
}

export function useShareWorkspaceFile() {
  const api = useSpaceApi();
  const qc = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (path: string) =>
      api.post<WorkspaceFileShareStatus>("/workspace/file/share", { path }),
    onSuccess: (data, path) => {
      qc.setQueryData<WorkspaceFileShareStatus>(workspaceFileShareKey(path), {
        path,
        share: data.share,
      });
    },
  });
}

export function useWorkspaceFileShareStatus(path: string | null) {
  const api = useSpaceApi();
  return useQuery({
    queryKey: workspaceFileShareKey(path ?? ""),
    queryFn: () =>
      api.get<WorkspaceFileShareStatus>(
        `/workspace/file/share?path=${encodeURIComponent(path ?? "")}`,
      ),
    enabled: !!path,
    staleTime: 60_000,
  });
}

export function useStopSharingWorkspaceFile() {
  const api = useSpaceApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (path: string) =>
      api.delete<{ ok: true }>("/workspace/file/share", { path }),
    onSuccess: (_data, path) => {
      qc.setQueryData<WorkspaceFileShareStatus>(workspaceFileShareKey(path), {
        path,
        share: null,
      });
    },
  });
}

export function useUploadWorkspaceFiles() {
  const scope = useSpaceSnapshot();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      dir,
      files,
      conflict = "overwrite",
    }: {
      dir: string;
      files: WorkspaceUploadAsset[];
      conflict?: WorkspaceUploadConflict;
    }): Promise<{
      ok: true;
      written: Array<{ path: string; size: number }>;
      skipped: Array<{ path: string; reason: "exists" }>;
      conflict: WorkspaceUploadConflict;
    }> => {
      if (!canWriteSpace()) throw new Error("This space is read-only");
      const accessToken = await tokens.getAccessToken();
      if (!accessToken) throw new Error("Not signed in");

      assertCurrentSpace(scope);
      const written: Array<{ path: string; size: number }> = [];
      const skipped: Array<{ path: string; reason: "exists" }> = [];
      const base = dir.replace(/\/+$/, "");

      for (const file of files) {
        assertCurrentSpace(scope);
        const target = `${base}/${file.relativePath.replace(/^\/+/, "")}`;
        const res = await FileSystem.uploadAsync(
          `${CLOUD_URL}${workspaceUploadWirePath(target, conflict)}`,
          file.uri,
          {
            httpMethod: "PUT",
            uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
            headers: {
              Authorization: `Bearer ${accessToken}`,
              ...getSpaceHeaders(scope),
              Origin: "liaoran://",
              "Content-Type": file.mimeType || "application/octet-stream",
            },
          },
        );
        const data = parseUploadResponse(res.body);
        if (res.status < 200 || res.status >= 300) {
          throw new Error(extractErrorMessage(data, res.status));
        }
        if (data?.skipped) {
          skipped.push({ path: data.path ?? target, reason: "exists" });
        } else {
          written.push({
            path: data?.path ?? target,
            size: data?.size ?? file.size ?? 0,
          });
        }
      }
      return { ok: true, written, skipped, conflict };
    },
    onSuccess: (data, vars) => {
      if (!isCurrentSpace(scope)) return;
      qc.invalidateQueries({ queryKey: ["workspace-files", vars.dir] });
      qc.invalidateQueries({ queryKey: ["workspace-skills"] });
      if (data.written.length > 0) {
        qc.invalidateQueries({ queryKey: workspaceFileShareKeyPrefix });
      }
    },
  });
}

type UploadResponse = {
  path?: string;
  size?: number | null;
  skipped?: boolean;
  error?: string;
};

function parseUploadResponse(text: string): UploadResponse | null {
  try {
    return JSON.parse(text) as UploadResponse;
  } catch {
    return null;
  }
}
