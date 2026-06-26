import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WorkspaceUploadConflict } from "@liaoran/shared/files/workspace-upload";
import { tokens } from "../auth/tokens";
import { api } from "../api/client";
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

export function useUploadWorkspaceFiles() {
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
      const accessToken = await tokens.getAccessToken();
      if (!accessToken) throw new Error("Not signed in");

      const form = new FormData();
      form.append("dir", dir);
      form.append(
        "manifest",
        JSON.stringify({
          conflict,
          files: files.map((file, index) => ({
            id: `f${index}`,
            relativePath: file.relativePath,
          })),
        }),
      );
      files.forEach((file, index) => {
        form.append(`file:f${index}`, {
          uri: file.uri,
          name: file.name || "file",
          type: file.mimeType || "application/octet-stream",
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      });

      const res = await fetch(`${CLOUD_URL}/api/workspace/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Origin: "liaoran://",
        },
        body: form,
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
        skipped: Array<{ path: string; reason: "exists" }>;
        conflict: WorkspaceUploadConflict;
      }>;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["workspace-files", vars.dir] });
      qc.invalidateQueries({ queryKey: ["workspace-skills"] });
    },
  });
}
