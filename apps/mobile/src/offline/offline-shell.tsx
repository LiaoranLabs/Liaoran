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
import { bootOffline, stopOffline } from "./runtime";

export default function OfflineShell() {
  return (
    <OfflineBootLayer>
      <RealtimeBridge />
      <TaskReminderBridge />
      <PushRegistrationBridge />
      <TabsFab />
    </OfflineBootLayer>
  );
}

function OfflineBootLayer({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void bootOffline()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
      void stopOffline().catch(() => undefined);
    };
  }, []);
  if (!ready) {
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
