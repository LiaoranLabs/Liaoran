import { useEffect, useState, type ReactNode } from "react";

import { RuntimeLoadingOverlay } from "../components/runtime-loading-overlay";
import { TabsFab } from "../components/tabs-fab";
import {
  syncLocalTaskReminders,
  useLocalTaskReminderScheduling,
} from "../lib/local-task-reminders";
import { registerRemotePushToken } from "../lib/push-token-registration";
import { useTaskReminderNotificationObserver } from "../lib/task-reminder-notifications";
import { useWsConnection } from "../lib/use-ws";
import { bootOffline, stopOffline } from "./runtime";

// This module is lazy-loaded only for protected routes. It is intentionally a
// sibling of the root Stack, not a wrapper, so Expo Router's navigation tree
// keeps a stable parent shape across public and protected routes.
export default function OfflineShell() {
  return (
    <OfflineBootLayer>
      <RealtimeBridge />
      <TaskReminderBridge />
      <PushRegistrationBridge />
      {/* Rendered outside <Stack> so the task-create FAB sits above the whole
        navigator and never re-composites / flickers on tab switches; it
        self-hides off the tabs. */}
      <TabsFab />
    </OfflineBootLayer>
  );
}

// Shows an overlay until the persisted local-db snapshot has hydrated and
// pending entity changes have replayed over it. Failures fall through to online-only
// behavior.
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

// Lives inside QueryClientProvider so realtime invalidations stay scoped.
function RealtimeBridge() {
  useWsConnection();
  return null;
}

function TaskReminderBridge() {
  useTaskReminderNotificationObserver();
  // Local-scheduled reminders: the fallback for installs without a
  // working remote push channel (no FCM — Chinese ROMs, unconfigured
  // dev builds). Also subsumes the old legacy-cleanup pass: when push
  // IS registered, the reconcile clears every local entry.
  useLocalTaskReminderScheduling();
  return null;
}

function PushRegistrationBridge() {
  useEffect(() => {
    void registerRemotePushToken()
      .catch(() => undefined)
      .finally(() => {
        // Ownership may have just flipped (registration succeeded →
        // remote owns reminders; failed → local keeps them). Re-run
        // the reconcile either way.
        void syncLocalTaskReminders().catch(() => undefined);
      });
  }, []);
  return null;
}
