import {
  createBillingFormatters,
  formatPlanQuota,
  formatPlanCardFeature,
  PLAN_CATALOG,
  type PlanCatalogEntry,
  type PublicPlanLimits,
} from "@liaoran/shared";
import {
  Check,
  CircleCheck,
  Infinity as InfinityIcon,
  Minus,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { usePlanQuotas } from "@/hooks/use-billing-usage";
import type { TranslationKey } from "@/locales";
import { useI18n } from "@/lib/i18n";
import { isExternalHref } from "@/lib/landing-cta";
import { cn } from "@/lib/utils";

export type BillingPlanId = PlanCatalogEntry["id"];

export type PlanAction = {
  href?: string;
  onClick?: (input: { interval: "monthly" | "yearly" }) => void;
  disabled?: boolean;
  hidden?: boolean;
  primary?: boolean;
  labelKey?: TranslationKey;
};

type PlanComparisonRow = {
  labelKey: TranslationKey;

  quotaField?: keyof PublicPlanLimits;
  freeKey?: TranslationKey;
  proKey?: TranslationKey;
  maxKey?: TranslationKey;
};

function rowSupportCount(row: PlanComparisonRow): number {
  if (row.quotaField) return 3;
  return [row.freeKey, row.proKey, row.maxKey].filter(
    (key) => key && key !== "landing.compare.value.noSupport",
  ).length;
}

const baseComparisonRows: PlanComparisonRow[] = [
  {
    labelKey: "landing.compare.row.aiCredits",
    quotaField: "aiCredits",
  },
  {
    labelKey: "landing.compare.row.uploadSize",
    quotaField: "maxFileBytes",
  },
  {
    labelKey: "landing.compare.row.workspaceLimit",
    quotaField: "workspaceBytes",
  },
  {
    labelKey: "landing.compare.row.tasksCount",
    freeKey: "landing.compare.value.tasksFree",
    proKey: "landing.compare.value.unlimited",
    maxKey: "landing.compare.value.unlimited",
  },
  {
    labelKey: "landing.compare.row.skills",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.mcpAccess",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.codeExecution",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.webAccess",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.projectCount",
    freeKey: "landing.compare.value.projectsFree",
    proKey: "landing.compare.value.unlimited",
    maxKey: "landing.compare.value.unlimited",
  },
  {
    labelKey: "landing.compare.row.dailyAutoRuns",
    quotaField: "agentAutoRunsPerDay",
  },
  {
    labelKey: "landing.compare.row.liaoranAgent",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.sandbox",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.noSupport",
    maxKey: "landing.compare.value.support",
  },
];

export const planComparisonRows: PlanComparisonRow[] = [
  ...baseComparisonRows,
].sort((a, b) => rowSupportCount(b) - rowSupportCount(a));

const compareValueIcons: Partial<
  Record<TranslationKey, "unlimited" | "yes" | "no">
> = {
  "landing.compare.value.unlimited": "unlimited",
  "landing.compare.value.support": "yes",
  "landing.compare.value.noSupport": "no",
};

const defaultActionClassName =
  "inline-flex h-9 shrink-0 items-center justify-center rounded-full border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50";

function PlanActionButton({
  action,
  fallbackLabelKey,
  interval,
}: {
  action: PlanAction;
  fallbackLabelKey: TranslationKey;
  interval: "monthly" | "yearly";
}) {
  const { t } = useI18n();
  if (action.hidden) return null;

  const label = t(action.labelKey ?? fallbackLabelKey);
  const className = cn(
    defaultActionClassName,
    action.primary &&
      "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
  );

  if (action.onClick) {
    return (
      <button
        type="button"
        className={className}
        disabled={action.disabled}
        onClick={() => action.onClick?.({ interval })}
      >
        {label}
      </button>
    );
  }

  if (!action.href || action.disabled) {
    return (
      <button type="button" className={className} disabled={action.disabled}>
        {label}
      </button>
    );
  }

  if (isExternalHref(action.href)) {
    return (
      <a href={action.href} className={className}>
        {label}
      </a>
    );
  }

  return (
    <Link to={action.href} className={className}>
      {label}
    </Link>
  );
}

export function PlanCards({
  actions,
  className,
}: {
  actions: Record<BillingPlanId, PlanAction>;
  className?: string;
}) {
  const { t } = useI18n();
  const billedYearlyId = useId();
  const [billedYearly, setBilledYearly] = useState(true);
  return (
    <div className={cn("space-y-4", className)}>
      <div className="flex items-center justify-end gap-2">
        <Switch
          id={billedYearlyId}
          checked={billedYearly}
          onCheckedChange={(checked) => setBilledYearly(checked === true)}
        />
        <Label
          htmlFor={billedYearlyId}
          className="cursor-pointer text-sm font-normal text-muted-foreground"
        >
          {t("landing.plans.billedYearly")}
        </Label>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {PLAN_CATALOG.map((plan) => (
          <PlanCard
            key={plan.id}
            plan={plan}
            action={actions[plan.id]}
            billedYearly={billedYearly}
          />
        ))}
      </div>
    </div>
  );
}

function PlanCard({
  plan,
  action,
  billedYearly,
}: {
  plan: PlanCatalogEntry;
  action: PlanAction;
  billedYearly: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: quotas } = usePlanQuotas();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);

  const featureText = (featureKey: TranslationKey): string =>
    formatPlanCardFeature(
      featureKey,
      t(featureKey),
      quotas,
      plan.id,
      formatters,
      t("billing.unlimited"),
    );
  const hasInterval = Boolean(plan.priceYearlyKey);
  const showYearly = hasInterval && billedYearly;
  const priceKey =
    showYearly && plan.priceYearlyKey ? plan.priceYearlyKey : plan.priceKey;
  const billingKey =
    showYearly && plan.billingYearlyKey
      ? plan.billingYearlyKey
      : plan.billingKey;

  return (
    <article className="flex min-h-full flex-col rounded-lg border border-border bg-background p-5 text-foreground">
      <hgroup>
        <h3 className="text-3xl font-semibold leading-none">
          {t(plan.nameKey)}
        </h3>
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="flex items-baseline gap-1 text-2xl font-semibold leading-none tabular-nums">
            {t(priceKey)}
            {hasInterval ? (
              <span className="text-sm font-normal text-muted-foreground">
                {t("landing.plans.perMonthSuffix")}
              </span>
            ) : null}
          </p>
          <PlanActionButton
            action={action}
            fallbackLabelKey={plan.ctaKey}
            interval={showYearly ? "yearly" : "monthly"}
          />
        </div>
      </hgroup>

      <p className="mt-4 text-pretty text-sm leading-6 text-muted-foreground">
        {t(billingKey)}
      </p>

      <ul className="mt-6 flex flex-1 flex-col gap-4">
        {(plan.inheritsKey
          ? [plan.inheritsKey, ...plan.featureKeys]
          : plan.featureKeys
        ).map((featureKey) => (
          <li key={featureKey} className="flex gap-3 text-sm leading-6">
            <CircleCheck
              className="mt-1 size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="text-pretty text-muted-foreground">
              {featureText(featureKey)}
            </span>
          </li>
        ))}
      </ul>
    </article>
  );
}

function CompareValue({ valueKey }: { valueKey: TranslationKey }) {
  const { t } = useI18n();
  const icon = compareValueIcons[valueKey];

  if (!icon) {
    return <>{t(valueKey)}</>;
  }

  const Icon =
    icon === "unlimited" ? InfinityIcon : icon === "yes" ? Check : Minus;

  return (
    <>
      <Icon
        className={cn(
          "mx-auto size-4",
          icon === "no" ? "text-muted-foreground/40" : "text-foreground",
        )}
        aria-hidden="true"
      />
      <span className="sr-only">{t(valueKey)}</span>
    </>
  );
}

export function PlanFeatureComparison({
  className,
  showNote = true,
}: {
  className?: string;
  showNote?: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: quotas } = usePlanQuotas();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);

  return (
    <div className={className}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
          <thead className="bg-background">
            <tr className="bg-background shadow-[0_1px_0_var(--color-border)]">
              <th className="w-[240px] bg-background px-4 py-4 text-left text-xs font-medium uppercase text-muted-foreground sm:w-[320px]">
                {t("landing.compare.tableFeature")}
              </th>
              {PLAN_CATALOG.map((plan) => (
                <th
                  key={plan.nameKey}
                  className="w-[160px] bg-background px-4 py-4 text-center text-sm font-medium text-foreground sm:w-[190px]"
                >
                  {t(plan.nameKey)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {planComparisonRows.map((row) => {
              const quotaField = row.quotaField;
              return (
                <tr key={row.labelKey}>
                  <td className="bg-background px-4 py-4 text-left font-medium leading-6 text-foreground">
                    {t(row.labelKey)}
                  </td>
                  {quotaField
                    ? PLAN_CATALOG.map((plan) => (
                        <td
                          key={`${row.labelKey}-${plan.id}`}
                          className="px-4 py-4 text-center leading-6 text-muted-foreground tabular-nums"
                        >
                          {formatPlanQuota(
                            quotas,
                            plan.id,
                            quotaField,
                            formatters,
                            t("billing.unlimited"),
                          )}
                        </td>
                      ))
                    : [row.freeKey, row.proKey, row.maxKey].map(
                        (valueKey, index) => (
                          <td
                            key={`${row.labelKey}-${valueKey}-${index}`}
                            className="px-4 py-4 text-center leading-6 text-muted-foreground tabular-nums"
                          >
                            {valueKey ? (
                              <CompareValue valueKey={valueKey} />
                            ) : null}
                          </td>
                        ),
                      )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {showNote ? (
        <p className="mt-4 text-xs leading-5 text-muted-foreground">
          {t("landing.compare.tableNote")}
        </p>
      ) : null}
    </div>
  );
}

export function PlanCatalog({
  actions,
  className,
}: {
  actions: Record<BillingPlanId, PlanAction>;
  className?: string;
}) {
  const { t } = useI18n();

  return (
    <div className={cn("space-y-10", className)}>
      <div className="space-y-3">
        <PlanCards actions={actions} />
        <p className="text-sm text-muted-foreground">
          {t("billing.catalog.topupNote")}
        </p>
      </div>
      <section className="space-y-6">
        <h2 className="text-2xl font-semibold text-foreground">
          {t("landing.compare.title")}
        </h2>
        <PlanFeatureComparison />
      </section>
    </div>
  );
}
