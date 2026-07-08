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
import { useUiStore } from "@/stores/ui";

/** Shown instead of an inline error when an action fails with a
 * billing-limit code — explains the limit and sends the user to Billing
 * with the plan catalog expanded. */
export function UpgradeDialog({
  open,
  onOpenChange,
  description,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
}) {
  const { t } = useI18n();
  const requestBillingPlans = useUiStore((s) => s.requestBillingPlans);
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
          <Button
            render={<Link to="/settings/billing" />}
            onClick={() => {
              requestBillingPlans();
              onOpenChange(false);
            }}
          >
            {t("billing.upgradeNow")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
