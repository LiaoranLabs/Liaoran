import { api } from "../api/client";
import { labelsCollection } from "../collections/labels";
import { projectsCollection } from "../collections/projects";
import { sectionsCollection } from "../collections/sections";
import { tasksCollection } from "../collections/tasks";
import { registerRemotePushToken } from "../lib/push-token-registration";
import * as SecureStore from "../lib/secure-storage";
import { clearOfflineState } from "../offline/runtime";
import { queryClient } from "../query-client";
import { exchangeSessionForAccessToken } from "./access-token";
import { tokens } from "./tokens";

// Persist the access token and wake every collection that already constructed
// (and emptily-fetched) during the pre-login window. queryCollection's
// utils.refetch() is what web uses to force a real network hit —
// queryClient.invalidateQueries doesn't make it through the collection
// wrapper reliably. Cancel first because an in-flight pre-login fetch
// with no data would otherwise be reused by refetch() and settle to [].
// Call after every successful sign-in / sign-up.
const EAGER_COLLECTIONS = [
  {
    queryKey: ["tasks-collection"],
    refetch: () => tasksCollection.utils.refetch(),
  },
  {
    queryKey: ["projects-collection"],
    refetch: () => projectsCollection.utils.refetch(),
  },
  {
    queryKey: ["labels-collection"],
    refetch: () => labelsCollection.utils.refetch(),
  },
  {
    queryKey: ["sections-collection"],
    refetch: () => sectionsCollection.utils.refetch(),
  },
] as const;

const LAST_USER_KEY = "liaoran-offline-last-user";

// The offline snapshot + queued mutations are device-scoped, so an
// account switch must purge them — otherwise user B sees (and syncs!)
// user A's offline work. A re-login as the same user keeps everything,
// which is exactly what the 401-held outbox needs to resume.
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
  await Promise.all(
    EAGER_COLLECTIONS.map(({ queryKey }) =>
      queryClient.cancelQueries({ queryKey, exact: true }),
    ),
  );
  await Promise.all(EAGER_COLLECTIONS.map(({ refetch }) => refetch()));
}

export async function applySession(sessionToken: string): Promise<void> {
  await applyAccessToken(await exchangeSessionForAccessToken(sessionToken));
}
