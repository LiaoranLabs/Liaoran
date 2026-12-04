import {
  NotificationSchema,
  TEAM_TASK_UPDATE_KIND,
  parseTeamTaskUpdates,
  type Notification,
} from "@liaoran/shared";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, personalApi } from "@/api/client";
import { pageSpaceId } from "@/lib/space-session";

const notificationsKey = ["notifications"] as const;
const dismissMutationKey = [...notificationsKey, "dismiss"] as const;

function dismissNotification(row: Notification) {
  const client = row.kind === TEAM_TASK_UPDATE_KIND ? personalApi : api;
  return client.post(`/notifications/${row.id}/dismiss`);
}

function useNotificationsCache() {
  const queryClient = useQueryClient();
  return {
    keepOnly: (keep: (row: Notification) => boolean) =>
      queryClient.setQueryData<Notification[]>(notificationsKey, (rows) =>
        rows?.filter(keep),
      ),
    refresh: () =>
      queryClient.invalidateQueries({ queryKey: notificationsKey }),
  };
}

export function useNotifications() {
  const pendingDismissals = useMutationState({
    filters: { mutationKey: dismissMutationKey, status: "pending" },
    select: (mutation) => mutation.state.variables as Notification | Notification[],
  });
  return useQuery({
    queryKey: notificationsKey,
    queryFn: async ({ signal }): Promise<Notification[]> => {
      const [space, personal] = await Promise.all([
        api.get<{ notifications?: unknown[] }>("/notifications", signal),
        pageSpaceId ? personalApi.get<{ notifications?: unknown[] }>("/notifications", signal) : null,
      ]);
      const rows = (space.notifications ?? []).map((row) => NotificationSchema.parse(row));
      return [...rows, ...parseTeamTaskUpdates(personal?.notifications)].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    select: (rows) =>
      rows.filter(
        (row) =>
          !pendingDismissals.some((dismissed) => Array.isArray(dismissed) || dismissed?.id === row.id),
      ),
    staleTime: 15_000,
    refetchInterval: pageSpaceId ? 30_000 : false,
    refetchOnWindowFocus: "always",
  });
}

export function useDismissNotification() {
  const cache = useNotificationsCache();
  return useMutation({
    mutationKey: dismissMutationKey,
    mutationFn: dismissNotification,
    onSuccess: (_result, notification) => cache.keepOnly((row) => row.id !== notification.id),
    onSettled: cache.refresh,
  });
}

export function useDismissAllNotifications() {
  const cache = useNotificationsCache();
  return useMutation({
    mutationKey: dismissMutationKey,
    mutationFn: async (rows: Notification[]) => {
      const updates = pageSpaceId ? rows.filter((row) => row.kind === TEAM_TASK_UPDATE_KIND) : [];
      const results = await Promise.allSettled([
        ...(updates.length < rows.length ? [api.post("/notifications/dismiss-all")] : []),
        ...updates.map(dismissNotification),
      ]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    },
    onSuccess: () => cache.keepOnly(() => false),
    onSettled: cache.refresh,
  });
}
