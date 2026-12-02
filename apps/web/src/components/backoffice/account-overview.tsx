import {
  subscriptionEndFact,
  type BackofficeUserDetailResponse,
  type TranslationKey,
} from "@liaoran/shared";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { EmptyLine, KeyValue, Panel } from "@/components/backoffice/detail";
import { PaymentsTable } from "@/components/backoffice/account-billing";
import {
  useBackofficeReports,
  useBackofficeSchedules,
  useBackofficeWorkLoop,
} from "@/hooks/use-backoffice";
import {
  formatBytes,
  formatCredits,
  formatDate,
  formatNumber,
} from "@/lib/backoffice-format";
import { SOURCE_LABELS } from "@/lib/backoffice-filters";
import { useI18n } from "@/lib/i18n";

const DATE_TIMES = { date: formatDate, dateTime: formatDate };
const RECENT_PAYMENTS = 5;

function Stat({
  label,
  value,
  detail,
  ratio,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  ratio?: number | null;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      {ratio != null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full bg-primary"
            style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}
          />
        </div>
      )}
      {detail && <div className="text-xs text-muted-foreground">{detail}</div>}
    </div>
  );
}

function usedOf(
  used: number | undefined,
  quota: number | null | undefined,
  format: (value: number | null | undefined) => string,
) {
  return {
    value: (
      <>
        {format(used ?? 0)}
        {quota != null && (
          <span className="text-sm font-normal text-muted-foreground">
            {" / "}
            {format(quota)}
          </span>
        )}
      </>
    ),
    ratio: quota ? (used ?? 0) / quota : null,
  };
}

type Attention = { key: string; text: string; tab?: string };

function useAttention(
  data: BackofficeUserDetailResponse,
  live: boolean,
): Attention[] {
  const { t } = useI18n();
  const userId = data.user.id;
  const workLoop = useBackofficeWorkLoop(live ? userId : "");
  const schedules = useBackofficeSchedules(live ? userId : "", {
    scope: "active",
    limit: 10,
  });
  const reports = useBackofficeReports("open");
  const items: Attention[] = [];
  const count = (key: TranslationKey, value: number) =>
    t(key).replace("{count}", String(value));

  if (data.user.deletion && !data.user.deletion.completedAt) {
    items.push({
      key: "deletion",
      text: t("backoffice.attention.deletion").replace("{date}", () =>
        formatDate(data.user.deletion?.purgeAfter),
      ),
      tab: "deletion",
    });
  }
  if (workLoop.data?.status === "outdated") {
    items.push({
      key: "workLoop",
      text: t("backoffice.attention.workLoop"),
      tab: "schedules",
    });
  }
  const observedAt = schedules.data ? Date.parse(schedules.data.observedAt) : 0;
  const overdue =
    schedules.data?.user.events.filter(
      (event) => event.scheduledAt && Date.parse(event.scheduledAt) < observedAt,
    ).length ?? 0;
  if (overdue > 0) {
    items.push({
      key: "overdue",
      text: count("backoffice.attention.overdue", overdue),
      tab: "schedules",
    });
  }
  const openReports =
    reports.data?.filter((report) => report.userId === userId).length ?? 0;
  if (openReports > 0) {
    items.push({
      key: "reports",
      text: count("backoffice.attention.reports", openReports),
    });
  }
  const troubled = data.entitlement.activeSubscriptions.filter(
    (subscription) => subscription.status !== "active",
  );
  for (const subscription of troubled) {
    items.push({
      key: `subscription-${subscription.provider}`,
      text: t("backoffice.attention.subscription")
        .replace("{provider}", () => subscription.provider)
        .replace("{status}", () => subscription.status),
      tab: "billing",
    });
  }
  return items;
}

export function AccountOverview({
  data,
  live,
}: {
  data: BackofficeUserDetailResponse;
  live: boolean;
}) {
  const { t } = useI18n();
  const { entitlement, usage } = data;
  const subscription = entitlement.activeSubscriptions[0];
  const end = subscription && subscriptionEndFact(subscription, t, DATE_TIMES);
  const credits = usedOf(
    usage?.aiCreditsUsed,
    entitlement.quotas.aiCredits,
    formatCredits,
  );
  const storage = usedOf(
    usage?.workspaceBytesSnapshot,
    entitlement.quotas.workspaceBytes,
    formatBytes,
  );
  const attention = useAttention(data, live);

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label={t("backoffice.filter.plan")}
          value={<span className="capitalize">{entitlement.effectivePlan}</span>}
          detail={t(SOURCE_LABELS[entitlement.effectiveSource])}
        />
        <Stat
          label={t("backoffice.column.subscription")}
          value={
            subscription
              ? (subscription.providerStore ?? subscription.provider)
              : t("backoffice.overview.noSubscription")
          }
          detail={
            subscription &&
            [subscription.interval, end && `${end.label} ${end.value}`]
              .filter(Boolean)
              .join(" · ")
          }
        />
        <Stat
          label={t("backoffice.overview.credits")}
          value={credits.value}
          ratio={credits.ratio}
        />
        <Stat
          label={t("backoffice.overview.storage")}
          value={storage.value}
          ratio={storage.ratio}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title={t("backoffice.attention.title")}>
          {attention.length === 0 ? (
            <EmptyLine>{t("backoffice.attention.none")}</EmptyLine>
          ) : (
            <ul className="space-y-2">
              {attention.map((item) => (
                <li key={item.key} className="flex items-center gap-2 text-sm">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full bg-warning-foreground"
                  />
                  <span className="min-w-0 flex-1">{item.text}</span>
                  <Link
                    to={item.tab ? `?tab=${item.tab}` : "/backoffice/reports"}
                    className="shrink-0 text-xs underline underline-offset-2"
                  >
                    {t("backoffice.attention.open")}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={t("backoffice.limits.title")}>
          <KeyValue
            label={t("backoffice.limits.period")}
            value={`${formatDate(entitlement.currentPeriodStart)} – ${formatDate(entitlement.currentPeriodEnd)}`}
          />
          <KeyValue
            label={t("backoffice.limits.autoRuns")}
            value={formatNumber(entitlement.quotas.agentAutoRunsPerDay)}
          />
          <KeyValue
            label={t("backoffice.limits.maxFile")}
            value={formatBytes(entitlement.quotas.maxFileBytes)}
          />
          <KeyValue
            label={t("backoffice.limits.aiRuns")}
            value={formatNumber(usage?.aiRunCount ?? 0)}
          />
        </Panel>
      </div>

      <Panel
        title={t("backoffice.payments.recent")}
        action={
          data.subscriptionPayments.length > RECENT_PAYMENTS && (
            <Link
              to="?tab=billing"
              className="text-xs underline underline-offset-2"
            >
              {t("backoffice.payments.viewAll")}
            </Link>
          )
        }
      >
        <PaymentsTable
          payments={data.subscriptionPayments.slice(0, RECENT_PAYMENTS)}
        />
      </Panel>
    </>
  );
}
