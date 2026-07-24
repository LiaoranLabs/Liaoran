import { ArrowLeft, ShieldAlert } from "lucide-react";
import { Link, useParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeMe,
  useBackofficeUserDataObjectStatus,
  useBackofficeUserDetail,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";
import {
  DetailSection,
  DoStatusDetail,
  formatBytes,
  formatDate,
  formatNumber,
  formatUsd,
  KeyValue,
  PlanOverrideControl,
  SOURCES,
  WipeUserDataButton,
} from "./backoffice";

// Live-ish DO state while an admin has the page open: alarms, reminder
// queues, and row counts move as the user's schedule fires. Each poll
// also wakes up to 3 agent-run DOs, so keep the cadence modest.
const DO_STATUS_REFRESH_MS = 10_000;

export default function BackofficeUserPage() {
  const { t } = useI18n();
  const { userId } = useParams<{ userId: string }>();
  const me = useBackofficeMe();
  const detail = useBackofficeUserDetail(userId ?? null);

  if (me.isError || !me.data?.admin) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center p-6">
        <div className="max-w-md rounded-lg border bg-muted/20 p-4 text-sm text-muted-foreground">
          <ShieldAlert className="mb-3 h-5 w-5 text-destructive" />
          {t("backoffice.forbidden")}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 lg:p-4">
      <Link
        to="/backoffice"
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {t("backoffice.title")}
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
    </div>
  );
}

function UserDetailBody({
  data,
}: {
  data: NonNullable<
    ReturnType<typeof useBackofficeUserDetail>["data"]
  >;
}) {
  const { t } = useI18n();
  return (
    <>
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold tracking-normal">
          {data.user.email}
        </h1>
        <Badge>{data.entitlement.effectivePlan}</Badge>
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
        <div className="rounded-lg border p-3">
          <DetailSection title={t("backoffice.drawer.identity")}>
            <KeyValue label="User ID" value={data.user.id} />
            <KeyValue
              label="DO id"
              value={
                <code className="break-all font-mono text-xs">
                  {data.user.doId ?? "-"}
                </code>
              }
            />
            <KeyValue label="Created" value={formatDate(data.user.createdAt)} />
            <KeyValue
              label="Last access"
              value={formatDate(data.user.updatedAt)}
            />
          </DetailSection>
        </div>

        <div className="rounded-lg border p-3">
          <DetailSection title={t("backoffice.drawer.entitlement")}>
            <KeyValue label="Baseline" value={data.entitlement.baselinePlan} />
            <KeyValue
              label="Period"
              value={`${formatDate(data.entitlement.currentPeriodStart)} - ${formatDate(data.entitlement.currentPeriodEnd)}`}
            />
            <KeyValue
              label="AI budget"
              value={formatUsd(data.entitlement.quotas.aiCredits)}
            />
            <KeyValue
              label="Auto runs/day"
              value={formatNumber(
                data.entitlement.quotas.agentAutoRunsPerDay,
              )}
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
            <PlanOverrideControl
              key={`${data.user.id}:${data.entitlement.baselinePlan}`}
              userId={data.user.id}
              currentPlan={data.entitlement.baselinePlan}
            />
          </DetailSection>
        </div>

        <div className="rounded-lg border p-3">
          <DetailSection title={t("backoffice.drawer.usage")}>
            <KeyValue
              label="AI spend"
              value={`${formatUsd(data.usage?.aiCreditsUsed)} / ${formatUsd(data.entitlement.quotas.aiCredits)}`}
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
              label="AI runs"
              value={formatNumber(data.usage?.aiRunCount)}
            />
            <KeyValue
              label="Workspace"
              value={formatBytes(data.usage?.workspaceBytesSnapshot)}
            />
            <KeyValue label="Synced" value={formatDate(data.usage?.syncedAt)} />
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
                      {subscription.status} /{" "}
                      {formatDate(subscription.currentPeriodEnd)}
                      {subscription.providerStore
                        ? ` / ${subscription.providerStore}`
                        : ""}
                    </div>
                  </div>
                ))}
              </div>
            </DetailSection>
          </div>
        ) : null}

        <div className="rounded-lg border p-3 lg:col-span-2 xl:col-span-3">
          <DoStatusCard doId={data.user.doId ?? null} />
        </div>

      </div>

      <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-destructive/40 px-3 py-2">
        <span
          className="text-xs text-muted-foreground"
          title="Wipes every task, project, comment, and sync record; the account re-provisions like a fresh signup on next sign-in."
        >
          Danger zone
        </span>
        <WipeUserDataButton userId={data.user.id} email={data.user.email} />
      </div>
    </>
  );
}

function DoStatusCard({ doId }: { doId: string | null }) {
  const { t } = useI18n();
  const query = useBackofficeUserDataObjectStatus(doId, {
    refetchIntervalMs: DO_STATUS_REFRESH_MS,
  });
  return (
    <DetailSection title="DO status">
      {doId == null ? (
        <div className="text-xs text-muted-foreground">No DO.</div>
      ) : query.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : query.isError ? (
        <div className="text-xs text-destructive">
          {t("backoffice.loadFailed")}
        </div>
      ) : (
        <DoStatusDetail status={query.data?.status ?? null} />
      )}
    </DetailSection>
  );
}
