import { TaskSchema, type Clarify, type Notification } from "@liaoran/shared";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { localizeDefaultAgentName } from "@liaoran/shared/agent/display-name";
import { useEffect, useRef } from "react";
import { api } from "@/api/client";
import { tasksCollection } from "@/collections/tasks";
import { useI18n } from "@/lib/i18n";
import { useTaskOverridesStore } from "@/stores/task-overrides";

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
  const { t } = useI18n();
  const fallbackAgentName = t("brand.agentName");

  return useQuery<Clarify | null>({
    queryKey: ["liaoran", "run", runId ?? "none", fallbackAgentName],
    queryFn: async () => {
      if (!runId) return null;
      const list = await api.get<Notification[]>("/notifications");
      const row = list.find(
        (n) => n.kind === "clarify" && n.entityId === runId,
      );
      if (!row) return null;
      return notificationToClarify(row, fallbackAgentName);
    },
    enabled: !!runId,
  });
}

function notificationToClarify(
  row: Notification,
  fallbackAgentName: string,
): Clarify | null {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const status = String(p.status ?? "pending");
  const runKind = String(p.runKind ?? "");
  if (runKind !== "gtd-inbox" && runKind !== "gtd-task-triage") {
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
    agentName: localizeDefaultAgentName(
      typeof p.agentName === "string" ? p.agentName : fallbackAgentName,
      fallbackAgentName,
    ),
    kind: runKind,
    status,
    targetTaskId: (p.targetTaskId as string | null | undefined) ?? null,
    clarifySummary: (p.summary as Clarify["clarifySummary"]) ?? null,
    startedAt: (p.startedAt as string | null | undefined) ?? null,
    completedAt: (p.completedAt as string | null | undefined) ?? null,
    createdAt: row.createdAt,
  } as unknown as Clarify;
}

export interface AckClarifyReviewResult {
  ok: true;
  task?: unknown;
}

export function applyAckClarifyReviewResult(
  result: AckClarifyReviewResult,
  queryClient: QueryClient,
) {
  const parsed = result.task ? TaskSchema.safeParse(result.task) : null;
  if (parsed?.success) {
    tasksCollection.utils.writeUpsert(parsed.data);
    if (parsed.data.clarifyReviewedAt) {
      useTaskOverridesStore.getState().setPatch(parsed.data.id, {
        clarifyReviewedAt: parsed.data.clarifyReviewedAt,
      });
    }
  } else {
    void queryClient.refetchQueries({ queryKey: ["tasks-collection"] });
  }
}

export function useAckClarifyReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      api.post<AckClarifyReviewResult>(`/tasks/${taskId}/ack-review`, {}),
    onSuccess: (result) =>
      applyAckClarifyReviewResult(result, queryClient),
    // The route still broadcasts task.updated for other clients/tabs,
    // but the initiating client writes the HTTP response immediately
    // so review badges don't depend on websocket delivery timing.
  });
}

/**
 * Fires `ack-review` once when a view that "consumes" the task
 * mounts. Single-fires per taskId change via a ref so React Query
 * refetches (or StrictMode double-mounts in dev) don't re-ack the
 * same row. Use from the task detail dialog, the agent terminal,
 * the agent detail page's run panel — anywhere opening the view
 * counts as the user having seen the agent activity.
 *
 * Pass `null` / `undefined` while the parent's data is still
 * loading; the hook waits.
 */
export function useAutoAckTaskOnMount(taskId: string | null | undefined) {
  const ack = useAckClarifyReview();
  const ackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!taskId) return;
    if (ackedRef.current === taskId) return;
    ackedRef.current = taskId;
    ack.mutate(taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);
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
