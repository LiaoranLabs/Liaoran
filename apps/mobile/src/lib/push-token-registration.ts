import Constants from "expo-constants";
import { Platform } from "react-native";
import { RegisterPushTokenOutput } from "@liaoran/shared";
import type { HttpClient } from "@liaoran/shared/http";
import { apiWithoutAuthRefresh } from "../api/client";
import { tokens } from "../auth/tokens";
import * as SecureStore from "./secure-storage";
import {
  configureNotificationRuntime,
  ensureNotificationPermission,
  loadNotifications,
} from "./task-reminder-notifications";

const INSTALLATION_ID_KEY = "liaoran-mobile-installation-id";
const LAST_PUSH_TOKEN_KEY = "liaoran-mobile-last-push-token";
const PUSH_REGISTRATION_RETRY_MS = 30_000;

interface StoredPushRegistration {
  token: string;
  userId: string;
  deviceId: string;
  claimId: string;
}

interface AccessSessionIdentity {
  userId: string;
  sessionId: string;
}

interface PreparedPushRegistration {
  owner: AccessSessionIdentity;
  token: string;
  appVersion: string | null;
}

let pushLifecycleQueue: Promise<void> = Promise.resolve();
let pushRegistrationRetryTimer: ReturnType<typeof setTimeout> | undefined;

function enqueuePushLifecycle<T>(run: () => Promise<T>): Promise<T> {
  const result = pushLifecycleQueue.then(run, run);
  pushLifecycleQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function clearPushRegistrationRetry(): void {
  if (pushRegistrationRetryTimer === undefined) return;
  clearTimeout(pushRegistrationRetryTimer);
  pushRegistrationRetryTimer = undefined;
}

function schedulePushRegistrationRetry(): void {
  if (pushRegistrationRetryTimer !== undefined) return;
  pushRegistrationRetryTimer = setTimeout(() => {
    pushRegistrationRetryTimer = undefined;
    void registerRemotePushToken().catch(() => {
      schedulePushRegistrationRetry();
    });
  }, PUSH_REGISTRATION_RETRY_MS);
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

function sameAccessSession(
  left: AccessSessionIdentity,
  right: AccessSessionIdentity | null,
): boolean {
  return (
    right !== null &&
    left.userId === right.userId &&
    left.sessionId === right.sessionId
  );
}

async function isCurrentAccessSession(
  expected: AccessSessionIdentity,
): Promise<boolean> {
  const token = await tokens.getAccessToken();
  return (
    token !== null && sameAccessSession(expected, accessSessionIdentity(token))
  );
}

/** True when this install holds a live remote push claim. Remote push
 * owns reminders then; local scheduling (local-task-reminders.ts) is
 * the fallback channel for devices that cannot receive FCM. */
export async function hasActivePushRegistration(): Promise<boolean> {
  return (await readStoredPushRegistration()) !== null;
}

async function readStoredPushRegistration(): Promise<StoredPushRegistration | null> {
  const stored = await SecureStore.getItemAsync(LAST_PUSH_TOKEN_KEY);
  if (!stored) return null;
  try {
    const value = JSON.parse(stored) as Partial<StoredPushRegistration>;
    return typeof value.token === "string" &&
      value.token.length > 0 &&
      typeof value.userId === "string" &&
      value.userId.length > 0 &&
      typeof value.deviceId === "string" &&
      value.deviceId.length > 0 &&
      typeof value.claimId === "string" &&
      value.claimId.length > 0
      ? {
          token: value.token,
          userId: value.userId,
          deviceId: value.deviceId,
          claimId: value.claimId,
        }
      : null;
  } catch {
    return null;
  }
}

function sameStoredPushRegistration(
  left: StoredPushRegistration,
  right: StoredPushRegistration,
): boolean {
  return (
    left.token === right.token &&
    left.userId === right.userId &&
    left.deviceId === right.deviceId &&
    left.claimId === right.claimId
  );
}

async function deleteStoredPushRegistrationIfCurrent(
  expected: StoredPushRegistration,
): Promise<boolean> {
  const current = await readStoredPushRegistration();
  if (!current || !sameStoredPushRegistration(current, expected)) return false;
  await SecureStore.deleteItemAsync(LAST_PUSH_TOKEN_KEY);
  return true;
}

function getExpoProjectId(): string | null {
  return (
    Constants?.expoConfig?.extra?.eas?.projectId ??
    Constants?.easConfig?.projectId ??
    null
  );
}

async function getInstallationId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(INSTALLATION_ID_KEY);
  if (existing) return existing;

  const next = crypto.randomUUID();
  await SecureStore.setItemAsync(INSTALLATION_ID_KEY, next);
  return next;
}

async function requestPushTokenClaim(params: {
  token: string;
  deviceId: string;
  appVersion: string | null;
}) {
  const claim = RegisterPushTokenOutput.parse(
    await apiWithoutAuthRefresh.post<unknown>("/mobile/push-tokens", {
      token: params.token,
      platform: Platform.OS,
      deviceId: params.deviceId,
      appVersion: params.appVersion,
    }),
  );
  if (claim.deviceId !== params.deviceId) {
    throw new Error("Push registration returned a different installation");
  }
  return claim;
}

async function persistPushTokenClaim(params: {
  owner: AccessSessionIdentity;
  token: string;
  deviceId: string;
  claimId: string;
}): Promise<boolean> {
  if (!(await isCurrentAccessSession(params.owner))) return false;
  const registration = {
    token: params.token,
    userId: params.owner.userId,
    deviceId: params.deviceId,
    claimId: params.claimId,
  } satisfies StoredPushRegistration;
  await SecureStore.setItemAsync(
    LAST_PUSH_TOKEN_KEY,
    JSON.stringify(registration),
  );
  // SecureStore writes are asynchronous and are not part of the API request
  // gate. If an account transition began during the write, remove only the
  // marker this invocation just wrote.
  if (!(await isCurrentAccessSession(params.owner))) {
    await deleteStoredPushRegistrationIfCurrent(registration);
    return false;
  }
  return true;
}

async function transferStoredPushRegistration(
  owner: AccessSessionIdentity,
): Promise<boolean> {
  return enqueuePushLifecycle(async () => {
    if (!(await isCurrentAccessSession(owner))) return false;
    const stored = await readStoredPushRegistration();
    if (!stored || stored.userId === owner.userId) return true;

    // A previous account's revoke may have failed because its credential was
    // expired or the network disappeared. Claim the already persisted Expo
    // token/device under the verified current account before prompting for
    // notification permission or asking Expo for a fresh token.
    const claim = await requestPushTokenClaim({
      token: stored.token,
      deviceId: stored.deviceId,
      appVersion: Constants.expoConfig?.version ?? null,
    });
    return persistPushTokenClaim({
      owner,
      token: stored.token,
      deviceId: stored.deviceId,
      claimId: claim.claimId,
    });
  });
}

async function claimStoredPushRegistrationForOwner(
  owner: AccessSessionIdentity,
): Promise<void> {
  try {
    const transferred = await transferStoredPushRegistration(owner);
    if (transferred) clearPushRegistrationRetry();
    else schedulePushRegistrationRetry();
  } catch {
    // The mismatched durable marker remains a retry record. Keep attempting the
    // ownership handoff even if permission is denied or Expo lookup later fails.
    schedulePushRegistrationRetry();
  }
}

export async function claimStoredPushRegistrationForCurrentAccount(): Promise<
  void
> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const accessToken = await tokens.getAccessToken();
  if (!accessToken) return;
  const owner = accessSessionIdentity(accessToken);
  if (!owner) {
    throw new Error("Push registration requires an owned access token");
  }
  await claimStoredPushRegistrationForOwner(owner);
}

// Every silent abort in this chain looked identical from the outside
// ("cloud has no tokens") — tag each one so `adb logcat -s ReactNativeJS`
// / the Xcode console names the failing step.
function logPushRegistrationAbort(reason: string, detail?: unknown): void {
  console.warn(
    `[push-registration] aborted: ${reason}`,
    detail instanceof Error ? detail.message : (detail ?? ""),
  );
}

async function prepareRemotePushTokenRegistration(
  owner: AccessSessionIdentity,
): Promise<PreparedPushRegistration | null> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return null;
  if (!(await isCurrentAccessSession(owner))) return null;

  const notifications = await loadNotifications();
  if (!notifications) {
    logPushRegistrationAbort("expo-notifications module unavailable");
    return null;
  }

  await configureNotificationRuntime(notifications);
  if (!(await ensureNotificationPermission(notifications))) {
    logPushRegistrationAbort("notification permission not granted");
    return null;
  }

  const projectId = getExpoProjectId();
  if (!projectId) {
    logPushRegistrationAbort("no EAS projectId in app config");
    return null;
  }

  // Throws when FCM is unreachable: google-services.json missing from
  // the build, or the device has no Google Play services (common on
  // Chinese ROMs — those devices are served by the local reminder
  // fallback instead and will never register a remote token).
  let token: string;
  try {
    token = (await notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (error) {
    logPushRegistrationAbort("Expo push token fetch failed", error);
    throw error;
  }
  return {
    owner,
    token,
    appVersion: Constants.expoConfig?.version ?? null,
  };
}

async function commitRemotePushTokenRegistration(
  prepared: PreparedPushRegistration,
): Promise<boolean> {
  const { owner, token, appVersion } = prepared;
  if (!(await isCurrentAccessSession(owner))) return false;
  const deviceId = await getInstallationId();
  // Permission prompts and Expo token lookup can outlive an account switch.
  // Re-check immediately before entering the request gate; a transition that
  // begins after this point aborts/drains the tracked request before changing
  // the global bearer.
  if (!(await isCurrentAccessSession(owner))) return false;
  const claim = await requestPushTokenClaim({ token, deviceId, appVersion });
  // Never let a completed A request overwrite B's local revocation marker.
  return persistPushTokenClaim({
    owner,
    token,
    deviceId,
    claimId: claim.claimId,
  });
}

export async function registerRemotePushToken(): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const accessToken = await tokens.getAccessToken();
  if (!accessToken) return;
  const owner = accessSessionIdentity(accessToken);
  if (!owner) {
    throw new Error("Push registration requires an owned access token");
  }

  await claimStoredPushRegistrationForOwner(owner);

  // Permission prompts and Expo token discovery intentionally stay outside the
  // lifecycle queue so an account transition never waits on user interaction.
  const prepared = await prepareRemotePushTokenRegistration(owner);
  if (!prepared) return;
  try {
    const committed = await enqueuePushLifecycle(() =>
      commitRemotePushTokenRegistration(prepared),
    );
    if (committed) clearPushRegistrationRetry();
    else schedulePushRegistrationRetry();
  } catch (error) {
    // Covers the server claim call — callers swallow this rethrow.
    logPushRegistrationAbort("registering token with cloud failed", error);
    schedulePushRegistrationRetry();
    throw error;
  }
}

async function revokeRemotePushTokenNow(client: HttpClient): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const registration = await readStoredPushRegistration();
  if (!registration) return;
  const accessToken = await tokens.getAccessToken();
  if (
    !accessToken ||
    accessSessionIdentity(accessToken)?.userId !== registration.userId
  ) {
    throw new Error("Cannot revoke another account's push registration");
  }

  await client.delete(
    `/mobile/push-tokens/${encodeURIComponent(registration.token)}`,
    {
      deviceId: registration.deviceId,
      claimId: registration.claimId,
    },
  );
  // Retain the marker on failure so an account transition cannot silently
  // strand this device token in the previous user's database. An exact compare
  // also prevents a delayed A response from deleting B's newer claim marker.
  await deleteStoredPushRegistrationIfCurrent(registration);
}

export async function revokeRemotePushToken(
  client: HttpClient = apiWithoutAuthRefresh,
): Promise<void> {
  await enqueuePushLifecycle(() => revokeRemotePushTokenNow(client));
  clearPushRegistrationRetry();
}

export async function revokePushTokenBeforeAccountSwitch(
  nextAccessToken: string,
  client: HttpClient,
): Promise<void> {
  await enqueuePushLifecycle(async () => {
    if (Platform.OS !== "ios" && Platform.OS !== "android") return;
    try {
      const registration = await readStoredPushRegistration();
      if (!registration) return;
      const nextUserId = accessSessionIdentity(nextAccessToken)?.userId ?? null;
      if (!nextUserId || nextUserId === registration.userId) return;
      // The server atomically transfers an installation to the owner of the next
      // successful registration. This pre-switch delete reduces the handoff
      // window, but missing/expired A credentials or a network failure must not
      // permanently prevent B from signing in.
      await revokeRemotePushTokenNow(client);
    } catch {
      // Keep the stored marker for retry/owner transfer on registration.
    }
  });
}
