import {
  activeBillingSubscription,
  canChangePlan,
  createBillingFormatters,
  resolveManageAction,
  STORE_SUBSCRIPTION_URLS,
  subscriptionFacts,
  subscriptionNoticeKey,
  type BillingInterval,
  type BillingPlan,
  type BillingSubscriptionSummary,
  type BillingUsageResponse,
  type PlanActionContext,
} from "@liaoran/shared";
import { ExternalLink } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CreditTopupReturn } from "@/components/billing/credit-topup-return";
import { CreditsCard } from "@/components/billing/credits-card";
import { LoadFailed } from "@/components/billing/load-failed";
import { PlanCatalog } from "@/components/billing/plan-sections";
import {
  planCatalogActions,
  useBillingRedirect,
  useKeepPlan,
  usePlansOpen,
  useStripeReturnSync,
} from "@/components/billing/use-plan-catalog-actions";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { useCurrentSpace } from "@/hooks/use-spaces";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

const STORE_MANAGEMENT_URLS = new Map([
  ["app_store", STORE_SUBSCRIPTION_URLS.apple],
  ["mac_app_store", STORE_SUBSCRIPTION_URLS.apple],
  ["play_store", STORE_SUBSCRIPTION_URLS.googlePlay],
]);

export default function BillingPage() {
  const { space, isOrganization, canManage } = useCurrentSpace();
  const { t } = useI18n();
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
        <LoadFailed error={usage.error} onRetry={() => usage.refetch()} />
      ) : usage.data ? (
        <BillingContent usage={usage.data} />
      ) : null}
    </div>
  );
}

function BillingContent({ usage }: { usage: BillingUsageResponse }) {
  const { isOrganization, canManage } = useCurrentSpace();
  const { t } = useI18n();
  const context: PlanActionContext = {
    platform: "web",
    organization: isOrganization,
    canManage,
    storeAvailable: false,
    usage,
  };
  const subscription = activeBillingSubscription(usage.billing.subscription);
  const changePlan = canChangePlan(context);
  const [chosenCycle, setCycle] = useState<BillingInterval | null>(null);
  const cycle = chosenCycle ?? subscription?.interval ?? "yearly";
  const [plansRequested, setPlansOpen] = usePlansOpen();
  const plansOpen = changePlan && plansRequested;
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
        <PlanSummaryCard
          context={context}
          subscription={subscription}
          redirect={redirect}
        >
          {changePlan ? (
            <Button
              type="button"
              size="lg"
              aria-expanded={plansOpen}
              onClick={() => setPlansOpen(!plansOpen)}
            >
              {t(subscription ? "billing.changePlan" : "billing.upgradePlan")}
            </Button>
          ) : null}
        </PlanSummaryCard>
        {plansOpen ? (
          <div ref={catalogRef} className="scroll-mt-6">
            <PlanCatalog
              actions={planActions}
              interval={cycle}
              onIntervalChange={setCycle}
              organization={isOrganization}
              className="rounded-xl border border-border bg-card p-4"
            />
          </div>
        ) : null}
      </section>

      <CreditsCard usage={usage} />
    </div>
  );
}

function PlanSummaryCard({
  context,
  subscription,
  redirect,
  children,
}: {
  context: PlanActionContext;
  subscription: BillingSubscriptionSummary | null;
  redirect: ReturnType<typeof useBillingRedirect>;
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const { usage } = context;
  const manage = resolveManageAction(context);
  const keepPlan = useKeepPlan();
  const noticeKey = subscriptionNoticeKey(context);
  const facts = subscriptionFacts(subscription, t, formatters);

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-4 p-5">
        <PlanHeading
          plan={usage.entitlement.plan}
          cancelling={subscription?.cancelAtPeriodEnd === true}
          ended={usage.billing.subscription?.status === "canceled"}
        />
        <div className="flex flex-wrap gap-2">
          <BillingPaymentAction
            context={context}
            subscription={subscription}
            redirect={redirect}
          />
          {manage?.kind === "portal" || manage?.kind === "keepPlan" ? (
            <Button
              type="button"
              size="lg"
              disabled={redirect.pending || keepPlan.pending || manage.disabled}
              onClick={
                manage.kind === "keepPlan"
                  ? keepPlan.run
                  : () => void redirect.portal()
              }
            >
              {t(manage.labelKey)}
            </Button>
          ) : null}
          {children}
        </div>
      </div>
      {facts.length > 0 ? (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(12.5rem,100%),1fr))] border-t border-border">
          {facts.map((fact) => (
            <div key={fact.label} className="space-y-1 px-5 py-4">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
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
  );
}

function BillingPaymentAction({
  context,
  subscription,
  redirect,
}: {
  context: PlanActionContext;
  subscription: BillingSubscriptionSummary | null;
  redirect: ReturnType<typeof useBillingRedirect>;
}) {
  const { t } = useI18n();
  if (!context.canManage) return null;

  const icon = (
    <ExternalLink
      aria-hidden="true"
      data-icon="inline-end"
      className="text-muted-foreground"
    />
  );

  if (subscription && subscription.provider !== "stripe") {
    const url = STORE_MANAGEMENT_URLS.get(subscription.providerStore ?? "");
    if (!url || subscription.lifetime) return null;

    return (
      <ButtonLink
        href={url}
        target="_blank"
        rel="noreferrer"
        variant="outline"
        size="lg"
      >
        {t("billing.nativeSubscription.customerCenter")}
        {icon}
      </ButtonLink>
    );
  }

  if (!context.usage.billing.portalAvailable) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      disabled={redirect.pending}
      onClick={() => void redirect.portal()}
    >
      {t("billing.paymentAndInvoices")}
      {icon}
    </Button>
  );
}

function PlanHeading({
  plan,
  cancelling,
  ended,
}: {
  plan: BillingPlan;
  cancelling: boolean;
  ended: boolean;
}) {
  const { t } = useI18n();
  return (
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
            ended
              ? "billing.subscriptionCanceled"
              : "billing.freePlanDescription",
          )}
        </p>
      ) : null}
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
