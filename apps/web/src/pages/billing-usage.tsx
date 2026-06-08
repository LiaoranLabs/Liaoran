import type { BillingPlan, BillingUsageResponse } from "@liaoran/shared";
import {
  AlertTriangle,
  CalendarRange,
  CreditCard,
  Database,
  Gauge,
  HardDrive,
  Sparkles,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBillingUsage,
  useOpenBillingPortal,
  useStartBillingCheckout,
} from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { cn, parseUTC } from "@/lib/utils";

const PLAN_LABELS: Record<BillingPlan, string> = {
  free: "Free",
  pro: "Pro",
  max: "Max",
};

export default function BillingUsagePage() {
  const { t, locale } = useI18n();
  const usage = useBillingUsage();

  return (
    <div className="space-y-6 p-6">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Gauge className="size-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight">
                {t("billing.title")}
              </h1>
              <p className="text-sm text-muted-foreground">
                {t("billing.description")}
              </p>
            </div>
          </div>
          {usage.data ? (
            <Badge className="mt-1 h-6 px-2.5" variant="secondary">
              {PLAN_LABELS[usage.data.entitlement.plan]}
            </Badge>
          ) : null}
        </div>
      </div>

      {usage.isLoading ? (
        <BillingUsageSkeleton />
      ) : usage.isError ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="size-5" />
              {t("billing.loadFailed")}
            </CardTitle>
            <CardDescription>
              {usage.error instanceof Error
                ? usage.error.message
                : t("billing.loadFailedDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" variant="outline" onClick={() => usage.refetch()}>
              {t("billing.retry")}
            </Button>
          </CardContent>
        </Card>
      ) : usage.data ? (
        <BillingUsageContent usage={usage.data} locale={locale} />
      ) : null}
    </div>
  );
}

function BillingUsageContent({
  usage,
  locale,
}: {
  usage: BillingUsageResponse;
  locale: string;
}) {
  const { t } = useI18n();
  const checkout = useStartBillingCheckout();
  const portal = useOpenBillingPortal();
  const isPaidMember = usage.entitlement.plan !== "free";
  const checkoutBusy = checkout.isPending || portal.isPending;
  const canStartCheckout =
    !isPaidMember && usage.billing.checkoutAvailable && !checkoutBusy;
  const aiPercent = usagePercent(
    usage.usage.aiCreditsUsed,
    usage.quotas.aiCredits,
  );
  const workspacePercent = usagePercent(
    usage.usage.workspaceBytes,
    usage.quotas.workspaceBytes,
  );
  const formatters = useMemo(() => {
    const integer = new Intl.NumberFormat(locale);
    const bytes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    const wholeBytes = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0,
    });
    const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
    const dateTime = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const usd = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 4,
      maximumFractionDigits: 6,
    });

    return {
      integer: (value: number) => integer.format(value),
      usd: (value: number) => usd.format(value),
      bytes: (value: number, unitIndex: number) =>
        (unitIndex === 0 ? wholeBytes : bytes).format(value),
      date: (value: string) => date.format(parseUTC(value)),
      dateTime: (value: string) => dateTime.format(parseUTC(value)),
    };
  }, [locale]);
  const subscriptionNotice = subscriptionStatusNotice(usage, formatters.date, t);
  async function redirectToCheckout(plan: "pro" | "max") {
    try {
      const { url } = await checkout.mutateAsync(plan);
      window.location.assign(url);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("billing.checkoutFailed"),
      );
    }
  }

  async function redirectToPortal() {
    try {
      const { url } = await portal.mutateAsync();
      window.location.assign(url);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("billing.portalFailed"),
      );
    }
  }

  return (
    <div className="space-y-6">
      {(usage.overLimit.aiCredits || usage.overLimit.workspaceBytes) && (
        <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium">{t("billing.overLimit.title")}</p>
            <p className="text-destructive/85">{t("billing.overLimit.body")}</p>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <UsageCard
          title={t("billing.aiCredits")}
          description={t("billing.aiCreditsDescription")}
          icon={<Sparkles className="size-5" />}
          used={formatters.integer(usage.usage.aiCreditsUsed)}
          limit={formatters.integer(usage.quotas.aiCredits)}
          percent={aiPercent}
          overLimit={usage.overLimit.aiCredits}
        />
        <UsageCard
          title={t("billing.workspace")}
          description={t("billing.workspaceDescription")}
          icon={<HardDrive className="size-5" />}
          used={formatBytes(usage.usage.workspaceBytes, formatters)}
          limit={formatBytes(usage.quotas.workspaceBytes, formatters)}
          percent={workspacePercent}
          overLimit={usage.overLimit.workspaceBytes}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarRange className="size-5 text-primary" />
              {t("billing.period")}
            </CardTitle>
            <CardDescription>{t("billing.periodDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Metric label={t("billing.periodStart")}>
              {formatters.date(usage.entitlement.currentPeriodStart)}
            </Metric>
            <Metric label={t("billing.periodEnd")}>
              {formatters.date(usage.entitlement.currentPeriodEnd)}
            </Metric>
            <Metric label={t("billing.maxFileSize")}>
              {formatBytes(usage.quotas.maxFileBytes, formatters)}
            </Metric>
            <Metric label={t("billing.workspaceSnapshot")}>
              {usage.usage.workspaceSnapshotAt
                ? formatters.dateTime(usage.usage.workspaceSnapshotAt)
                : t("billing.workspaceSnapshotPending")}
            </Metric>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="size-5 text-primary" />
              {t("billing.aiUsageDetail")}
            </CardTitle>
            <CardDescription>{t("billing.aiUsageDetailDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <CompactMetric
              label={t("billing.aiRuns")}
              value={formatters.integer(usage.usage.aiRunCount)}
            />
            <CompactMetric
              label={t("billing.aiCost")}
              value={formatters.usd(usage.usage.aiCost)}
            />
            <CompactMetric
              label={t("billing.aiInputTokens")}
              value={formatters.integer(usage.usage.aiInputTokens)}
            />
            <CompactMetric
              label={t("billing.aiOutputTokens")}
              value={formatters.integer(usage.usage.aiOutputTokens)}
            />
            <CompactMetric
              label={t("billing.aiCacheReadTokens")}
              value={formatters.integer(usage.usage.aiCacheReadTokens)}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("billing.upgrade.title")}</CardTitle>
          <CardDescription>{t("billing.upgrade.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {subscriptionNotice ? (
            <p className="basis-full text-sm text-muted-foreground">
              {subscriptionNotice}
            </p>
          ) : null}
          <Button
            type="button"
            disabled={!canStartCheckout}
            onClick={() => void redirectToCheckout("pro")}
          >
            {checkout.isPending
              ? t("billing.redirecting")
              : t("billing.upgradePro")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canStartCheckout}
            onClick={() => void redirectToCheckout("max")}
          >
            {t("billing.upgradeMax")}
          </Button>
          {usage.billing.portalAvailable ? (
            <Button
              type="button"
              variant="ghost"
              disabled={checkoutBusy}
              onClick={() => void redirectToPortal()}
            >
              <CreditCard className="size-4" />
              {portal.isPending
                ? t("billing.redirecting")
                : t("billing.manageBilling")}
            </Button>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function UsageCard({
  title,
  description,
  icon,
  used,
  limit,
  percent,
  overLimit,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  used: string;
  limit: string;
  percent: number;
  overLimit: boolean;
}) {
  const { t } = useI18n();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex size-8 items-center justify-center rounded-lg",
              overLimit
                ? "bg-destructive/10 text-destructive"
                : "bg-primary/10 text-primary",
            )}
          >
            {icon}
          </span>
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div className="text-2xl font-semibold tracking-tight">{used}</div>
          <div className="pb-1 text-sm text-muted-foreground">
            {t("billing.usedOfLimit").replace("{limit}", limit)}
          </div>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full transition-[width]",
              overLimit ? "bg-destructive" : "bg-primary",
            )}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{formatPercent(percent)}</span>
          {overLimit ? (
            <span className="font-medium text-destructive">
              {t("billing.overLimit.badge")}
            </span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function Metric({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 px-3 py-2">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 break-words text-sm font-medium text-foreground">
        {children}
      </div>
    </div>
  );
}

function CompactMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border pb-3 text-sm last:border-b-0 last:pb-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium text-foreground">{value}</span>
    </div>
  );
}

function BillingUsageSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
      <Skeleton className="h-56 rounded-xl" />
      <Skeleton className="h-32 rounded-xl" />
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
  if (subscription.status === "canceled" || subscription.status === "cancelled") {
    return t("billing.subscriptionCanceled");
  }
  return usage.entitlement.plan !== "free"
    ? t("billing.subscriptionActive")
    : null;
}

function usagePercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.max(0, (used / limit) * 100);
}

function formatPercent(value: number): string {
  return `${Math.round(Math.min(value, 999))}%`;
}

function formatBytes(
  bytes: number,
  formatters: { bytes: (value: number, unitIndex: number) => string },
): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${formatters.bytes(value, unitIndex)} ${units[unitIndex]}`;
}
