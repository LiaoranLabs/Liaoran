import { api } from "../api/client";
import { registerRemotePushToken } from "../lib/push-token-registration";
import * as SecureStore from "../lib/secure-storage";
import { bindOfflineUser, clearOfflineState } from "../offline/runtime";
import { exchangeSessionForAccessToken } from "./access-token";
import { tokens } from "./tokens";

const LAST_USER_KEY = "liaoran-offline-last-user";

// Each account owns a distinct v1-named replica. Switching accounts closes
// the current runtime before opening the other user's database, so responses
// from the old runtime epoch cannot write into the new replica.
async function bindOfflineStateToCurrentUser(): Promise<void> {
  let userId: string | null = null;
  try {
    const me = await api.get<{ id: string }>("/users/me");
    userId = me.id;
    await SecureStore.setItemAsync(LAST_USER_KEY, userId);
  } catch {
    // A stored access token and the last bound owner are persisted/cleared as
    // one session lifecycle. This fallback permits offline restart without
    // ever opening a shared anonymous replica.
    userId = await SecureStore.getItemAsync(LAST_USER_KEY).catch(() => null);
  }
  if (userId) await bindOfflineUser(userId);
}

export async function applyAccessToken(token: string): Promise<void> {
  await tokens.setAccessToken(token);
  void registerRemotePushToken().catch(() => undefined);
  await bindOfflineStateToCurrentUser();
}

export async function applySession(sessionToken: string): Promise<void> {
  await applyAccessToken(await exchangeSessionForAccessToken(sessionToken));
}

export async function clearLocalSessionData(): Promise<void> {
  await Promise.allSettled([
    tokens.clear(),
    SecureStore.deleteItemAsync(LAST_USER_KEY),
    clearOfflineState(),
  ]);
}
