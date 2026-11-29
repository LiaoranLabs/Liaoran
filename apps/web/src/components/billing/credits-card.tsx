import {
  billingCreditMeter,
  createBillingFormatters,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { CreditTopupDialog } from "@/components/billing/credit-topup-dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useCurrentSpace } from "@/hooks/use-spaces";

export function CreditsCard({ usage }: { usage: BillingUsageResponse }) {
  const { isOrganization, canManage } = useCurrentSpace();
  const { t } = useI18n();
  const [topupOpen, setTopupOpen] = useState(false);
  return (
    <section className="space-y-4">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">
          {t("billing.creditsSection")}
        </h2>
        <Button
          type="button"
          variant="outline"
          disabled={
            !usage.billing.checkoutAvailable || (isOrganization && !canManage)
          }
          onClick={() => setTopupOpen(true)}
        >
          {t("billing.addCredits")}
        </Button>
      </div>
      <div className="space-y-4 rounded-xl border border-border bg-card p-4">
        <CreditsMeter usage={usage} />
        <Link
          to="/settings/billing/usage"
          className="flex items-center justify-between border-t border-border pt-3 text-sm font-medium text-foreground hover:text-muted-foreground"
        >
          {t("billing.credits.details")}
          <ChevronRight className="size-4" />
        </Link>
      </div>
      {topupOpen ? (
        <CreditTopupDialog open={topupOpen} onOpenChange={setTopupOpen} />
      ) : null}
    </section>
  );
}

export function CreditsMeter({ usage }: { usage: BillingUsageResponse }) {
  const { t, locale } = useI18n();
  const formatters = createBillingFormatters(locale);
  const { balance, segments, showPlan, showPurchased, alertKey } =
    billingCreditMeter(usage);
  return (
    <div className="space-y-4">
      <p className="text-2xl font-semibold tabular-nums text-foreground">
        {t("billing.credits.available").replace(
          "{amount}",
          formatters.credits(balance.available),
        )}
      </p>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="bg-muted-foreground/30"
          style={{ width: `${segments.planUsed}%` }}
        />
        <div
          className="bg-primary"
          style={{ width: `${segments.planRemaining}%` }}
        />
        <div
          className="bg-emerald-500"
          style={{ width: `${segments.purchased}%` }}
        />
      </div>
      {showPlan || showPurchased ? (
        <div className="space-y-1.5 text-sm text-muted-foreground">
          {showPlan ? (
            <Legend className="bg-primary">
              {t("billing.credits.planLine")
                .replace("{remaining}", formatters.credits(balance.planRemaining))
                .replace("{total}", formatters.credits(usage.quotas.aiCredits))
                .replace(
                  "{date}",
                  formatters.date(usage.entitlement.currentPeriodEnd),
                )}
            </Legend>
          ) : null}
          {showPurchased ? (
            <Legend className="bg-emerald-500">
              {t("billing.credits.purchasedLine").replace(
                "{amount}",
                formatters.credits(balance.purchasedRemaining),
              )}
            </Legend>
          ) : null}
        </div>
      ) : null}
      {alertKey ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            {t(alertKey).replace("{amount}", formatters.credits(balance.debt))}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function Legend({
  className,
  children,
}: {
  className: string;
  children: string;
}) {
  return (
    <p className="flex items-center gap-2">
      <span className={cn("size-2 shrink-0 rounded-full", className)} />
      {children}
    </p>
  );
}
