import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "@/api/client";

/** A workbench is reachable from a task run (agentTaskId), the
 * management page (sandboxKey), or a project's sandbox entry
 * (projectId — provisions on first touch) — same operations. */
export type SandboxTarget =
  | { agentTaskId: string }
  | { sandboxKey: string }
  | { projectId: string };

export function sandboxApiBase(target: SandboxTarget): string {
  if ("agentTaskId" in target) return `/sandbox/${target.agentTaskId}`;
  if ("sandboxKey" in target)
    return `/sandbox/by-key/${encodeURIComponent(target.sandboxKey)}`;
  return `/sandbox/by-project/${encodeURIComponent(target.projectId)}`;
}

export interface SandboxStatus {
  exists: boolean;
  /** Probed container liveness — running means the container is
   * actually up right now; stopped covers manual stop, auto-sleep,
   * and GC alike (opening terminal/files revives either way). */
  status: "none" | "running" | "stopped";
  hasSnapshot: boolean;
  lastUsedAt: string | null;
}

export interface SandboxFileMetadata {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: string;
}

export interface SandboxListEntry {
  sandboxKey: string;
  projectId: string;
  status: "running" | "stopped";
  hasSnapshot: boolean;
  createdAt: string;
  lastUsedAt: string;
}

/** The one status→badge mapping, shared by every sandbox surface. */
export function sandboxStatusChip(
  status: SandboxStatus["status"],
  t: (
    key:
      | "sandbox.panel.statusNone"
      | "sandbox.panel.statusStopped"
      | "sandbox.panel.statusRunning",
  ) => string,
): { label: string; tone: "default" | "secondary" } {
  switch (status) {
    case "none":
      return { label: t("sandbox.panel.statusNone"), tone: "secondary" };
    case "stopped":
      return { label: t("sandbox.panel.statusStopped"), tone: "secondary" };
    default:
      return { label: t("sandbox.panel.statusRunning"), tone: "default" };
  }
}

/** Workbench display name: the bound project's name. */
export function sandboxDisplayName(
  projectId: string,
  projects: ReadonlyArray<{ id: string; name: string }>,
): string {
  return projects.find((p) => p.id === projectId)?.name ?? projectId;
}

/**
 * Lazy directory listings for a set of expanded container dirs.
 * `id` is the caller's node id (tree key); `base`/`path` address the
 * listing. The ["sandbox-files", base, path] key is the shared cache
 * contract — the explorer, the workspace disks, and the restart
 * invalidation all meet on it.
 */
export function useSandboxDirEntries(
  dirs: ReadonlyArray<{ id: string; base: string; path: string }>,
) {
  const queries = useQueries({
    queries: dirs.map(({ base, path }) => ({
      queryKey: ["sandbox-files", base, path],
      queryFn: () =>
        api.get<SandboxFileMetadata[]>(
          `${base}/files?path=${encodeURIComponent(path)}`,
        ),
      // Mutations invalidate explicitly; without a staleTime every
      // explorer remount refetches every expanded dir (each of which
      // is a workbench-readiness round trip server-side).
      staleTime: 15_000,
    })),
  });
  // Key on dataUpdatedAt stamps — useQueries returns a fresh array
  // every render; depending on it directly would rebuild the map
  // (and the trees above it) on every render.
  const stamp = queries.map((q) => q.dataUpdatedAt).join("|");
  const entriesById = useMemo(() => {
    const map = new Map<string, SandboxFileMetadata[]>();
    dirs.forEach((d, i) => {
      const data = queries[i]?.data;
      if (data) map.set(d.id, data);
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirs, stamp]);
  return { entriesById, firstLoading: queries[0]?.isLoading ?? false };
}

/** Text-content preview for FileViewer, with the synthesized stat the
 * sandbox file endpoint doesn't provide (kind detection falls back to
 * the extension). Distinct key from the listings on purpose. */
export function useSandboxFilePreview(
  base: string | null,
  path: string | null,
) {
  return useQuery({
    queryKey: ["sandbox-file-preview", base, path],
    enabled: !!base && !!path,
    queryFn: async () => {
      const r = await api.get<{ content: string }>(
        `${base}/file?path=${encodeURIComponent(path!)}`,
      );
      return {
        path: path!,
        content: r.content,
        stat: {
          path: path!,
          name: path!.split("/").pop() ?? path!,
          type: "file" as const,
          mimeType: "",
          size: 0,
          createdAt: 0,
          updatedAt: 0,
        },
      };
    },
  });
}

export function useSandboxMkdir() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      base,
      dir,
      name,
    }: {
      base: string;
      dir: string;
      name: string;
    }) => api.post(`${base}/mkdir?path=${encodeURIComponent(`${dir}/${name}`)}`, {}),
    onSuccess: (_data, { base, dir }) => {
      qc.invalidateQueries({ queryKey: ["sandbox-files", base, dir] });
    },
  });
}

export function useSandboxUpload() {
  const qc = useQueryClient();
  return useMutation({
    // Raw-body streaming POSTs — the JSON api client can't carry File
    // bodies (same trade-off as useUploadWorkspaceFiles).
    mutationFn: async ({
      base,
      dir,
      files,
    }: {
      base: string;
      dir: string;
      files: File[];
    }) => {
      await Promise.all(
        files.map(async (f) => {
          const res = await fetch(
            `/api${base}/upload?path=${encodeURIComponent(`${dir}/${f.name}`)}`,
            { method: "POST", credentials: "include", body: f },
          );
          if (!res.ok) throw new Error(`${f.name}: HTTP ${res.status}`);
        }),
      );
    },
    onSuccess: (_data, { base, dir }) => {
      qc.invalidateQueries({ queryKey: ["sandbox-files", base, dir] });
    },
  });
}

export function useSandboxStatus(target: SandboxTarget | null) {
  const base = target ? sandboxApiBase(target) : null;
  return useQuery({
    queryKey: ["sandbox-status", base],
    queryFn: () => api.get<SandboxStatus>(`${base}/status`),
    enabled: !!base,
    refetchInterval: 10_000,
  });
}

export function useSandboxStop(target: SandboxTarget) {
  const qc = useQueryClient();
  const base = sandboxApiBase(target);
  return useMutation({
    mutationFn: () => api.post(`${base}/stop`, {}),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["sandbox-status", base] });
      qc.invalidateQueries({ queryKey: ["sandbox-list"] });
    },
  });
}

export function useSandboxRestart(target: SandboxTarget) {
  const qc = useQueryClient();
  const base = sandboxApiBase(target);
  return useMutation({
    mutationFn: () => api.post(`${base}/restart`, {}),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["sandbox-status", base] });
      qc.invalidateQueries({ queryKey: ["sandbox-files", base] });
      qc.invalidateQueries({ queryKey: ["sandbox-list"] });
    },
  });
}

export function useSandboxList(opts?: { poll?: boolean }) {
  return useQuery({
    queryKey: ["sandbox-list"],
    queryFn: () => api.get<SandboxListEntry[]>("/sandbox"),
    // Liveness is probed server-side; the management card polls so
    // auto-sleep and touches from other surfaces show up (stop/
    // restart invalidate explicitly, so 30s ambient polling is
    // plenty — liveness itself moves at 10min sleep granularity).
    // Consumers that only need the rows pass poll: false.
    refetchInterval: opts?.poll === false ? undefined : 30_000,
  });
}

/** The project's workbench row, if the user ever created one. Drives
 * entry-point visibility (sidebar/title icons) and the settings card. */
export function useProjectSandbox(projectId: string | null | undefined) {
  const list = useSandboxList({ poll: false });
  return {
    entry: projectId
      ? (list.data?.find((e) => e.projectId === projectId) ?? null)
      : null,
    isLoading: list.isLoading,
  };
}

/** Explicit workbench creation — project settings is the only UI that
 * calls this; every other surface requires the row to exist. */
export function useSandboxCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) =>
      api.post(
        `/sandbox/by-project/${encodeURIComponent(projectId)}/create`,
        {},
      ),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["sandbox-list"] });
      qc.invalidateQueries({ queryKey: ["sandbox-status"] });
    },
  });
}

export function useSandboxPurge() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sandboxKey: string) =>
      api.delete(`/sandbox/by-key/${encodeURIComponent(sandboxKey)}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["sandbox-list"] });
      qc.invalidateQueries({ queryKey: ["sandbox-status"] });
    },
  });
}
