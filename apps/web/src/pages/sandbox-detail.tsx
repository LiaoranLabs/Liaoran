import { Box } from "lucide-react";
import { Link } from "react-router";
import { WorkbenchPage } from "@/components/sandbox/workbench-page";
import { Button } from "@/components/ui/button";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

export default function SandboxDetailPage() {
  const { t } = useI18n();
  const billingUsage = useBillingUsage();
  const requestBillingPlans = useUiStore((s) => s.requestBillingPlans);

  if (billingUsage.data?.features.sandbox === false) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Box className="h-10 w-10 text-muted-foreground/60" />
        <p className="text-sm font-medium">{t("billing.limit.upgradeTitle")}</p>
        <p className="text-xs text-muted-foreground">
          {t("billing.limit.featureNotInPlan")}
        </p>
        <Button
          size="sm"
          render={<Link to="/settings/billing" />}
          onClick={() => requestBillingPlans()}
        >
          {t("billing.upgradeNow")}
        </Button>
      </div>
    );
  }
  return (
    <WorkbenchPage
      title={t("sandbox.settings.open")}
      backTo="/settings/sandbox"
      backLabel={t("sandbox.settings.title")}
    />
  );
}
