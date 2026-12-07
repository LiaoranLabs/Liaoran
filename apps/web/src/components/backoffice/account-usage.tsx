import type { BackofficeUserDetailResponse } from "@liaoran/shared";
import { BackofficeWorkspaceDelete } from "@/components/backoffice/backoffice-workspace-delete";
import { EmptyLine, KeyValue, Panel } from "@/components/backoffice/detail";
import {
  formatBytes,
  formatCredits,
  formatDate,
  formatNumber,
  formatUsd,
} from "@/lib/backoffice-format";
import { useI18n } from "@/lib/i18n";

const HISTORY_COLUMNS = [
  ["backoffice.limits.period", ""],
  ["billing.aiCredits", "text-right"],
  ["backoffice.usage.purchased", "text-right"],
  ["backoffice.usage.runs", "text-right"],
  ["backoffice.usage.cost", "text-right"],
] as const;

export function AccountUsage({ data }: { data: BackofficeUserDetailResponse }) {
  const { t } = useI18n();
  const { user, usage, usageHistory, entitlement } = data;
  return (
    <>
      <Panel title={t("backoffice.drawer.usage")}>
        {usage ? (
          <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
            <KeyValue
              label={t("backoffice.limits.period")}
              value={`${formatDate(usage.periodStart)} – ${formatDate(usage.periodEnd)}`}
            />
            <KeyValue
              label={t("billing.aiCredits")}
              value={`${formatCredits(usage.aiCreditsUsed)} / ${formatCredits(entitlement.quotas.aiCredits)}`}
            />
            <KeyValue
              label={t("backoffice.usage.cost")}
              value={formatUsd(usage.aiCost)}
            />
            <KeyValue
              label={t("backoffice.usage.runs")}
              value={formatNumber(usage.aiRunCount)}
            />
            <KeyValue
              label={t("backoffice.usage.inputTokens")}
              value={formatNumber(usage.aiInputTokens)}
            />
            <KeyValue
              label={t("backoffice.usage.outputTokens")}
              value={formatNumber(usage.aiOutputTokens)}
            />
            <KeyValue
              label={t("billing.aiCacheReadTokens")}
              value={formatNumber(usage.aiCacheReadTokens)}
            />
            <KeyValue
              label={t("backoffice.usage.updated")}
              value={formatDate(usage.updatedAt)}
            />
          </div>
        ) : (
          <EmptyLine>{t("backoffice.usageHistory.empty")}</EmptyLine>
        )}
        <KeyValue
          label={t("backoffice.column.workspace")}
          value={
            <div className="flex flex-wrap items-center gap-2">
              <span>
                {`${formatBytes(usage?.workspaceBytesSnapshot)} / ${formatBytes(entitlement.quotas.workspaceBytes)}`}
              </span>
              {!user.deletion && (
                <BackofficeWorkspaceDelete
                  key={user.id}
                  userId={user.id}
                  label={user.email || user.name || user.id}
                />
              )}
            </div>
          }
        />
      </Panel>
      <Panel title={t("backoffice.usageHistory.title")}>
        {usageHistory.length === 0 ? (
          <EmptyLine>{t("backoffice.usageHistory.empty")}</EmptyLine>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr>
                  {HISTORY_COLUMNS.map(([label, className]) => (
                    <th
                      key={label}
                      className={`py-1.5 pr-3 font-medium ${className}`}
                    >
                      {t(label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {usageHistory.map((period) => (
                  <tr key={period.periodStart}>
                    <td className="py-1.5 pr-3">
                      {formatDate(period.periodStart)} –{" "}
                      {formatDate(period.periodEnd)}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {formatCredits(period.aiCreditsUsed)}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {formatCredits(period.aiPurchasedCreditsUsed)}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {formatNumber(period.aiRunCount)}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {formatUsd(period.aiCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
