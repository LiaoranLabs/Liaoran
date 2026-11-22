import {
  activeBillingSubscription,
  canChangePlan,
  createBillingFormatters,
  resolveManageAction,
  subscriptionFacts,
  subscriptionNoticeKey,
  type BillingInterval,
  type BillingPlan,
  type BillingUsageResponse,
  type PlanActionContext,
} from "@liaoran/shared";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CreditTopupReturn } from "@/components/billing/credit-topup-return";
import { CreditsCard } from "@/components/billing/credits-card";
import { PlanCatalog } from "@/components/billing/plan-sections";
import {
  planCatalogActions,
  useBillingRedirect,
  useStripeReturnSync,
} from "@/components/billing/use-plan-catalog-actions";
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
  useStripeReturnSync();

  return (
    <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-8 p-6">
      <header className="border-b border-border pb-6">
        <h1 className="text-2xl font-semibold text-foreground">
          {t("billing.title")}
        </h1>
        <p className="mt-2 max-w-2xl text-pretty text-sm leading-6 text-muted-foreground">
          {isOrganization
            ? `${space?.name} · ${t("spaces.independentBilling")}`
            : t("billing.description")}
        </p>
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
  const { t } = useI18n();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const context: PlanActionContext = {
    platform: "web",
    organization: isOrganization,
    canManage,
    storeAvailable: false,
    usage,
  };
  const plan = usage.entitlement.plan;
  const subscription = activeBillingSubscription(usage.billing.subscription);
  const cancelling = subscription?.cancelAtPeriodEnd === true;
  const changePlan = canChangePlan(context);
  const manage = resolveManageAction(context);
  const noticeKey = subscriptionNoticeKey(context);
  const facts = subscriptionFacts(subscription, t, formatters);
  const [plansOpen, setPlansOpen] = useState(false);
  const [chosenCycle, setCycle] = useState<BillingInterval | null>(null);
  const cycle = chosenCycle ?? subscription?.interval ?? "yearly";

  const billingPlansRequested = useUiStore((s) => s.billingPlansRequested);
  const consumeBillingPlans = useUiStore((s) => s.consumeBillingPlans);
  useEffect(() => {
    if (consumeBillingPlans() && changePlan) setPlansOpen(true);
  }, [billingPlansRequested, consumeBillingPlans, changePlan]);
  const redirect = useBillingRedirect();
  const planActions = planCatalogActions(context, cycle, redirect);
  const catalogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (plansOpen)
      catalogRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
  }, [plansOpen]);

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0 space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                {t("billing.currentPlan")}
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-3xl font-semibold text-foreground">
                  {PLAN_LABELS[plan]}
                </h2>
                {plan === "free" ? null : (
                  <Badge
                    className={
                      cancelling
                        ? "bg-warning text-warning-foreground"
                        : "bg-success text-success-foreground"
                    }
                  >
                    {t(
                      cancelling
                        ? "billing.cancellationScheduled"
                        : "billing.activeBadge",
                    )}
                  </Badge>
                )}
              </div>
              {plan === "free" ? (
                <p className="text-sm text-muted-foreground">
                  {t(
                    usage.billing.subscription?.status === "canceled"
                      ? "billing.subscriptionCanceled"
                      : "billing.freePlanDescription",
                  )}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {usage.billing.portalAvailable ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  disabled={redirect.pending}
                  onClick={() => void redirect.portal()}
                >
                  {t("billing.paymentAndInvoices")}
                  <ExternalLink
                    data-icon="inline-end"
                    className="text-muted-foreground"
                  />
                </Button>
              ) : null}
              {manage?.kind === "portal" ? (
                <Button
                  type="button"
                  size="lg"
                  disabled={redirect.pending || manage.disabled}
                  onClick={() => void redirect.portal()}
                >
                  {t(manage.labelKey)}
                </Button>
              ) : null}
              {changePlan ? (
                <Button
                  type="button"
                  size="lg"
                  aria-expanded={plansOpen}
                  onClick={() => setPlansOpen((open) => !open)}
                >
                  {t(
                    subscription ? "billing.changePlan" : "billing.upgradePlan",
                  )}
                </Button>
              ) : null}
            </div>
          </div>
          {facts.length > 0 ? (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(12.5rem,100%),1fr))] border-t border-border">
              {facts.map((fact) => (
                <div key={fact.label} className="space-y-1 px-5 py-4">
                  <dt className="text-xs text-muted-foreground">
                    {fact.label}
                  </dt>
                  <dd className="text-sm font-medium tabular-nums text-foreground">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {manage?.kind === "portalCancel" ? (
            <div className="border-t border-border px-3 py-1.5">
              <Button
                type="button"
                variant="ghost"
                className="text-muted-foreground"
                disabled={redirect.pending || manage.disabled}
                onClick={() => void redirect.portal({ flow: "cancel" })}
              >
                {t(manage.labelKey)}
              </Button>
            </div>
          ) : null}
          {noticeKey ? (
            <p className="border-t border-border px-5 py-3 text-pretty text-[0.8125rem] leading-5 text-muted-foreground">
              {t(noticeKey)}
            </p>
          ) : null}
        </div>
        {plansOpen && changePlan ? (
          <div ref={catalogRef} className="scroll-mt-6">
            <PlanCatalog
              actions={planActions}
              interval={cycle}
              onIntervalChange={setCycle}
              className="rounded-xl border border-border bg-card p-4"
            />
          </div>
        ) : null}
      </section>

      <CreditsCard usage={usage} />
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
