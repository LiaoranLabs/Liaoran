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
import { useDeleteBackofficeAccount } from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";

export function AccountDeletionControl({
  userId,
  email,
  processing,
}: {
  userId: string;
  email: string;
  processing: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const deletion = useDeleteBackofficeAccount();
  const busy = processing || deletion.isPending;

  async function confirmDeletion() {
    if (busy) return;
    try {
      await deletion.mutateAsync(userId);
      setOpen(false);
      toast.success(t("backoffice.deletion.accepted"));
    } catch {
      toast.error(t("backoffice.deletion.failed"));
    }
  }

  return (
    <>
      <Button
        variant="destructive"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        {t(
          busy
            ? "backoffice.deletion.processing"
            : "backoffice.deletion.deleteNow",
        )}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!deletion.isPending) setOpen(next);
        }}
      >
        <DialogContent showCloseButton={!deletion.isPending}>
          <DialogHeader>
            <DialogTitle>{t("backoffice.deletion.deleteNow")}</DialogTitle>
            <DialogDescription>
              {t("backoffice.deletion.confirm").replace("{email}", email)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={deletion.isPending}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmDeletion()}
            >
              {t(
                deletion.isPending
                  ? "backoffice.deletion.processing"
                  : "backoffice.deletion.deleteNow",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
