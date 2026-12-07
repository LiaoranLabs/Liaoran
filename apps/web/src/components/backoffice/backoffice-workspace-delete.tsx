import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDeleteBackofficeWorkspace } from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";

export function BackofficeWorkspaceDelete({
  userId,
  label,
}: {
  userId: string;
  label: string;
}) {
  const { t } = useI18n();
  const remove = useDeleteBackofficeWorkspace(userId);
  const [open, setOpen] = useState(false);

  async function confirm() {
    if (remove.isPending) return;
    try {
      await remove.mutateAsync();
      setOpen(false);
      toast.success(t("backoffice.workspace.purged"));
    } catch {
      toast.error(t("backoffice.workspace.failed"));
    }
  }

  return (
    <>
      <Button size="sm" variant="destructive" onClick={() => setOpen(true)}>
        {t("backoffice.workspace.purge")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !remove.isPending) setOpen(false);
        }}
      >
        <DialogContent showCloseButton={!remove.isPending}>
          <DialogHeader>
            <DialogTitle>{t("backoffice.workspace.purge")}</DialogTitle>
            <DialogDescription>
              {t("backoffice.workspace.confirm").replace("{key}", () => label)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => void confirm()}
            >
              {t(
                remove.isPending
                  ? "backoffice.workspace.purging"
                  : "backoffice.workspace.purge",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
