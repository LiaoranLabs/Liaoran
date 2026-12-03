import type {
  OrganizationInvitation,
  SpaceSummary,
  SpacesResponse,
} from "@liaoran/shared";
import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { apiForSpace, pauseApiRequests, personalApi } from "../api/client";
import { bindOfflineUser, localDb, stopOffline } from "../offline/runtime";
import { queryClient } from "../query-client";
import { setGlobalProjectIds } from "../stores/project-store";
import {
  getSpaceSnapshot,
  setSelectedSpace,
  setSpaceSwitching,
  useSpaceSnapshot,
} from "../stores/space-store";
import { showAlert } from "./alerts";
import { useI18n } from "./i18n";
import { clearLocalTaskRemindersForAccountChange } from "./local-task-reminders";
import { pushSettingsRoute } from "./settings-navigation";

let transition: Promise<void> | null = null;

const spacesKey = (userId: string | null) => ["spaces", userId];

export function useSpaces(poll = false) {
  const { userId } = useSpaceSnapshot();
  return useQuery({
    queryKey: spacesKey(userId),
    queryFn: ({ signal }) => personalApi.get<SpacesResponse>("/spaces", signal),
    enabled: !!userId,
    staleTime: 20_000,
    refetchInterval: poll ? 60_000 : false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export function shouldRebindSpaceRuntime(
  previous: SpaceSummary,
  current: SpaceSummary,
  permissionDenied = false,
): boolean {
  return (
    previous.id === current.id &&
    current.kind === "organization" &&
    previous.kind === "organization" &&
    (previous.role !== current.role ||
      (permissionDenied && current.role !== "viewer"))
  );
}

export async function openPersonalBilling(
  expectedUserId: string | null,
): Promise<boolean> {
  if (!expectedUserId || getSpaceSnapshot().userId !== expectedUserId)
    return false;
  await switchMobileSpace({
    id: expectedUserId,
    kind: "personal",
    name: "",
    role: "owner",
  });
  const current = getSpaceSnapshot();
  if (
    current.userId !== expectedUserId ||
    current.space?.id !== expectedUserId ||
    current.space.kind !== "personal" ||
    current.space.role !== "owner" ||
    current.switching
  )
    return false;
  pushSettingsRoute("/settings/billing");
  return true;
}

export async function acceptMobileInvitation(
  invitation: OrganizationInvitation,
  expectedUserId: string | null,
): Promise<boolean> {
  const scope = getSpaceSnapshot();
  const current = () => {
    const next = getSpaceSnapshot();
    return (
      !!expectedUserId &&
      next.userId === expectedUserId &&
      next.epoch === scope.epoch &&
      !next.switching
    );
  };
  if (!current()) return false;
  const api = apiForSpace({ ...scope, space: null });
  await api.post(
    `/organization-invitations/${encodeURIComponent(invitation.id)}/accept`,
  );
  if (!current()) return false;
  const result = await api.get<SpacesResponse>("/spaces");
  if (!current()) return false;
  queryClient.setQueryData(spacesKey(expectedUserId), result);
  const joined = result.spaces.find(
    (entry) =>
      entry.kind === "organization" && entry.id === invitation.organizationId,
  );
  if (!joined) return false;
  await switchMobileSpace(joined);
  const selected = getSpaceSnapshot();
  return (
    selected.userId === expectedUserId &&
    selected.space?.kind === "organization" &&
    selected.space.id === joined.id &&
    !selected.switching
  );
}

export function useAcceptMobileInvitation() {
  const { userId, epoch } = useSpaceSnapshot();
  const { t } = useI18n();
  const mutationKey = ["accept-space-invitation", userId];
  const isPending = useIsMutating({ mutationKey }) > 0;
  const { mutate: accept } = useMutation({
    mutationKey,
    mutationFn: async (invitation: OrganizationInvitation) => {
      if (
        !(await acceptMobileInvitation(invitation, userId)) &&
        getSpaceSnapshot().epoch === epoch
      )
        throw new Error();
    },
    onError: (error) => {
      if (getSpaceSnapshot().userId !== userId) return;
      showAlert(
        t("spaces.actionFailed"),
        error instanceof Error ? error.message : undefined,
      );
      return queryClient.invalidateQueries({ queryKey: spacesKey(userId) });
    },
  });
  return { accept, isPending };
}

export function switchMobileSpace(
  space: SpaceSummary,
  options?: { clearCurrent?: boolean; rebind?: boolean },
): Promise<void> {
  if (transition) return transition;
  const previous = getSpaceSnapshot();
  if (
    !previous.userId ||
    (previous.space?.id === space.id &&
      previous.space.kind === space.kind &&
      previous.space.role === space.role &&
      !options?.clearCurrent &&
      !options?.rebind)
  )
    return Promise.resolve();
  const assertAccount = () => {
    if (getSpaceSnapshot().userId !== previous.userId)
      throw new Error("The signed-in account has changed");
  };
  const run = async () => {
    setSpaceSwitching(true);
    const lease = pauseApiRequests();
    try {
      await localDb.flush();
      assertAccount();
      await stopOffline();
      assertAccount();
      await lease.waitForDrain();
      assertAccount();
      await queryClient.cancelQueries();
      assertAccount();
      await localDb.flush();
      assertAccount();
      if (options?.clearCurrent && localDb.getPendingOperationCount() === 0)
        await localDb.clear();
      await localDb.unload();
      assertAccount();
      await clearLocalTaskRemindersForAccountChange();
      assertAccount();
      queryClient.clear();
      setGlobalProjectIds([]);
      await setSelectedSpace(space);
      assertAccount();
      router.dismissTo("/(tabs)/inbox");
      lease.release();
      await bindOfflineUser(previous.userId!);
    } catch (error) {
      lease.release();
      if (
        getSpaceSnapshot().userId === previous.userId &&
        getSpaceSnapshot().space?.id !== previous.space?.id &&
        previous.space
      ) {
        await setSelectedSpace(previous.space);
      }
      if (getSpaceSnapshot().userId === previous.userId)
        await bindOfflineUser(previous.userId!).catch(() => undefined);
      throw error;
    } finally {
      setSpaceSwitching(false);
    }
  };
  const pending = run().finally(() => {
    if (transition === pending) transition = null;
  });
  transition = pending;
  return pending;
}
