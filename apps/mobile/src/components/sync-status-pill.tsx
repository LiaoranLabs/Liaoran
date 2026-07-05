import { useSyncStatus } from "@liaoran/shared/hooks/use-sync-status";
import { CloudOff, RefreshCw, TriangleAlert } from "lucide-react-native";
import { useEffect, useRef } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import { formatCopy } from "../lib/i18n-format";
import { useI18n } from "../lib/i18n";
import { offlineRuntime } from "../offline/runtime";
import { Icon as UiIcon } from "./ui/icon";

/**
 * Floating pill above the tab bar showing offline / pending-sync
 * state. Hidden while online with nothing queued. Tapping retries the
 * drain. Terminally-failed (dropped) mutations surface once via Alert
 * so server rejections are never silent.
 */
export function SyncStatusPill() {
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

  if (status.upgradeRequired) {
    return (
      <View
        className="absolute bottom-24 self-center flex-row items-center gap-1.5 rounded-full border border-destructive/40 bg-card px-3 py-1.5"
        style={{ zIndex: 10 }}
      >
        <UiIcon as={TriangleAlert} className="text-destructive" size={14} />
        <Text className="text-destructive text-xs font-medium">
          {t("sync.upgradeRequired")}
        </Text>
      </View>
    );
  }

  if (status.isOnline && status.pendingCount === 0 && !status.isSyncing) {
    return null;
  }

  const label = status.isSyncing
    ? t("sync.syncing")
    : !status.isOnline
      ? status.pendingCount > 0
        ? formatCopy(t("sync.pendingCount"), { count: status.pendingCount })
        : t("sync.offline")
      : formatCopy(t("sync.pendingCount"), { count: status.pendingCount });

  return (
    <Pressable
      onPress={() => offlineRuntime.requestDrain()}
      className="absolute bottom-24 self-center flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5"
      style={{ zIndex: 10 }}
    >
      <UiIcon
        as={status.isSyncing ? RefreshCw : CloudOff}
        className="text-muted-foreground"
        size={14}
      />
      <Text className="text-muted-foreground text-xs font-medium">{label}</Text>
    </Pressable>
  );
}
