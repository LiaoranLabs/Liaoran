import {
  apiForAuthTransition,
  pauseApiRequests,
  waitForApiRequestsResumed,
} from "../api/client";
import type { ApiRequestPauseLease } from "../api/request-gate";
import {
  claimStoredPushRegistrationForCurrentAccount,
  registerRemotePushToken,
  revokeRemotePushToken,
  revokePushTokenBeforeAccountSwitch,
} from "../lib/push-token-registration";
import { clearLocalTaskRemindersForAccountChange } from "../lib/local-task-reminders";
import * as SecureStore from "../lib/secure-storage";
import { queryClient } from "../query-client";
import {
  bindOfflineUser,
  clearOfflineState,
  suspendOfflineUser,
} from "../offline/runtime";
import {
  invalidateAccessTokenRefresh,
  prepareAccessTokenInstallation,
  requestAccessTokenForSession,
  signOutSession,
} from "./access-token";
import {
  beginAuthTransition,
  isCurrentAuthTransition,
} from "./auth-transition";
import { tokens } from "./tokens";

const LAST_USER_KEY = "liaoran-offline-last-user";

interface AccessSessionIdentity {
  userId: string;
  sessionId: string;
}

type VerifiedOfflineOwner = AccessSessionIdentity;

let authSideEffectQueue: Promise<void> = Promise.resolve();
let activeApplication: {
  generation: number;
  token: string;
  promise: Promise<void>;
} | null = null;
let verifiedOfflineOwner: VerifiedOfflineOwner | null = null;
let clearableSuspendedOwner: { userId: string } | null = null;

function enqueueAuthSideEffect<T>(run: () => Promise<T>): Promise<T> {
  const result = authSideEffectQueue.then(run, run);
  authSideEffectQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function parseVerifiedOfflineOwner(value: string | null): VerifiedOfflineOwner | null {
  if (!value) return null;
  try {
    const owner = JSON.parse(value) as Record<string, unknown>;
    if (typeof owner.userId !== "string" || owner.userId.length === 0) {
      return null;
    }
    return typeof owner.sessionId === "string" && owner.sessionId.length > 0
      ? { userId: owner.userId, sessionId: owner.sessionId }
      : null;
  } catch {
    return null;
  }
}

function decodeJwtObject(segment: string): Record<string, unknown> | null {
  if (typeof globalThis.atob !== "function") return null;
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const value = JSON.parse(globalThis.atob(padded)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export interface AccessTokenIdentity {
  id: string;
  name: string | null;
  email: string | null;
}

/**
 * Display identity (sub/name/email) decoded from the locally stored
 * access token — the same claims web's session bootstrap renders from.
 * Purely local: lets Settings show who is signed in instantly while
 * /users/me revalidates over the network. Expiry is deliberately not
 * checked — an expired token still names the account the next refresh
 * will mint for.
 */
export async function readAccessTokenIdentity(): Promise<AccessTokenIdentity | null> {
  const token = await tokens.getAccessToken().catch(() => null);
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  const payload = decodeJwtObject(parts[1]);
  if (!payload || typeof payload.sub !== "string" || payload.sub.length === 0) {
    return null;
  }
  return {
    id: payload.sub,
    name: typeof payload.name === "string" ? payload.name : null,
    email: typeof payload.email === "string" ? payload.email : null,
  };
}

// Access JWTs rotate every ten minutes, while (sub, sid) identifies the stable
// authenticated session that issued them. Claims are used only after an online
// /users/me verification has persisted the matching association.
function accessSessionIdentity(token: string): AccessSessionIdentity | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  const header = decodeJwtObject(parts[0]);
  const payload = decodeJwtObject(parts[1]);
  if (
    header?.typ !== "liaoran-access+jwt" ||
    payload?.iss !== "liaoran" ||
    payload.aud !== "liaoran-api" ||
    typeof payload.sub !== "string" ||
    payload.sub.length === 0 ||
    typeof payload.sid !== "string" ||
    payload.sid.length === 0
  ) {
    return null;
  }
  return { userId: payload.sub, sessionId: payload.sid };
}

function belongsToTransition(initialToken: string, currentToken: string): boolean {
  if (currentToken === initialToken) return true;
  const initial = accessSessionIdentity(initialToken);
  const current = accessSessionIdentity(currentToken);
  return (
    initial !== null &&
    current !== null &&
    initial.userId === current.userId &&
    initial.sessionId === current.sessionId
  );
}

function ownerForVerifiedToken(
  userId: string,
  token: string,
): VerifiedOfflineOwner {
  const identity = accessSessionIdentity(token);
  if (!identity || identity.userId !== userId) {
    throw new Error("Current user does not match the access token identity");
  }
  return identity;
}

function ownerMatchesToken(owner: VerifiedOfflineOwner, token: string): boolean {
  const identity = accessSessionIdentity(token);
  return (
    identity !== null &&
    identity.userId === owner.userId &&
    identity.sessionId === owner.sessionId
  );
}

async function clearSessionUnlessOwnedByAccessToken(token: string): Promise<void> {
  const storedSessionToken = await tokens.getSessionToken();
  if (!storedSessionToken) return;
  // The cloud signs `sid` from Better Auth's `session.token`, which is also
  // the value persisted by applySession. A different (or undecodable) sid
  // means a later 401 could otherwise refresh this replica as another user.
  const identity = accessSessionIdentity(token);
  if (!identity || identity.sessionId !== storedSessionToken) {
    await tokens.clearSessionToken();
  }
}

function markMatchingSuspendedOwnerClearable(token: string): void {
  clearableSuspendedOwner =
    verifiedOfflineOwner && ownerMatchesToken(verifiedOfflineOwner, token)
      ? { userId: verifiedOfflineOwner.userId }
      : null;
}

async function currentTransitionToken(
  generation: number,
  initialToken: string,
): Promise<string | null> {
  if (!isCurrentAuthTransition(generation)) return null;
  const currentToken = await tokens.getAccessToken();
  if (
    !currentToken ||
    !isCurrentAuthTransition(generation) ||
    !belongsToTransition(initialToken, currentToken)
  ) {
    return null;
  }
  return currentToken;
}

async function commitVerifiedOwner(params: {
  generation: number;
  initialToken: string;
  userId: string;
}): Promise<VerifiedOfflineOwner | null> {
  return enqueueAuthSideEffect(async () => {
    const currentToken = await currentTransitionToken(
      params.generation,
      params.initialToken,
    );
    if (!currentToken) return null;
    const owner = ownerForVerifiedToken(params.userId, currentToken);
    await SecureStore.setItemAsync(LAST_USER_KEY, JSON.stringify(owner));
    if (!isCurrentAuthTransition(params.generation)) return null;
    verifiedOfflineOwner = owner;
    clearableSuspendedOwner = { userId: owner.userId };
    return owner;
  });
}

async function commitOfflineOwner(params: {
  generation: number;
  initialToken: string;
}): Promise<VerifiedOfflineOwner | null> {
  return enqueueAuthSideEffect(async () => {
    const currentToken = await currentTransitionToken(
      params.generation,
      params.initialToken,
    );
    if (!currentToken) return null;
    const owner = parseVerifiedOfflineOwner(
      await SecureStore.getItemAsync(LAST_USER_KEY).catch(() => null),
    );
    if (!owner || !ownerMatchesToken(owner, currentToken)) return null;
    if (!isCurrentAuthTransition(params.generation)) return null;
    verifiedOfflineOwner = owner;
    clearableSuspendedOwner = { userId: owner.userId };
    return owner;
  });
}

async function activateOfflineOwner(params: {
  generation: number;
  owner: VerifiedOfflineOwner;
}): Promise<boolean> {
  return enqueueAuthSideEffect(async () => {
    if (!isCurrentAuthTransition(params.generation)) return false;
    try {
      await bindOfflineUser(params.owner.userId);
    } catch {
      // The account is verified; a replica that cannot open (for example the
      // web OPFS pool is owned by another tab) degrades to online-only mode
      // instead of failing the sign-in and bouncing the user to /login.
      return isCurrentAuthTransition(params.generation);
    }
    if (!isCurrentAuthTransition(params.generation)) return false;
    clearableSuspendedOwner = null;
    return true;
  });
}

async function runAccessTokenTransition(
  token: string,
  generation: number,
  requestPause: ApiRequestPauseLease,
  retainOnlyMatchingStoredSession: boolean,
): Promise<VerifiedOfflineOwner | null> {
  const installed = await enqueueAuthSideEffect(async () => {
    if (!isCurrentAuthTransition(generation)) return false;
    const suspendedOwner = await suspendOfflineUser();
    if (!isCurrentAuthTransition(generation)) return false;
    // Requests that entered the interceptor under the previous owner must
    // finish (or observe their aborted signal) before the global bearer can
    // change. Otherwise a delayed interceptor can read the new owner's token.
    await requestPause.waitForDrain();
    if (!isCurrentAuthTransition(generation)) return false;
    const nextOwner = accessSessionIdentity(token);
    const storedOwner =
      suspendedOwner || verifiedOfflineOwner
        ? null
        : parseVerifiedOfflineOwner(
            await SecureStore.getItemAsync(LAST_USER_KEY).catch(() => null),
          );
    const previousOwnerId =
      suspendedOwner?.userId ??
      verifiedOfflineOwner?.userId ??
      storedOwner?.userId ??
      null;
    if (
      previousOwnerId &&
      (!nextOwner || previousOwnerId !== nextOwner.userId)
    ) {
      // Local notifications include the task title. Clear the previous
      // account's schedule before installing another owner's bearer; the new
      // replica will rebuild its own reminders once its agent directory is
      // available. Notification cleanup is best-effort and must not strand an
      // otherwise valid account handoff.
      await clearLocalTaskRemindersForAccountChange().catch(() => undefined);
      if (!isCurrentAuthTransition(generation)) return false;
    }
    try {
      await revokePushTokenBeforeAccountSwitch(
        token,
        apiForAuthTransition(requestPause),
      );
    } catch (error) {
      if (isCurrentAuthTransition(generation)) throw error;
      return false;
    }
    if (!isCurrentAuthTransition(generation)) return false;
    if (retainOnlyMatchingStoredSession) {
      await clearSessionUnlessOwnedByAccessToken(token);
      if (!isCurrentAuthTransition(generation)) return false;
    }
    await tokens.setAccessToken(token);
    return isCurrentAuthTransition(generation);
  });
  if (!installed) return null;

  let userId: string;
  try {
    const me = await apiForAuthTransition(requestPause).get<{ id: string }>(
      "/users/me",
    );
    if (typeof me.id !== "string" || me.id.length === 0) {
      throw new Error("Current user response has no id");
    }
    userId = me.id;
  } catch (error) {
    const owner = await commitOfflineOwner({
      generation,
      initialToken: token,
    });
    if (owner || !isCurrentAuthTransition(generation)) return owner;
    // A token for a new/unverified account must never silently expose the
    // previous account's in-memory replica. Callers treat this as signed out.
    throw error;
  }

  return commitVerifiedOwner({
    generation,
    initialToken: token,
    userId,
  });
}

async function runAndActivateAccessTokenTransition(
  token: string,
  generation: number,
  requestPause: ApiRequestPauseLease,
  retainOnlyMatchingStoredSession: boolean,
): Promise<void> {
  const owner = await runAccessTokenTransition(
    token,
    generation,
    requestPause,
    retainOnlyMatchingStoredSession,
  );
  // Verification is complete and the prior account cache is already empty.
  // Open the public API before booting the new runtime so its initial Pull is
  // a real authenticated request instead of an intentional gate rejection.
  requestPause.release();
  await waitForApiRequestsResumed();
  if (!owner || !isCurrentAuthTransition(generation)) return;
  // If revoking the previous account failed, transfer the already persisted
  // installation before a potentially long replica boot and before depending
  // on notification permission or a fresh Expo token lookup.
  await claimStoredPushRegistrationForCurrentAccount().catch(() => undefined);
  if (!isCurrentAuthTransition(generation)) return;
  const activated = await activateOfflineOwner({ generation, owner });
  if (activated && isCurrentAuthTransition(generation)) {
    void registerRemotePushToken().catch(() => undefined);
  }
}

export function applyAccessToken(token: string): Promise<void> {
  if (!token) return Promise.reject(new Error("Access token is required"));
  if (
    activeApplication?.token === token &&
    isCurrentAuthTransition(activeApplication.generation)
  ) {
    return activeApplication.promise;
  }

  prepareAccessTokenInstallation();
  const generation = beginAuthTransition();
  markMatchingSuspendedOwnerClearable(token);
  const requestPause = pauseApiRequests();
  queryClient.clear();
  const promise = runAndActivateAccessTokenTransition(
    token,
    generation,
    requestPause,
    true,
  ).finally(() => requestPause.release());
  const application = { generation, token, promise };
  activeApplication = application;
  void promise.then(
    () => {
      if (activeApplication === application) activeApplication = null;
    },
    () => {
      if (activeApplication === application) activeApplication = null;
    },
  );
  return promise;
}

export async function applySession(sessionToken: string): Promise<void> {
  if (!sessionToken) throw new Error("Session token is required");
  prepareAccessTokenInstallation();
  const generation = beginAuthTransition();
  clearableSuspendedOwner = null;
  const requestPause = pauseApiRequests();
  queryClient.clear();

  try {
    // The Better Auth session token selects which account a 401 refresh will
    // mint an access token for. Detach and drain the previous account before
    // changing it so no old sync request can consume the new session.
    const prepared = await enqueueAuthSideEffect(async () => {
      if (!isCurrentAuthTransition(generation)) return false;
      await suspendOfflineUser();
      if (!isCurrentAuthTransition(generation)) return false;
      await requestPause.waitForDrain();
      return isCurrentAuthTransition(generation);
    });
    if (!prepared) return;

    let accessToken: string | null;
    try {
      accessToken = await requestPause.run((signal) =>
        requestAccessTokenForSession(sessionToken, signal),
      );
    } catch (error) {
      if (isCurrentAuthTransition(generation)) throw error;
      return;
    }
    if (!isCurrentAuthTransition(generation)) return;
    if (!accessToken) {
      if (isCurrentAuthTransition(generation)) {
        throw new Error("Could not start your session.");
      }
      return;
    }
    const sessionInstalled = await enqueueAuthSideEffect(async () => {
      if (!isCurrentAuthTransition(generation)) return false;
      try {
        await revokePushTokenBeforeAccountSwitch(
          accessToken,
          apiForAuthTransition(requestPause),
        );
      } catch (error) {
        if (isCurrentAuthTransition(generation)) throw error;
        return false;
      }
      if (!isCurrentAuthTransition(generation)) return false;
      await tokens.clear();
      if (!isCurrentAuthTransition(generation)) return false;
      await tokens.setSessionToken(sessionToken);
      return isCurrentAuthTransition(generation);
    });
    if (!sessionInstalled) return;
    markMatchingSuspendedOwnerClearable(accessToken);
    await runAndActivateAccessTokenTransition(
      accessToken,
      generation,
      requestPause,
      false,
    );
  } finally {
    requestPause.release();
  }
}

export async function clearLocalSessionData(): Promise<void> {
  const clearableUserId = clearableSuspendedOwner?.userId ?? null;
  invalidateAccessTokenRefresh();
  beginAuthTransition();
  activeApplication = null;
  verifiedOfflineOwner = null;
  clearableSuspendedOwner = null;
  const requestPause = pauseApiRequests();
  queryClient.clear();
  try {
    await enqueueAuthSideEffect(async () => {
      let suspended: Awaited<ReturnType<typeof suspendOfflineUser>> = null;
      let didSuspendFail = false;
      let suspendFailure: unknown;
      try {
        suspended = await suspendOfflineUser();
      } catch (error) {
        didSuspendFail = true;
        suspendFailure = error;
      }
      await requestPause.waitForDrain();
      const clearSuspendedUserId = suspended?.wasActive
        ? suspended.userId
        : suspended?.userId === clearableUserId
          ? clearableUserId
          : null;
      const results = await Promise.allSettled([
        tokens.clear(),
        SecureStore.deleteItemAsync(LAST_USER_KEY),
        clearOfflineState({ clearSuspendedUserId }),
      ]);
      const failure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      if (didSuspendFail) throw suspendFailure;
      if (failure) throw failure.reason;
    });
  } finally {
    requestPause.release();
  }
}

export async function signOutAndClearLocalSession(): Promise<void> {
  // Fallback-scheduled local reminders would keep firing the previous
  // account's task titles after sign-out — drop them first.
  await clearLocalTaskRemindersForAccountChange().catch(() => undefined);
  // Hold a public-request pause across the handoff from remote revocation to
  // local replica cleanup. Otherwise the still-mounted offline runtime can
  // issue an unauthenticated retry after signOutSession clears the tokens but
  // before clearLocalSessionData stops it.
  const lifecyclePause = pauseApiRequests();
  queryClient.clear();
  try {
    await revokeRemotePushToken(apiForAuthTransition(lifecyclePause)).catch(
      () => undefined,
    );
    await signOutSession().catch(() => undefined);
    await clearLocalSessionData();
  } finally {
    lifecyclePause.release();
  }
}
