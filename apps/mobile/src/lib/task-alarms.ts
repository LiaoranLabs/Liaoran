import { requireOptionalNativeModule } from "expo";
import { useEffect } from "react";
import { Alert, AppState, Platform } from "react-native";
import { localDb } from "../offline/runtime";
import { translate } from "../locales";
import { getStoredLocalePreference } from "./locale-preference";
import { desiredTaskAlarms, type TaskAlarm } from "./task-alarm-plan";
import {
  configureNotificationRuntime,
  ensureNotificationPermission,
  loadNotifications,
} from "./task-reminder-notifications";

export type TaskAlarmStatus =
  | "unavailable" | "unsupported" | "notDetermined" | "denied" | "granted";

interface TaskAlarmsModule {
  getStatus(): Promise<TaskAlarmStatus>;
  requestAuthorization(): Promise<boolean>;
  syncAlarms(alarms: (TaskAlarm & { stopLabel: string; snoozeLabel: string })[]): Promise<void>;
}

const native = Platform.OS === "web"
  ? null
  : requireOptionalNativeModule<TaskAlarmsModule>("LiaoranTaskAlarms");

export async function getTaskAlarmStatus(): Promise<TaskAlarmStatus> {
  return native ? native.getStatus() : "unavailable";
}

export async function requestTaskAlarmPermission(): Promise<boolean> {
  if (!native) return false;
  if (Platform.OS === "android") {
    const notifications = await loadNotifications();
    if (!notifications) return false;
    await configureNotificationRuntime(notifications);
    if (!(await ensureNotificationPermission(notifications))) return false;
  }
  return native.requestAuthorization();
}

let queue: Promise<void> = Promise.resolve();
let schedulingActive = false;
let lastError: string | null = null;
let lastSyncedKey: string | null = null;

function enqueue(operation: () => Promise<void>): Promise<void> {
  const next = queue.then(operation, operation);
  queue = next.catch(() => undefined);
  return next;
}

export function syncTaskAlarms(
  { force = false }: { force?: boolean } = {},
): Promise<void> {
  return enqueue(async () => {
    if (!native || !schedulingActive) return;
    const locale = await getStoredLocalePreference();
    const alarms = desiredTaskAlarms(localDb.listTasks()).map((alarm) => ({
      ...alarm,
      stopLabel: translate(locale, "mobile.date.alarm.stop"),
      snoozeLabel: translate(locale, "mobile.date.alarm.snooze"),
    }));
    const key = JSON.stringify(alarms);
    if (!force && key === lastSyncedKey) return;
    await native.syncAlarms(alarms);
    lastSyncedKey = key;
    lastError = null;
  });
}

export function clearTaskAlarmsForAccountChange(): Promise<void> {
  schedulingActive = false;
  lastError = null;
  lastSyncedKey = null;
  return enqueue(async () => { await native?.syncAlarms([]); });
}

function createAlarmReconciler() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled = false;
  let force = false;
  return {
    resync(forceNext = false) {
      if (cancelled) return;
      force ||= forceNext;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const forced = force;
        force = false;
        void syncTaskAlarms({ force: forced }).catch(async (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          const [locale, status] = await Promise.all([
            getStoredLocalePreference(),
            getTaskAlarmStatus().catch(() => "unavailable"),
          ]);
          if (cancelled || !schedulingActive || lastError === message || AppState.currentState !== "active") return;
          lastError = message;
          Alert.alert(
            translate(locale, "mobile.date.alarm.failed"),
            translate(locale, status === "denied"
              ? "mobile.date.alarm.permission" : "mobile.date.alarm.retry"),
          );
        });
      }, 100);
    },
    cancel() { cancelled = true; clearTimeout(timer); },
  };
}

export function useTaskAlarmScheduling(): void {
  useEffect(() => {
    schedulingActive = true;
    const reconciler = createAlarmReconciler();
    reconciler.resync(true);
    const unsubscribe = localDb.subscribe(() => reconciler.resync());
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") reconciler.resync(true);
    });
    return () => {
      schedulingActive = false;
      reconciler.cancel();
      unsubscribe();
      subscription.remove();
    };
  }, []);
}
