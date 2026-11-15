import {
  createBillingFormatters,
  formatPlanIncludes,
  type BillingPlan,
  type BillingUsageResponse,
} from "@liaoran/shared";
import { AlertTriangle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CreditTopupReturn } from "@/components/billing/credit-topup-return";
import { CreditsCard } from "@/components/billing/credits-card";
import { PlanCatalog } from "@/components/billing/plan-sections";
import { usePlanCatalogActions } from "@/components/billing/use-plan-catalog-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";
import { useCurrentSpace } from "@/hooks/use-spaces";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

export default function BillingPage() {
  const { space, isOrganization, canManage } = useCurrentSpace();
  const { t, locale } = useI18n();
  const usage = useBillingUsage();

  return (
    <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-8 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">
            {t("billing.title")}
          </h1>
          <p className="mt-2 max-w-2xl text-pretty text-sm leading-6 text-muted-foreground">
            {isOrganization
              ? `${space?.name} · ${t("spaces.independentBilling")}`
              : t("billing.description")}
          </p>
        </div>
        {usage.data ? (
          <Badge className="mt-1 h-6 px-2.5" variant="secondary">
            {PLAN_LABELS[usage.data.entitlement.plan]}
          </Badge>
        ) : null}
      </header>

      {isOrganization && !canManage ? (
        <p className="text-sm text-muted-foreground">
          {t("spaces.ownerRequired")}
        </p>
      ) : (
        <CreditTopupReturn />
      )}
      {usage.isLoading ? (
        <BillingSkeleton />
      ) : usage.isError ? (
        <LoadFailed
          message={
            usage.error instanceof Error
              ? usage.error.message
              : t("billing.loadFailedDescription")
          }
          onRetry={() => usage.refetch()}
        />
      ) : usage.data ? (
        <BillingContent usage={usage.data} locale={locale} />
      ) : null}
    </div>
  );
}

function BillingContent({
  usage,
  locale,
}: {
  usage: BillingUsageResponse;
  locale: string;
}) {
  const { isOrganization, canManage } = useCurrentSpace();
  const canPurchase = !isOrganization || canManage;
  const { t } = useI18n();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const subscriptionNotice = subscriptionStatusNotice(
    usage,
    formatters.date,
    t,
  );
  const cancellationPending =
    usage.billing.subscription?.cancelAtPeriodEnd === true;
  const [plansOpen, setPlansOpen] = useState(false);

  const billingPlansRequested = useUiStore((s) => s.billingPlansRequested);
  const consumeBillingPlans = useUiStore((s) => s.consumeBillingPlans);
  useEffect(() => {
    if (consumeBillingPlans() && canPurchase) setPlansOpen(true);
  }, [billingPlansRequested, consumeBillingPlans, canPurchase]);
  const planActions = usePlanCatalogActions(usage);
  const catalogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (plansOpen)
      catalogRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
  }, [plansOpen]);

  const currentPlanActions = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-expanded={plansOpen}
      disabled={!canPurchase}
      onClick={() => setPlansOpen((open) => !open)}
    >
      {t("billing.managePlan")}
    </Button>
  );

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <BillingPlanRow
            title={t("billing.planTitle").replace(
              "{plan}",
              PLAN_LABELS[usage.entitlement.plan],
            )}
            description={
              subscriptionNotice ??
              (usage.entitlement.plan === "free"
                ? t("billing.freePlanDescription")
                : t("billing.paidPlanDescription"))
            }
            badge={
              usage.entitlement.plan === "free"
                ? undefined
                : t(
                    cancellationPending
                      ? "billing.cancellationScheduled"
                      : "billing.activeBadge",
                  )
            }
            detail={formatPlanIncludes(
              t("billing.planIncludes"),
              usage,
              formatters,
            )}
            action={currentPlanActions}
          />
        </div>
        {plansOpen && canPurchase ? (
          <div ref={catalogRef} className="scroll-mt-6">
            <PlanCatalog
              actions={planActions}
              className="rounded-xl border border-border bg-card p-4"
            />
          </div>
        ) : null}
      </section>

      <CreditsCard usage={usage} />
    </div>
  );
}

function BillingPlanRow({
  title,
  description,
  detail,
  badge,
  action,
}: {
  title: string;
  description: string;
  detail: string;
  badge?: string;
  action?: ReactNode;
}) {
  return (
    <div className="space-y-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {badge ? <Badge variant="outline">{badge}</Badge> : null}
          {action}
        </div>
      </div>
      <p className="text-pretty text-sm leading-6 text-muted-foreground">
        {description}
      </p>
      <p className="text-sm font-medium text-foreground">{detail}</p>
    </div>
  );
}

function LoadFailed({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium text-destructive">
            {t("billing.loadFailed")}
          </h2>
          <p className="mt-1 text-sm leading-6 text-destructive/85">
            {message}
          </p>
          <Button
            type="button"
            className="mt-3"
            variant="outline"
            onClick={onRetry}
          >
            {t("billing.retry")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function BillingSkeleton() {
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Skeleton className="h-8 w-64 rounded-lg" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
      <div className="space-y-4">
        <Skeleton className="h-5 w-28 rounded-lg" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
    </div>
  );
}

function subscriptionStatusNotice(
  usage: BillingUsageResponse,
  formatDate: (value: string) => string,
  t: ReturnType<typeof useI18n>["t"],
): string | null {
  const subscription = usage.billing.subscription;
  if (!subscription) return null;
  if (subscription.cancelAtPeriodEnd) {
    return t("billing.subscriptionCancelsAt").replace(
      "{date}",
      formatDate(subscription.currentPeriodEnd),
    );
  }
  if (subscription.provider !== "stripe") {
    return t("billing.mobileSubscriptionWebNotice");
  }
  if (
    subscription.status === "canceled" ||
    subscription.status === "cancelled"
  ) {
    return t("billing.subscriptionCanceled");
  }
  return usage.entitlement.plan !== "free"
    ? t("billing.subscriptionActive")
    : null;
}
