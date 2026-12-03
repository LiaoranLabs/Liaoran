import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type SpaceSummary, type SpacesResponse } from "@liaoran/shared";
import { toast } from "sonner";
import { personalApi } from "@/api/client";
import { formatApiError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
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

const spacesKey = (userId: string) => ["spaces", userId];

export function useSpaces(poll = false) {
  const { user } = useProtectedSession();
  return useQuery({
    queryKey: spacesKey(user.id),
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
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const queryKey = spacesKey(user.id);
  const mutationKey = ["accept-space-invitation", user.id];
  const isPending = useIsMutating({ mutationKey }) > 0;
  const isCurrentActor = () =>
    getBoundActorId() === user.id &&
    readCachedSession()?.userId === user.id &&
    !isSpaceTransitioning();
  const { mutate: accept } = useMutation({
    mutationKey,
    mutationFn: (id: string) =>
      personalApi.post<{ organization: SpaceSummary }>(
        `/organization-invitations/${encodeURIComponent(id)}/accept`,
      ),
    onSuccess: async ({ organization }) => {
      if (!isCurrentActor()) return;
      await queryClient.invalidateQueries({ queryKey });
      if (!isCurrentActor()) return;
      await switchOfflineSpace(user.id, organization.id, false, "/inbox");
    },
    onError: (error) => {
      if (!isCurrentActor()) return;
      toast.error(formatApiError(error, t("spaces.actionFailed")));
      return queryClient.invalidateQueries({ queryKey });
    },
  });
  return { accept, isPending };
}
