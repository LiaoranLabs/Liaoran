import { NotificationSchema, type Notification } from "@liaoran/shared";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/api/client";

const notificationsKey = ["notifications"] as const;
const dismissMutationKey = [...notificationsKey, "dismiss"] as const;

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
    select: (mutation) => mutation.state.variables as string | undefined,
  });
  return useQuery({
    queryKey: notificationsKey,
    queryFn: async (): Promise<Notification[]> => {
      const body = await api.get<{ notifications?: unknown[] }>(
        "/notifications",
      );
      return (body.notifications ?? []).map((row) =>
        NotificationSchema.parse(row),
      );
    },
    select: (rows) =>
      rows.filter(
        (row) =>
          !pendingDismissals.some((id) => id === undefined || id === row.id),
      ),
    staleTime: 15_000,
  });
}

export function useDismissNotification() {
  const cache = useNotificationsCache();
  return useMutation({
    mutationKey: dismissMutationKey,
    mutationFn: (id: string) => api.post(`/notifications/${id}/dismiss`),
    onSuccess: (_result, id) => cache.keepOnly((row) => row.id !== id),
    onSettled: cache.refresh,
  });
}

export function useDismissAllNotifications() {
  const cache = useNotificationsCache();
  return useMutation({
    mutationKey: dismissMutationKey,
    mutationFn: () => api.post("/notifications/dismiss-all"),
    onSuccess: () => cache.keepOnly(() => false),
    onSettled: cache.refresh,
  });
}
