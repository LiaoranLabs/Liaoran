import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SpaceSummary, type SpacesResponse } from "@liaoran/shared";
import { personalApi } from "@/api/client";
import {
  getInitialSpaces,
  getBoundActorId,
  getRequestSpaceId,
  canResumeSpaceSync,
  isSpaceTransitioning,
  pageSpaceId,
  setCurrentSpaces,
} from "@/lib/space-session";
import { useProtectedSession } from "@/lib/session-context";
import { resolveSpaceCapabilities } from "@/lib/space-capabilities";
import { readCachedSession } from "@/lib/session-cache";
import { offlineRuntime, switchOfflineSpace } from "@/offline/runtime";

export function useSpaces(poll = false) {
  const { user } = useProtectedSession();
  return useQuery({
    queryKey: ["spaces", user.id],
    initialData: getInitialSpaces,
    queryFn: async ({ signal }) => {
      const requestedSpaceId = getRequestSpaceId();
      const response = await personalApi.get<SpacesResponse>("/spaces", signal);
      setCurrentSpaces(user.id, response);
      if (
        offlineRuntime.status.getSnapshot().permissionDenied &&
        canResumeSpaceSync(user.id, requestedSpaceId, response)
      )
        void offlineRuntime.start().catch(() => undefined);
      return response;
    },
    staleTime: 10_000,
    refetchInterval: poll ? 30_000 : false,
    refetchOnWindowFocus: true,
  });
}

export function useCurrentSpace() {
  const { user } = useProtectedSession();
  const query = useSpaces();
  return resolveSpaceCapabilities(user, pageSpaceId, query.data?.spaces);
}

export function useAcceptSpaceInvitation() {
  const { user } = useProtectedSession();
  const queryClient = useQueryClient();
  const isCurrentActor = () =>
    getBoundActorId() === user.id &&
    readCachedSession()?.userId === user.id &&
    !isSpaceTransitioning();
  return useMutation({
    mutationFn: (id: string) =>
      personalApi.post<{ organization: SpaceSummary }>(
        `/organization-invitations/${encodeURIComponent(id)}/accept`,
      ),
    onSuccess: async ({ organization }) => {
      if (!isCurrentActor()) return;
      await queryClient.invalidateQueries({ queryKey: ["spaces", user.id] });
      if (!isCurrentActor()) return;
      await switchOfflineSpace(user.id, organization.id, false, "/inbox");
    },
  });
}
