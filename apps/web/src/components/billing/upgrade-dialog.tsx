import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";

/** Shown instead of an inline error when an action fails with a
 * billing-limit code — explains the limit and links to Billing. */
export function UpgradeDialog({
  open,
  onOpenChange,
  description,
  billingUrl = "/settings/billing",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  billingUrl?: string;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("billing.limit.upgradeTitle")}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("common.cancel")}
          </DialogClose>
          <Button render={<Link to={billingUrl} />}>
            {t("billing.upgradeNow")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
