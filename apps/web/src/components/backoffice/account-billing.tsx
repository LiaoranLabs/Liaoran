import {
  subscriptionEndFact,
  sumSubscriptionPayments,
  type BackofficeSubscriptionPayment,
  type BackofficeUserDetailResponse,
} from "@liaoran/shared";
import { EmptyLine, KeyValue, Panel } from "@/components/backoffice/detail";
import { PlanOverrideControl } from "@/components/backoffice/plan-override-control";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatMoney } from "@/lib/backoffice-format";
import { SOURCE_LABELS } from "@/lib/backoffice-filters";
import { useI18n } from "@/lib/i18n";

const DATE_TIMES = { date: formatDate, dateTime: formatDate };
const PAYMENT_COLUMNS = [
  ["backoffice.payments.period", ""],
  ["backoffice.payments.product", ""],
  ["backoffice.filter.provider", ""],
  ["backoffice.payments.amount", "text-right"],
] as const;

export function PaymentsTable({
  payments,
}: {
  payments: BackofficeSubscriptionPayment[];
}) {
  const { t } = useI18n();
  if (payments.length === 0) {
    return <EmptyLine>{t("backoffice.payments.empty")}</EmptyLine>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-xs uppercase text-muted-foreground">
          <tr>
            {PAYMENT_COLUMNS.map(([label, className]) => (
              <th key={label} className={`py-1.5 pr-3 font-medium ${className}`}>
                {t(label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {payments.map((payment) => (
            <tr key={`${payment.provider}-${payment.transactionId}`}>
              <td className="py-1.5 pr-3">
                {formatDate(payment.periodStart)} –{" "}
                {formatDate(payment.periodEnd)}
              </td>
              <td className="py-1.5 pr-3">
                {payment.productId ?? payment.provider}
              </td>
              <td className="py-1.5 pr-3 text-muted-foreground">
                {[payment.provider, payment.store, payment.environment]
                  .filter(Boolean)
                  .join(" / ")}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">
                <span className={payment.refundedAt ? "line-through" : ""}>
                  {formatMoney(payment.amount, payment.currency)}
                </span>
                {payment.refundedAt && (
                  <Badge variant="outline" className="ml-2">
                    {t("backoffice.payments.refunded")}
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AccountBilling({
  data,
}: {
  data: BackofficeUserDetailResponse;
}) {
  const { t } = useI18n();
  const { entitlement, subscriptionPayments } = data;
  return (
    <>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title={t("backoffice.drawer.entitlement")}>
          <KeyValue
            label={t("backoffice.filter.plan")}
            value={
              <span className="capitalize">{entitlement.effectivePlan}</span>
            }
          />
          <KeyValue
            label={t("backoffice.filter.source")}
            value={t(SOURCE_LABELS[entitlement.effectiveSource])}
          />
          {!data.user.deletion && (
            <PlanOverrideControl
              key={`${data.user.id}:${entitlement.baselinePlan}`}
              userId={data.user.id}
              currentPlan={entitlement.baselinePlan}
            />
          )}
        </Panel>
        <Panel title={t("backoffice.column.subscription")}>
          {entitlement.activeSubscriptions.length === 0 ? (
            <EmptyLine>{t("backoffice.overview.noSubscription")}</EmptyLine>
          ) : (
            entitlement.activeSubscriptions.map((subscription) => {
              const end = subscriptionEndFact(subscription, t, DATE_TIMES);
              return (
                <div
                  key={`${subscription.provider}-${subscription.currentPeriodEnd}`}
                  className="text-sm"
                >
                  <div className="font-medium">
                    {[
                      subscription.providerStore ?? subscription.provider,
                      subscription.plan,
                      subscription.interval,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[
                      subscription.status,
                      end
                        ? `${end.label} ${end.value}`
                        : formatDate(subscription.currentPeriodEnd),
                    ].join(" · ")}
                  </div>
                </div>
              );
            })
          )}
        </Panel>
      </div>
      <Panel title={t("backoffice.payments.title")}>
        {sumSubscriptionPayments(subscriptionPayments).map((total) => (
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
        <PaymentsTable payments={subscriptionPayments} />
      </Panel>
    </>
  );
}
