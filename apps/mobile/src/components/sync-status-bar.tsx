import { useSyncStatus } from "@liaoran/shared/hooks/use-sync-status";
import { CloudOff, RefreshCw, TriangleAlert } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Alert, Pressable, Text } from "react-native";
import { formatCopy } from "../lib/i18n-format";
import { useI18n } from "../lib/i18n";
import { offlineRuntime } from "../offline/runtime";
import { Icon as UiIcon } from "./ui/icon";

// Online with a queue that isn't draining is normal for a moment after
// every local write; only call it "stuck" (and show the banner) once it
// persists this long.
const ONLINE_STUCK_DELAY_MS = 5000;

/**
 * Sync is meant to be invisible: routine syncing shows nothing. Only
 * exceptional states surface, as a text banner — offline with queued
 * changes, a queue that stopped draining while online, or a required
 * schema upgrade. Rendered as part of the tabs navigator's tab-bar
 * block, directly above the tab bar: the content area shrinks to fit,
 * nothing gets covered, and modal/pushed screens stack over it.
 * Tapping retries the drain. Local change-capture failures surface
 * once via Alert.
 */
export function SyncStatusBar() {
  const { t } = useI18n();
  const status = useSyncStatus(offlineRuntime.status);
  const alerting = useRef(false);

  useEffect(() => {
    if (status.failedOps.length === 0 || alerting.current) return;
    const failed = offlineRuntime.status.takeFailedOps();
    if (failed.length === 0) return;
    alerting.current = true;
    Alert.alert(t("sync.changesDiscarded"), failed[0].message, [
      { text: "OK", onPress: () => (alerting.current = false) },
    ]);
  }, [status.failedOps.length, t]);

  const offlinePending = !status.isOnline && status.pendingCount > 0;
  const onlinePending =
    status.isOnline && status.pendingCount > 0 && !status.isSyncing;
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!onlinePending) {
      setStuck(false);
      return;
    }
    const id = setTimeout(() => setStuck(true), ONLINE_STUCK_DELAY_MS);
    return () => clearTimeout(id);
  }, [onlinePending]);

  if (!status.upgradeRequired && !offlinePending && !(onlinePending && stuck)) {
    return null;
  }

  const pendingLabel = formatCopy(t("sync.pendingCount"), {
    count: status.pendingCount,
  });
  const label = status.upgradeRequired
    ? t("sync.upgradeRequired")
    : offlinePending
      ? `${t("sync.offline")} · ${pendingLabel}`
      : pendingLabel;
  const icon = status.upgradeRequired
    ? TriangleAlert
    : offlinePending
      ? CloudOff
      : RefreshCw;
  const tone = status.upgradeRequired
    ? "text-destructive"
    : "text-muted-foreground";

  return (
    <Pressable
      onPress={() => offlineRuntime.requestDrain()}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`flex-row items-center justify-center gap-1.5 border-t bg-card px-4 py-2 ${
        status.upgradeRequired ? "border-destructive/40" : "border-border"
      }`}
    >
      <UiIcon as={icon} className={tone} size={14} />
      <Text className={`${tone} text-xs font-medium`}>{label}</Text>
    </Pressable>
  );
}
