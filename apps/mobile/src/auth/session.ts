import { refreshLocalData } from "@liaoran/shared";
import { api } from "../api/client";
import { localFirstClient } from "../lib/local-first";
import { registerRemotePushToken } from "../lib/push-token-registration";
import * as SecureStore from "../lib/secure-storage";
import { clearOfflineState } from "../offline/runtime";
import { exchangeSessionForAccessToken } from "./access-token";
import { tokens } from "./tokens";

const LAST_USER_KEY = "liaoran-offline-last-user";

// The local-db snapshot + queued mutations are device-scoped, so an
// account switch must purge them — otherwise user B sees (and syncs!)
// user A's offline work. A re-login as the same user keeps everything,
// which is exactly what pending SQL ops need to resume.
async function purgeOfflineStateOnUserSwitch(): Promise<void> {
  try {
    const me = await api.get<{ id: string }>("/users/me");
    const previous = await SecureStore.getItemAsync(LAST_USER_KEY);
    if (previous && previous !== me.id) {
      await clearOfflineState();
    }
    await SecureStore.setItemAsync(LAST_USER_KEY, me.id);
  } catch {
    // Identity check is best-effort; sign-out still purges explicitly.
  }
}

export async function applyAccessToken(token: string): Promise<void> {
  await tokens.setAccessToken(token);
  void registerRemotePushToken().catch(() => undefined);
  await purgeOfflineStateOnUserSwitch();
  void refreshLocalData(localFirstClient).catch(() => undefined);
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
