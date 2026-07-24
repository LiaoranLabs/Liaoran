/**
 * Bell notifications over HTTP. Notifications are device-fanout state
 * derived from agent activity — they are NOT part of the local-first
 * entity sync (they used to be ~half of sync_ops and most of its
 * daily churn). The `["notifications"]` query invalidates on every
 * relevant WS event (`notification.` / `comment.` / `task.` /
 * `agent.` — see use-ws.ts), so the bell stays live without polling.
 */
import { NotificationSchema, type Notification } from "@liaoran/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";

function useInvalidateNotifications() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
}

export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: async (): Promise<Notification[]> => {
      const body = await api.get<{ notifications?: unknown[] }>(
        "/notifications",
      );
      return (body.notifications ?? []).map((row) =>
        NotificationSchema.parse(row),
      );
    },
    staleTime: 15_000,
  });
}

export function useDismissNotification() {
  const invalidate = useInvalidateNotifications();
  return useMutation({
    mutationFn: (id: string) => api.post(`/notifications/${id}/dismiss`),
    onSettled: invalidate,
  });
}

export function useDismissAllNotifications() {
  const invalidate = useInvalidateNotifications();
  return useMutation({
    mutationFn: () => api.post("/notifications/dismiss-all"),
    onSettled: invalidate,
  });
}
