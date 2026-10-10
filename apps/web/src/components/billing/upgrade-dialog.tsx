import {
  createBillingFormatters,
  formatPlanCardFeature,
  nextPlanEntry,
} from "@liaoran/shared";
import { CircleCheck } from "lucide-react";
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
import { useBillingUsage, usePlanQuotas } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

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
        <NextPlanSummary />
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

function NextPlanSummary() {
  const { t, locale } = useI18n();
  const usage = useBillingUsage();
  const { data: quotas } = usePlanQuotas();
  const formatters = createBillingFormatters(locale);
  const plan = usage.data && nextPlanEntry(usage.data.entitlement.plan);
  if (!plan) return null;
  const features = plan.featureKeys.slice(0, 4);
  return (
    <div className="rounded-lg border border-border p-4">
      <p className="flex items-baseline gap-1 font-semibold text-foreground">
        {t(plan.nameKey)}
        <span className="ml-auto tabular-nums">{t(plan.priceKey)}</span>
        <span className="text-sm font-normal text-muted-foreground">
          {t("landing.plans.perMonthSuffix")}
        </span>
      </p>
      <ul className="mt-3 space-y-2">
        {features.map((key) => (
          <li
            key={key}
            className="flex gap-2 text-sm leading-6 text-muted-foreground"
          >
            <CircleCheck className="mt-1 size-4 shrink-0" aria-hidden="true" />
            {formatPlanCardFeature(
              key,
              t(key),
              quotas,
              plan.id,
              formatters,
              t("billing.unlimited"),
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
