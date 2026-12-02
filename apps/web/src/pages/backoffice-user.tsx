import { ArrowLeft } from "lucide-react";
import {
  accountDeletionStatus,
  subscriptionEndFact,
  sumSubscriptionPayments,
  type BackofficeSubscriptionPayment,
  type BackofficeUsage,
  type BillingSubscriptionSummary,
} from "@liaoran/shared";
import { Link, useParams } from "react-router";
import { AccountStatusBadge } from "@/components/backoffice/account-status-badge";
import { AccountDeletionControl } from "@/components/backoffice/account-deletion-control";
import { BackofficeSandboxes } from "@/components/backoffice/backoffice-sandboxes";
import { BackofficeSchedules } from "@/components/backoffice/backoffice-schedules";
import { BackofficeShell } from "@/components/backoffice/backoffice-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeUserDetail,
  useBackofficeWorkLoop,
  useSyncBackofficeWorkLoop,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";
import {
  formatBytes,
  formatDate,
  formatNumber,
  formatCredits,
  formatMoney,
  formatUsd,
} from "@/lib/backoffice-format";
import {
  DetailSection,
  KeyValue,
  PlanOverrideControl,
  SOURCES,
} from "./backoffice";

export default function BackofficeUserPage() {
  const { t } = useI18n();
  const { userId } = useParams<{ userId: string }>();
  const detail = useBackofficeUserDetail(userId ?? null);

  return (
    <BackofficeShell>
      <Link
        to="/backoffice"
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {t("backoffice.nav.accounts")}
      </Link>

      {detail.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-8 w-96" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : detail.isError || !detail.data ? (
        <div className="rounded-lg border p-4 text-sm text-destructive">
          {t("backoffice.loadFailed")}
        </div>
      ) : (
        <UserDetailBody data={detail.data} />
      )}
    </BackofficeShell>
  );
}

function UserDetailBody({
  data,
}: {
  data: NonNullable<ReturnType<typeof useBackofficeUserDetail>["data"]>;
}) {
  const { t } = useI18n();
  return (
    <>
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold tracking-normal">
          {data.user.email || data.user.name || data.user.id}
        </h1>
        <Badge>{data.entitlement.effectivePlan}</Badge>
        <Badge variant="outline">
          {t(
            data.user.kind === "organization"
              ? "spaces.organization"
              : "spaces.personal",
          )}
        </Badge>
        <AccountStatusBadge deletion={data.user.deletion} />
        <Badge variant="secondary">
          {t(SOURCES[data.entitlement.effectiveSource])}
        </Badge>
        {data.user.name ? (
          <span className="text-sm text-muted-foreground">
            {data.user.name}
          </span>
        ) : null}
      </header>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <AccountIdentityCard user={data.user} />

        <div className="rounded-lg border p-3">
          <DetailSection title={t("backoffice.drawer.entitlement")}>
            <KeyValue label="Baseline" value={data.entitlement.baselinePlan} />
            <KeyValue
              label="Usage period"
              value={`${formatDate(data.entitlement.currentPeriodStart)} - ${formatDate(data.entitlement.currentPeriodEnd)}`}
            />
            <KeyValue
              label={t("billing.aiCredits")}
              value={formatCredits(data.entitlement.quotas.aiCredits)}
            />
            <KeyValue
              label="Auto runs/day"
              value={formatNumber(data.entitlement.quotas.agentAutoRunsPerDay)}
            />
            <KeyValue
              label="Workspace"
              value={formatBytes(data.entitlement.quotas.workspaceBytes)}
            />
            <KeyValue
              label="Max file"
              value={formatBytes(data.entitlement.quotas.maxFileBytes)}
            />
            {data.entitlement.activeSubscriptions.length === 0 ? (
              <KeyValue
                label={t("backoffice.column.subscription")}
                value="none"
              />
            ) : null}
            {!data.user.deletion && (
              <PlanOverrideControl
                key={`${data.user.id}:${data.entitlement.baselinePlan}`}
                userId={data.user.id}
                currentPlan={data.entitlement.baselinePlan}
              />
            )}
          </DetailSection>
        </div>

        <div className="rounded-lg border p-3">
          <DetailSection title={t("backoffice.drawer.usage")}>
            {data.usage ? (
              <KeyValue label="Period" value={usagePeriod(data.usage)} />
            ) : null}
            <KeyValue
              label={t("billing.aiUsageAndCredits")}
              value={`${formatCredits(data.usage?.aiCreditsUsed)} / ${formatCredits(data.entitlement.quotas.aiCredits)}`}
            />
            <KeyValue
              label="AI cost (USD)"
              value={formatUsd(data.usage?.aiCost)}
            />
            <KeyValue
              label="Input tokens"
              value={formatNumber(data.usage?.aiInputTokens)}
            />
            <KeyValue
              label="Output tokens"
              value={formatNumber(data.usage?.aiOutputTokens)}
            />
            <KeyValue
              label={t("billing.aiCacheReadTokens")}
              value={formatNumber(data.usage?.aiCacheReadTokens)}
            />
            <KeyValue
              label="AI runs"
              value={formatNumber(data.usage?.aiRunCount)}
            />
            <KeyValue
              label="Workspace"
              value={formatBytes(data.usage?.workspaceBytesSnapshot)}
            />
            <KeyValue
              label="Updated"
              value={formatDate(data.usage?.updatedAt)}
            />
          </DetailSection>
        </div>

        {data.entitlement.activeSubscriptions.length > 0 ? (
          <div className="rounded-lg border p-3">
            <DetailSection title={t("backoffice.column.subscription")}>
              <div className="space-y-2">
                {data.entitlement.activeSubscriptions.map((subscription) => (
                  <div
                    key={`${subscription.provider}-${subscription.currentPeriodEnd}`}
                    className="rounded-md border p-2 text-sm"
                  >
                    <div className="font-medium">
                      {subscription.provider} / {subscription.plan}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {subscriptionLine(subscription, t)}
                    </div>
                  </div>
                ))}
              </div>
            </DetailSection>
          </div>
        ) : null}

        <UsageHistory periods={data.usageHistory} />

        <SubscriptionHistory payments={data.subscriptionPayments} />

        {["active", "pending"].includes(
          accountDeletionStatus(data.user.deletion),
        ) && (
          <>
            <div className="rounded-lg border p-3">
              <DetailSection title={t("backoffice.workLoop.title")}>
                <WorkLoopControl
                  userId={data.user.id}
                  readOnly={Boolean(data.user.deletion)}
                />
              </DetailSection>
            </div>
            <div className="rounded-lg border p-3 lg:col-span-2">
              <DetailSection title={t("backoffice.sandboxes.title")}>
                <BackofficeSandboxes
                  userId={data.user.id}
                  readOnly={Boolean(data.user.deletion)}
                />
              </DetailSection>
            </div>
            <div className="rounded-lg border p-3 lg:col-span-2 xl:col-span-3">
              <BackofficeSchedules
                key={data.user.id}
                userId={data.user.id}
                readOnly={Boolean(data.user.deletion)}
              />
            </div>
          </>
        )}
      </div>
    </>
  );
}

const DATE_TIMES = { date: formatDate, dateTime: formatDate };

function subscriptionLine(
  subscription: BillingSubscriptionSummary,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const end = subscriptionEndFact(subscription, t, DATE_TIMES);
  return [
    subscription.status,
    end
      ? `${end.label} ${end.value}`
      : formatDate(subscription.currentPeriodEnd),
    subscription.providerStore,
  ]
    .filter(Boolean)
    .join(" / ");
}

function usagePeriod(usage: BackofficeUsage): string {
  return `${formatDate(usage.periodStart)} - ${formatDate(usage.periodEnd)}`;
}

function UsageHistory({ periods }: { periods: BackofficeUsage[] }) {
  const { t } = useI18n();
  return (
    <div className="rounded-lg border p-3 lg:col-span-2 xl:col-span-3">
      <DetailSection title={t("backoffice.usageHistory.title")}>
        {periods.length === 0 ? (
          <div className="text-sm text-muted-foreground">
            {t("backoffice.usageHistory.empty")}
          </div>
        ) : (
          <div className="space-y-2">
            {periods.map((period) => (
              <div
                key={period.periodStart}
                className="flex items-start justify-between gap-3 rounded-md border p-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="break-words font-medium">
                    {usagePeriod(period)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[
                      `AI runs ${formatNumber(period.aiRunCount)}`,
                      `AI cost ${formatUsd(period.aiCost)}`,
                      period.aiPurchasedCreditsUsed > 0 &&
                        `Purchased ${formatCredits(period.aiPurchasedCreditsUsed)}`,
                    ]
                      .filter(Boolean)
                      .join(" / ")}
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  {formatCredits(period.aiCreditsUsed)}
                </div>
              </div>
            ))}
          </div>
        )}
      </DetailSection>
    </div>
  );
}

function SubscriptionHistory({
  payments,
}: {
  payments: BackofficeSubscriptionPayment[];
}) {
  const { t } = useI18n();
  return (
    <div className="rounded-lg border p-3 lg:col-span-2 xl:col-span-3">
      <DetailSection title={t("backoffice.payments.title")}>
        {payments.length === 0 ? (
          <div className="text-sm text-muted-foreground">
            {t("backoffice.payments.empty")}
          </div>
        ) : (
          <div className="space-y-2">
            {sumSubscriptionPayments(payments).map((total) => (
              <div
                key={`${total.environment}-${total.currency}`}
                className="text-sm"
              >
                {t("backoffice.payments.total")
                  .replace("{count}", String(total.count))
                  .replace("{amount}", () =>
                    formatMoney(total.amount, total.currency),
                  )}
                <span className="text-muted-foreground">
                  {" / "}
                  {total.environment}
                </span>
              </div>
            ))}
            {payments.map((payment) => (
              <div
                key={`${payment.provider}-${payment.transactionId}`}
                className="flex items-start justify-between gap-3 rounded-md border p-2 text-sm"
              >
                <div className="min-w-0">
                  <div className="break-words font-medium">
                    {payment.productId ?? payment.provider}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[payment.provider, payment.store, payment.environment]
                      .filter(Boolean)
                      .join(" / ")}
                    {" / "}
                    {formatDate(payment.periodStart)} -{" "}
                    {formatDate(payment.periodEnd)}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={payment.refundedAt ? "line-through" : ""}>
                    {formatMoney(payment.amount, payment.currency)}
                  </div>
                  {payment.refundedAt ? (
                    <Badge variant="outline">
                      {t("backoffice.payments.refunded")}
                    </Badge>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </DetailSection>
    </div>
  );
}

const WORK_LOOP_STATUS_KEYS = {
  missing: "backoffice.workLoop.missing",
  outdated: "backoffice.workLoop.outdated",
  current: "backoffice.workLoop.current",
} as const;

function AccountIdentityCard({
  user,
}: {
  user: NonNullable<ReturnType<typeof useBackofficeUserDetail>["data"]>["user"];
}) {
  const { t } = useI18n();
  return (
    <div className="rounded-lg border p-3">
      <DetailSection title={t("backoffice.drawer.identity")}>
        <KeyValue label="User ID" value={user.id} />
        {user.ownerUserId ? (
          <KeyValue
            label={t("spaces.owner")}
            value={
              <Link
                to={`/backoffice/users/${encodeURIComponent(user.ownerUserId)}`}
                className="underline underline-offset-2"
              >
                {user.ownerEmail ?? user.ownerUserId}
              </Link>
            }
          />
        ) : null}
        <KeyValue
          label={t("backoffice.accountStatus")}
          value={<AccountStatusBadge deletion={user.deletion} />}
        />
        {user.deletion && (
          <>
            <KeyValue
              label={t("backoffice.deletion.requestedAt")}
              value={formatDate(user.deletion.requestedAt)}
            />
            <KeyValue
              label={t("backoffice.deletion.purgeAfter")}
              value={formatDate(user.deletion.purgeAfter)}
            />
            {user.deletion.processingAt && (
              <KeyValue
                label={t("backoffice.deletion.processingAt")}
                value={formatDate(user.deletion.processingAt)}
              />
            )}
            {user.deletion.completedAt && (
              <KeyValue
                label={t("backoffice.deletion.completedAt")}
                value={formatDate(user.deletion.completedAt)}
              />
            )}
          </>
        )}
        {user.deletion && !user.deletion.completedAt && (
          <AccountDeletionControl
            key={user.id}
            userId={user.id}
            email={user.email || user.name || user.id}
            processing={Boolean(user.deletion.processingAt)}
          />
        )}
        <KeyValue
          label="DO id"
          value={
            <code className="break-all font-mono text-xs">
              {user.doId ?? "-"}
            </code>
          }
        />
        <KeyValue label="Created" value={formatDate(user.createdAt)} />
        <KeyValue label="Last access" value={formatDate(user.updatedAt)} />
      </DetailSection>
    </div>
  );
}

function WorkLoopStatus({
  status,
  isError,
}: {
  status: keyof typeof WORK_LOOP_STATUS_KEYS | undefined;
  isError: boolean;
}) {
  const { t } = useI18n();
  if (status) {
    return (
      <Badge variant={status === "current" ? "secondary" : "default"}>
        {t(WORK_LOOP_STATUS_KEYS[status])}
      </Badge>
    );
  }
  if (isError) {
    return (
      <span className="text-destructive">{t("backoffice.loadFailed")}</span>
    );
  }
  return <Skeleton className="h-5 w-20" />;
}

function WorkLoopControl({
  userId,
  readOnly,
}: {
  userId: string;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const workLoop = useBackofficeWorkLoop(userId);
  const sync = useSyncBackofficeWorkLoop(userId);
  const status = workLoop.data?.status;

  function onSync() {
    if (!window.confirm(t("backoffice.workLoop.confirm"))) return;
    sync.mutate(undefined, {
      onError: () => window.alert(t("backoffice.workLoop.failed")),
    });
  }

  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">
        {t("backoffice.workLoop.status")}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <WorkLoopStatus status={status} isError={workLoop.isError} />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readOnly || status !== "outdated" || sync.isPending}
          onClick={onSync}
        >
          {sync.isPending
            ? t("backoffice.workLoop.syncing")
            : t("backoffice.workLoop.sync")}
        </Button>
      </div>
    </div>
  );
}
