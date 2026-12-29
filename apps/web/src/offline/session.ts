import { queryOptions, skipToken } from "@tanstack/react-query";
import { bindOfflineSession } from "./runtime";

export function offlineSessionQuery(userId: string | null) {
  return queryOptions({
    queryKey: ["offline-session", userId],
    queryFn: userId
      ? async ({ signal }) => {
          await bindOfflineSession(userId, signal);
          return userId;
        }
      : skipToken,
    staleTime: Infinity,
    gcTime: 0,
  });
}
