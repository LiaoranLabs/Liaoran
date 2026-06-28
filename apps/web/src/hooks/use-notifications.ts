import {
  updateLocalNotification,
  updateLocalNotifications,
  useLocalDbSelector,
  type Notification,
} from "@liaoran/shared";
import { useMutation } from "@tanstack/react-query";
import { localFirstClient } from "@/lib/local-first";

export function useNotifications() {
  const data = useLocalDbSelector((db) =>
    db
      .listNotifications()
      .filter((row) => !row.dismissedAt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
  );
  return { data, isLoading: false, isError: false };
}

export function useUnreadNotificationCount() {
  const data = useLocalDbSelector(
    (db) =>
      db
        .listNotifications()
        .filter((row) => !row.dismissedAt && !row.readAt).length,
  );
  return { data, isLoading: false, isError: false };
}

export function useMarkNotificationRead() {
  return useMutation({
    mutationFn: (id: string) => markNotification(id, { readAt: new Date() }),
  });
}

export function useDismissNotification() {
  return useMutation({
    mutationFn: (id: string) =>
      markNotification(id, { dismissedAt: new Date() }),
  });
}

export function useMarkAllNotificationsRead() {
  const rows = useLocalDbSelector((db) => db.listNotifications());
  return useMutation({
    mutationFn: () =>
      updateLocalNotifications(
        localFirstClient,
        rows,
        (row) => (!row.readAt ? { readAt: new Date() } : null),
      ),
  });
}

export function useDismissAllNotifications() {
  const rows = useLocalDbSelector((db) => db.listNotifications());
  return useMutation({
    mutationFn: () =>
      updateLocalNotifications(
        localFirstClient,
        rows,
        (row) => (!row.dismissedAt ? { dismissedAt: new Date() } : null),
      ),
  });
}

function markNotification(
  id: string,
  changes: Partial<Pick<Notification, "readAt" | "dismissedAt">>,
) {
  return updateLocalNotification(localFirstClient, id, changes);
}
