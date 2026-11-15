import { personalApi } from "../api/client";
import {
  refreshAccessToken,
  waitForCurrentAccessTokenRefresh,
} from "../auth/access-token";
import { queryClient } from "../query-client";
import { getSpaceSnapshot, updateSelectedSpace } from "../stores/space-store";
import {
  invalidateUserProfileQueries,
  saveUserProfileForActor,
} from "./user-profile-cache";

export async function refreshUserProfileIdentity(
  actorUserId: string,
): Promise<void> {
  if (getSpaceSnapshot().userId !== actorUserId) return;
  try {
    await waitForCurrentAccessTokenRefresh();
    if (getSpaceSnapshot().userId !== actorUserId) return;
    if (
      (await refreshAccessToken()) &&
      getSpaceSnapshot().userId === actorUserId
    ) {
      await queryClient.invalidateQueries({
        queryKey: ["access-token-identity"],
      });
    }
  } catch {}
}

export async function updateOwnDisplayName(name: string, actorUserId: string) {
  const profile = await saveUserProfileForActor({
    api: personalApi,
    client: queryClient,
    actorUserId,
    currentActorId: () => getSpaceSnapshot().userId,
    name,
  });
  const snapshot = getSpaceSnapshot();
  if (snapshot.userId !== actorUserId)
    throw new Error("The signed-in account has changed");
  if (
    snapshot.space?.kind === "personal" &&
    snapshot.space.id === actorUserId
  ) {
    updateSelectedSpace({ ...snapshot.space, name: profile.name });
  }
  invalidateUserProfileQueries(queryClient);
  void refreshUserProfileIdentity(actorUserId);
  return profile;
}
