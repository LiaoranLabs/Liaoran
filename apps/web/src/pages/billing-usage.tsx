import {
  createBillingFormatters,
  formatBillingPeriod,
  formatBytes,
  formatQuotaBytes,
  type BillingUsageResponse,
} from "@liaoran/shared";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  HardDrive,
  Info,
  Sparkles,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export default function BillingUsagePage() {
  const { t, locale } = useI18n();
  const usage = useBillingUsage();

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Button
            render={<Link to="/settings/billing" />}
            variant="ghost"
            size="sm"
            className="-ml-2 mb-2"
          >
            <ChevronLeft className="size-4" />
            {t("billing.backToBilling")}
          </Button>
          <h1 className="text-2xl font-semibold text-foreground">
            {t("billing.usagePageTitle")}
          </h1>
          <p className="mt-2 max-w-2xl text-pretty text-sm leading-6 text-muted-foreground">
            {t("billing.usagePageDescription")}
          </p>
        </div>
      </header>

      {usage.isLoading ? (
        <BillingUsageSkeleton />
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
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const period = formatBillingPeriod(usage.entitlement, formatters);
  const aiCreditLimit = formatters.credits(usage.quotas.aiCredits);
  const aiCreditUsed = formatters.credits(usage.usage.aiCreditsUsed);
  const aiCreditRemaining = formatters.credits(
    Math.max(usage.quotas.aiCredits - usage.usage.aiCreditsUsed, 0),
  );
  const workspaceLimit = formatQuotaBytes(
    usage.quotas.workspaceBytes,
    formatters,
    t("billing.unlimited"),
  );
  const workspaceUsed = formatBytes(usage.usage.workspaceBytes, formatters);
  const aiPercent = usagePercent(
    usage.usage.aiCreditsUsed,
    usage.quotas.aiCredits,
  );
  const workspacePercent = usagePercent(
    usage.usage.workspaceBytes,
    usage.quotas.workspaceBytes,
  );

  return (
    <div className="space-y-8">
      {(usage.overLimit.aiCredits || usage.overLimit.workspaceBytes) && (
        <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium">{t("billing.overLimit.title")}</p>
            <p className="text-destructive/85">{t("billing.overLimit.body")}</p>
          </div>
        </div>
      )}

      <SettingsSection
        title={t("billing.creditsSection")}
        action={
          <Button type="button" variant="outline" disabled>
            {t("billing.addCredits")}
          </Button>
        }
      >
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <ListRow
            title={t("billing.aiCredits")}
            value={t("billing.workspaceCreditsAvailable").replace(
              "{amount}",
              aiCreditRemaining,
            )}
          />
          <ListRow
            className="border-t border-border"
            title={t("billing.automaticReload")}
            description={t("billing.automaticReloadDescription")}
            value={
              <Button type="button" variant="outline" disabled>
                {t("billing.enable")}
              </Button>
            }
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("billing.breakdown")}
        action={
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled>
              {t("billing.week")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              disabled
              aria-label={t("billing.previousPeriod")}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span className="min-w-0 text-sm text-muted-foreground">
              {period.start} - {period.end}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              disabled
              aria-label={t("billing.nextPeriod")}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        }
      >
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <UsageListRow
            icon={<Sparkles className="size-4" />}
            title={t("billing.aiUsageAndCredits")}
            description={t("billing.aiUsageSummary")
              .replace("{used}", aiCreditUsed)
              .replace("{limit}", aiCreditLimit)}
            percent={aiPercent}
            overLimit={usage.overLimit.aiCredits}
            detail={formatPercent(aiPercent)}
          />
          <UsageListRow
            className="border-t border-border"
            icon={<HardDrive className="size-4" />}
            title={t("billing.workspaceUsage")}
            description={t("billing.workspaceUsageSummary")
              .replace("{used}", workspaceUsed)
              .replace("{limit}", workspaceLimit)}
            percent={workspacePercent}
            overLimit={usage.overLimit.workspaceBytes}
            detail={formatPercent(workspacePercent)}
          />
          <InfoGrid className="border-t border-border">
            <CompactMetric
              label={t("billing.aiRuns")}
              value={formatters.integer(usage.usage.aiRunCount)}
            />
            <CompactMetric
              label={t("billing.aiDecisions")}
              value={formatters.integer(usage.usage.aiDecisionCount)}
            />
            <CompactMetric
              label={t("billing.aiDecisionCost")}
              value={formatters.usd(usage.usage.aiDecisionCost)}
            />
            <CompactMetric
              label={t("billing.aiDecisionCredits")}
              value={formatters.credits(usage.usage.aiDecisionCredits)}
            />
            <CompactMetric
              label={t("billing.aiCreditsUsed")}
              value={aiCreditUsed}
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
            <CompactMetric
              label={t("billing.workspaceSnapshot")}
              value={
                usage.usage.workspaceSnapshotAt
                  ? formatters.dateTime(usage.usage.workspaceSnapshotAt)
                  : t("billing.workspaceSnapshotPending")
              }
            />
          </InfoGrid>
        </div>
      </SettingsSection>

      <SettingsSection title={t("billing.history")}>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">
            {t("billing.noUsageYet")}
          </p>
        </div>
      </SettingsSection>
    </div>
  );
}

function SettingsSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">{title}</h2>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function ListRow({
  title,
  description,
  value,
  className,
}: {
  title: string;
  description?: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("flex items-center justify-between gap-4 p-4", className)}
    >
      <div className="min-w-0">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {description ? (
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      <div className="shrink-0 text-sm font-medium text-foreground">
        {value}
      </div>
    </div>
  );
}

function UsageListRow({
  icon,
  title,
  description,
  percent,
  overLimit,
  detail,
  className,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  percent: number;
  overLimit: boolean;
  detail: string;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={cn("grid gap-4 p-4 sm:grid-cols-[1fr_12rem]", className)}>
      <div className="flex min-w-0 gap-3">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg",
            overLimit
              ? "bg-destructive/10 text-destructive"
              : "bg-muted text-muted-foreground",
          )}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
            {overLimit ? (
              <Badge variant="destructive">
                {t("billing.overLimit.badge")}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-pretty text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full",
              overLimit ? "bg-destructive" : "bg-primary",
            )}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
        <span className="w-11 shrink-0 text-right text-sm tabular-nums text-muted-foreground">
          {detail}
        </span>
      </div>
    </div>
  );
}

function InfoGrid({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid gap-0 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {children}
    </div>
  );
}

function CompactMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border-b border-border p-4 sm:border-r sm:last:border-r-0 lg:[&:nth-child(3n)]:border-r-0">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Info className="size-3" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 truncate text-sm font-medium text-foreground">
        {value}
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

function BillingUsageSkeleton() {
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <Skeleton className="h-5 w-28 rounded-lg" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
      <div className="space-y-4">
        <Skeleton className="h-5 w-28 rounded-lg" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    </div>
  );
}

function usagePercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.max(0, (used / limit) * 100);
}

function formatPercent(value: number): string {
  return `${Math.round(Math.min(value, 999))}%`;
}
