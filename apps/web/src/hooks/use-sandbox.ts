import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "@/api/client";

export type SandboxTarget =
  { agentTaskId: string } | { sandboxKey: string } | { projectId: string };

export function sandboxApiBase(target: SandboxTarget): string {
  if ("agentTaskId" in target) return `/sandbox/${target.agentTaskId}`;
  if ("sandboxKey" in target)
    return `/sandbox/by-key/${encodeURIComponent(target.sandboxKey)}`;
  return `/sandbox/by-project/${encodeURIComponent(target.projectId)}`;
}

export interface SandboxStatus {
  exists: boolean;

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

export function sandboxDisplayName(
  projectId: string,
  projects: ReadonlyArray<{ id: string; name: string }>,
): string {
  return projects.find((p) => p.id === projectId)?.name ?? projectId;
}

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

      staleTime: 15_000,
    })),
  });

  const stamp = queries.map((q) => q.dataUpdatedAt).join("|");
  const entriesById = useMemo(() => {
    const map = new Map<string, SandboxFileMetadata[]>();
    dirs.forEach((d, i) => {
      const data = queries[i]?.data;
      if (data) map.set(d.id, data);
    });
    return map;
  }, [dirs, stamp]);
  return { entriesById, firstLoading: queries[0]?.isLoading ?? false };
}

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
    }) =>
      api.post(
        `${base}/mkdir?path=${encodeURIComponent(`${dir}/${name}`)}`,
        {},
      ),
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

    staleTime: 15_000,

    refetchInterval: opts?.poll === false ? undefined : 30_000,
  });
}

export function useProjectSandbox(projectId: string | null | undefined) {
  const list = useSandboxList({ poll: false });
  return {
    entry: projectId
      ? (list.data?.find((e) => e.projectId === projectId) ?? null)
      : null,
    isLoading: list.isLoading,
  };
}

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
