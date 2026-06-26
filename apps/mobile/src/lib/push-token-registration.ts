import Constants from "expo-constants";
import { Platform } from "react-native";
import { api } from "../api/client";
import { tokens } from "../auth/tokens";
import * as SecureStore from "./secure-storage";
import {
  configureNotificationRuntime,
  ensureNotificationPermission,
  loadNotifications,
} from "./task-reminder-notifications";

const INSTALLATION_ID_KEY = "liaoran-mobile-installation-id";
const LAST_PUSH_TOKEN_KEY = "liaoran-mobile-last-push-token";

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

export async function registerRemotePushToken(): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  if (!(await tokens.getAccessToken())) return;

  const notifications = await loadNotifications();
  if (!notifications) return;

  await configureNotificationRuntime(notifications);
  if (!(await ensureNotificationPermission(notifications))) return;

  const projectId = getExpoProjectId();
  if (!projectId) return;

  const token = (await notifications.getExpoPushTokenAsync({ projectId })).data;
  await api.post("/mobile/push-tokens", {
    token,
    platform: Platform.OS,
    deviceId: await getInstallationId(),
    appVersion: Constants.expoConfig?.version ?? null,
  });
  await SecureStore.setItemAsync(LAST_PUSH_TOKEN_KEY, token);
}

export async function revokeRemotePushToken(): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  if (!(await tokens.getAccessToken())) return;

  const token = await SecureStore.getItemAsync(LAST_PUSH_TOKEN_KEY);
  if (!token) return;

  try {
    await api.delete(`/mobile/push-tokens/${encodeURIComponent(token)}`);
  } finally {
    await SecureStore.deleteItemAsync(LAST_PUSH_TOKEN_KEY);
  }
}
