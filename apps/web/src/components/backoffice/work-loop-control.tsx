import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeWorkLoop,
  useSyncBackofficeWorkLoop,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";

const WORK_LOOP_STATUS_KEYS = {
  missing: "backoffice.workLoop.missing",
  outdated: "backoffice.workLoop.outdated",
  current: "backoffice.workLoop.current",
} as const;

function WorkLoopStatus({
  status,
  isError,
}: {
  status: keyof typeof WORK_LOOP_STATUS_KEYS | undefined;
  isError: boolean;
}) {
  const { t } = useI18n();
  if (status) {
    return (
      <Badge variant={status === "current" ? "secondary" : "default"}>
        {t(WORK_LOOP_STATUS_KEYS[status])}
      </Badge>
    );
  }
  if (isError) {
    return (
      <span className="text-destructive">{t("backoffice.loadFailed")}</span>
    );
  }
  return <Skeleton className="h-5 w-20" />;
}

export function WorkLoopControl({
  userId,
  readOnly,
}: {
  userId: string;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const workLoop = useBackofficeWorkLoop(userId);
  const sync = useSyncBackofficeWorkLoop(userId);
  const status = workLoop.data?.status;

  function onSync() {
    if (!window.confirm(t("backoffice.workLoop.confirm"))) return;
    sync.mutate(undefined, {
      onError: () => toast.error(t("backoffice.workLoop.failed")),
    });
  }

  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">
        {t("backoffice.workLoop.status")}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <WorkLoopStatus status={status} isError={workLoop.isError} />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readOnly || status !== "outdated" || sync.isPending}
          onClick={onSync}
        >
          {sync.isPending
            ? t("backoffice.workLoop.syncing")
            : t("backoffice.workLoop.sync")}
        </Button>
      </div>
    </div>
  );
}
