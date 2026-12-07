import type { BackofficeSandbox } from "@liaoran/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeSandboxes,
  usePurgeBackofficeSandbox,
} from "@/hooks/use-backoffice";
import { formatDate } from "@/lib/backoffice-format";
import { useI18n } from "@/lib/i18n";

export function BackofficeSandboxes({
  userId,
  readOnly,
}: {
  userId: string;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const sandboxes = useBackofficeSandboxes(userId);
  const purge = usePurgeBackofficeSandbox(userId);
  const [target, setTarget] = useState<BackofficeSandbox | null>(null);

  async function confirmPurge() {
    if (!target || purge.isPending) return;
    try {
      await purge.mutateAsync(target.sandboxKey);
      setTarget(null);
      toast.success(t("backoffice.sandboxes.purged"));
    } catch {
      toast.error(t("backoffice.sandboxes.failed"));
    }
  }

  if (sandboxes.isLoading) return <Skeleton className="h-10 w-full" />;
  if (sandboxes.isError) {
    return (
      <div className="text-sm text-destructive">
        {t("backoffice.loadFailed")}
      </div>
    );
  }
  if (!sandboxes.data?.length) {
    return (
      <div className="text-sm text-muted-foreground">
        {t("backoffice.sandboxes.empty")}
      </div>
    );
  }

  return (
    <>
      <div className="space-y-2">
        {sandboxes.data.map((sandbox) => (
          <div
            key={sandbox.sandboxKey}
            className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm"
          >
            <div className="min-w-0">
              <code className="break-all font-mono text-xs">
                {sandbox.sandboxKey}
              </code>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {t("backoffice.sandboxes.lastUsed")}:{" "}
                  {formatDate(sandbox.lastUsedAt)}
                </span>
                <span>
                  {t("backoffice.column.created")}:{" "}
                  {formatDate(sandbox.createdAt)}
                </span>
                {sandbox.hasBackup ? (
                  <Badge variant="outline">
                    {t("backoffice.sandboxes.backup")}
                  </Badge>
                ) : null}
              </div>
            </div>
            {!readOnly && (
              <Button
                size="sm"
                variant="destructive"
                disabled={purge.isPending}
                onClick={() => setTarget(sandbox)}
              >
                {t("backoffice.sandboxes.purge")}
              </Button>
            )}
          </div>
        ))}
      </div>
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !purge.isPending) setTarget(null);
        }}
      >
        <DialogContent showCloseButton={!purge.isPending}>
          <DialogHeader>
            <DialogTitle>{t("backoffice.sandboxes.purge")}</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {t("backoffice.sandboxes.confirm").replace(
                "{key}",
                () => target?.sandboxKey ?? "",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={purge.isPending}
              onClick={() => setTarget(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={purge.isPending}
              onClick={() => void confirmPurge()}
            >
              {t(
                purge.isPending
                  ? "backoffice.sandboxes.purging"
                  : "backoffice.sandboxes.purge",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
