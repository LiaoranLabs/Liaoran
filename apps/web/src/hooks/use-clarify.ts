import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { Clarify, Notification } from "@liaoran/shared";

// Push-driven: use-ws invalidates ["liaoran"] / ["notifications"] on
// every task. and agent. event.

export function useLastInboxClarify() {
  return useQuery<Clarify | null>({
    queryKey: ["liaoran", "inbox-last"],
    queryFn: () => api.get<Clarify | null>("/inbox/last-clarify"),
  });
}

// Look up a single Clarify notification by agent_task id (entityId).
// Used by the To-Review surface to render proposed-field pills off the
// run's snapshotted summary. Returns null if the notification has been
// dismissed or never created.
export function useClarify(runId: string | null | undefined) {
  return useQuery<Clarify | null>({
    queryKey: ["liaoran", "run", runId ?? "none"],
    queryFn: async () => {
      if (!runId) return null;
      const list = await api.get<Notification[]>("/notifications");
      const row = list.find(
        (n) => n.kind === "clarify" && n.entityId === runId,
      );
      if (!row) return null;
      return notificationToClarify(row);
    },
    enabled: !!runId,
  });
}

function notificationToClarify(row: Notification): Clarify | null {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const status = String(p.status ?? "pending");
  const runKind = String(p.runKind ?? "");
  if (
    runKind !== "gtd-inbox" &&
    runKind !== "gtd-task-triage" &&
    runKind !== "gtd-review"
  ) {
    return null;
  }
  if (
    status !== "pending" &&
    status !== "running" &&
    status !== "completed" &&
    status !== "failed"
  ) {
    return null;
  }
  return {
    id: String(row.entityId ?? row.id),
    agentId: String(p.agentId ?? row.actorId ?? ""),
    agentName: String(p.agentName ?? "Liaoran"),
    kind: runKind,
    status,
    targetTaskId: (p.targetTaskId as string | null | undefined) ?? null,
    clarifySummary: (p.summary as Clarify["clarifySummary"]) ?? null,
    startedAt: (p.startedAt as string | null | undefined) ?? null,
    completedAt: (p.completedAt as string | null | undefined) ?? null,
    createdAt: row.createdAt,
  } as unknown as Clarify;
}

export function useAckClarifyReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<{ ok: true }>(`/tasks/${taskId}/ack-review`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["liaoran"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["tasks-query"] });
    },
  });
}

export function useClarifyReviewCount() {
  return useQuery<number>({
    queryKey: ["liaoran", "review-count"],
    queryFn: async () => {
      const res = await api.get<{ count: number }>("/to-review/count");
      return res?.count ?? 0;
    },
  });
}
