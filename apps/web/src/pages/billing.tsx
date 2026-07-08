import {
  createBillingFormatters,
  type BillingPlan,
  type BillingUsageResponse,
} from "@liaoran/shared";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  FileText,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { PlanCatalog } from "@/components/billing/plan-sections";
import { usePlanCatalogActions } from "@/components/billing/use-plan-catalog-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

export default function BillingPage() {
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
            {t("billing.description")}
          </p>
        </div>
        {usage.data ? (
          <Badge className="mt-1 h-6 px-2.5" variant="secondary">
            {PLAN_LABELS[usage.data.entitlement.plan]}
          </Badge>
        ) : null}
      </header>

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
  const { t } = useI18n();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const subscriptionNotice = subscriptionStatusNotice(usage, formatters.date, t);
  const cancellationPending =
    usage.billing.subscription?.cancelAtPeriodEnd === true;
  const [plansOpen, setPlansOpen] = useState(false);
  // Expand the catalog when the upgrade dialog requested it (one-shot,
  // consumed here). Works whether we land fresh or are already mounted —
  // the store flag flip re-renders this component.
  const billingPlansRequested = useUiStore((s) => s.billingPlansRequested);
  const consumeBillingPlans = useUiStore((s) => s.consumeBillingPlans);
  useEffect(() => {
    if (consumeBillingPlans()) setPlansOpen(true);
  }, [billingPlansRequested, consumeBillingPlans]);
  const planActions = usePlanCatalogActions(usage);

  const currentPlanActions = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-expanded={plansOpen}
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
            stats={[]}
            action={currentPlanActions}
          />
        </div>
        {plansOpen ? (
          <PlanCatalog
            actions={planActions}
            className="rounded-xl border border-border bg-card p-4"
            showComparisonTitle
          />
        ) : null}
      </section>

      <SettingsSection title={t("billing.usageSection")}>
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <LinkRow
            to="/settings/billing/usage"
            icon={<Sparkles className="size-4" />}
            title={t("billing.aiUsageAndCredits")}
            description={t("billing.aiUsageSummary")
              .replace(
                "{used}",
                formatters.usd(usage.usage.aiCreditsUsed),
              )
              .replace("{limit}", formatters.usd(usage.quotas.aiCredits))}
          />
        </div>
      </SettingsSection>

      <SettingsSection title={t("billing.recentInvoices")}>
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <FileText className="size-4 shrink-0" />
            <span>{t("billing.noInvoices")}</span>
          </div>
        </div>
      </SettingsSection>
    </div>
  );
}

function SettingsSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <h2 className="text-sm font-medium text-foreground">{title}</h2>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function LinkRow({
  to,
  icon,
  title,
  description,
}: {
  to: string;
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <Link
      to={to}
      className="flex items-center justify-between gap-4 p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          {icon}
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-foreground">{title}</h3>
          <p className="mt-1 text-pretty text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
      <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

function BillingPlanRow({
  title,
  description,
  badge,
  stats,
  action,
  className,
}: {
  title: string;
  description: string;
  badge?: string;
  stats: Array<{ label: string; value?: string }>;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_auto]",
        className,
      )}
    >
      <div className="min-w-0 space-y-4">
        <div className="space-y-1">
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
        </div>
        {stats.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="min-w-0">
                {stat.value ? (
                  <>
                    <div className="text-xs text-muted-foreground">
                      {stat.label}
                    </div>
                    <div className="mt-1 truncate text-sm font-medium text-foreground">
                      {stat.value}
                    </div>
                  </>
                ) : (
                  <div className="flex gap-2 text-sm leading-6 text-muted-foreground">
                    <Check
                      className="mt-1 size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="text-pretty">
                      {stat.label}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : null}
      </div>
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
  if (subscription.status === "canceled" || subscription.status === "cancelled") {
    return t("billing.subscriptionCanceled");
  }
  return usage.entitlement.plan !== "free"
    ? t("billing.subscriptionActive")
    : null;
}
