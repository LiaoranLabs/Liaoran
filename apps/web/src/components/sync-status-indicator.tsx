import { useSyncStatus } from "@liaoran/shared/hooks/use-sync-status";
import { CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/lib/i18n";
import { offlineRuntime } from "@/offline/runtime";

/**
 * Header chip showing offline / pending-sync state. Hidden entirely
 * while online with nothing queued — the common case stays clean.
 * Also surfaces terminally-failed (dropped) mutations as a one-time
 * toast so a server rejection is never silent.
 */
export function SyncStatusIndicator() {
  const { t } = useI18n();
  const status = useSyncStatus(offlineRuntime.status);

  useEffect(() => {
    if (status.failedOps.length === 0) return;
    const failed = offlineRuntime.status.takeFailedOps();
    for (const failure of failed) {
      toast.error(t("sync.changesDiscarded"), {
        description: failure.message,
        duration: 8000,
      });
    }
  }, [status.failedOps.length, t]);

  if (status.upgradeRequired) {
    return (
      <div className="flex items-center gap-1.5 rounded-full border border-destructive/40 px-2.5 py-1 text-xs text-destructive">
        <TriangleAlert className="size-3.5" />
        <span>{t("sync.upgradeRequired")}</span>
      </div>
    );
  }

  if (status.isOnline && status.pendingCount === 0 && !status.isSyncing) {
    return null;
  }

  const label = status.isSyncing
    ? t("sync.syncing")
    : !status.isOnline
      ? t("sync.offline")
      : t("sync.pendingCount").replace("{count}", String(status.pendingCount));

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={() => offlineRuntime.requestDrain()}
            className="flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground"
          />
        }
      >
        {status.isSyncing ? (
          <RefreshCw className="size-3.5 animate-spin" />
        ) : (
          <CloudOff className="size-3.5" />
        )}
        <span>{label}</span>
        {!status.isSyncing && status.pendingCount > 0 && !status.isOnline ? (
          <span className="rounded-full bg-muted px-1.5">
            {status.pendingCount}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipContent>
        {status.isOnline
          ? t("sync.syncing")
          : t("sync.pendingCount").replace(
              "{count}",
              String(status.pendingCount),
            )}
      </TooltipContent>
    </Tooltip>
  );
}
