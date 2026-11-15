import { useEffect, useState, type ReactNode } from "react";

import { RuntimeLoadingOverlay } from "../components/runtime-loading-overlay";
import { TabsFab } from "../components/tabs-fab";
import {
  syncLocalTaskReminders,
  useLocalTaskReminderScheduling,
} from "../lib/local-task-reminders";
import { registerRemotePushToken } from "../lib/push-token-registration";
import { useTaskReminderNotificationObserver } from "../lib/task-reminder-notifications";
import { useAgents } from "../lib/use-agents";
import { useTaskAlarmScheduling } from "../lib/task-alarms";
import { useWsConnection } from "../lib/use-ws";
import {
  bootOffline,
  getOfflineSession,
  offlineRuntime,
  stopOffline,
} from "./runtime";
import {
  useSpaces,
  switchMobileSpace,
  shouldRebindSpaceRuntime,
} from "../lib/spaces";
import { updateSelectedSpace, useSpaceSnapshot } from "../stores/space-store";

export default function OfflineShell() {
  return (
    <OfflineBootLayer>
      <SpacesBridge />
      <RealtimeBridge />
      <TaskReminderBridge />
      <PushRegistrationBridge />
      <TabsFab />
    </OfflineBootLayer>
  );
}

function OfflineBootLayer({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const { epoch, switching } = useSpaceSnapshot();
  useEffect(() => {
    if (switching) {
      setReady(false);
      return;
    }
    let cancelled = false;
    const session = getOfflineSession();
    void bootOffline()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      if (session === getOfflineSession())
        void stopOffline().catch(() => undefined);
    };
  }, [epoch, switching]);
  if (!ready || switching) {
    return <RuntimeLoadingOverlay />;
  }
  return <>{children}</>;
}

function RealtimeBridge() {
  useWsConnection();
  return null;
}

function TaskReminderBridge() {
  useTaskAlarmScheduling();
  const { data: agents } = useAgents();
  useTaskReminderNotificationObserver();

  useLocalTaskReminderScheduling(agents);
  return null;
}

function PushRegistrationBridge() {
  useEffect(() => {
    void registerRemotePushToken()
      .catch(() => undefined)
      .finally(() => {
        void syncLocalTaskReminders().catch(() => undefined);
      });
  }, []);
  return null;
}

function SpacesBridge() {
  const { userId, space, switching } = useSpaceSnapshot();
  const { data, dataUpdatedAt, isSuccess, isFetching } = useSpaces(true);
  useEffect(() => {
    if (!data || !space || switching || !isSuccess || isFetching) return;
    const current = data.spaces.find((entry) => entry.id === space.id);
    if (current) {
      if (
        shouldRebindSpaceRuntime(
          space,
          current,
          offlineRuntime.status.getSnapshot().permissionDenied,
        )
      ) {
        void switchMobileSpace(current, {
          clearCurrent: current.role === "viewer",
          rebind: true,
        }).catch(() => undefined);
        return;
      }
      updateSelectedSpace(current);
      return;
    }
    const personal = data.spaces.find(
      (entry) => entry.kind === "personal" && entry.id === userId,
    );
    if (personal)
      void switchMobileSpace(personal, { clearCurrent: true }).catch(
        () => undefined,
      );
  }, [data, dataUpdatedAt, isSuccess, isFetching, space, switching, userId]);
  return null;
}
