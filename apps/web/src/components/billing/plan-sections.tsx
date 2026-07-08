import {
  createBillingFormatters,
  formatQuotaBytes,
  type BillingFormatters,
} from "@liaoran/shared";
import { Check, CircleCheck, Infinity as InfinityIcon, Minus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  usePlanQuotas,
  type PlanQuotaLimits,
  type PlanQuotasResponse,
} from "@/hooks/use-billing-usage";
import type { TranslationKey } from "@/locales";
import { useI18n } from "@/lib/i18n";
import { isExternalHref } from "@/lib/landing-cta";
import { cn } from "@/lib/utils";

export type BillingPlanId = "free" | "pro" | "max";

export type PlanAction = {
  href?: string;
  onClick?: (input: { interval: "monthly" | "yearly" }) => void;
  disabled?: boolean;
  hidden?: boolean;
  labelKey?: TranslationKey;
};

export const planColumns: Array<{
  id: BillingPlanId;
  nameKey: TranslationKey;
  priceKey: TranslationKey;
  priceYearlyKey?: TranslationKey;
  billingKey: TranslationKey;
  billingYearlyKey?: TranslationKey;
  ctaKey: TranslationKey;
  featureKeys: TranslationKey[];
}> = [
  {
    id: "free",
    nameKey: "landing.plans.free.name",
    priceKey: "landing.plans.free.price",
    billingKey: "landing.plans.free.billing",
    ctaKey: "landing.plans.free.cta",
    featureKeys: [
      "landing.plans.free.uploadSize",
      "landing.plans.free.workspaceLimit",
      "landing.plans.free.tasksCount",
      "landing.plans.free.projectCount",
      "landing.plans.free.liaoranAgent",
      "landing.plans.free.triageIntelligence",
      "landing.plans.free.agentPlatform",
    ],
  },
  {
    id: "pro",
    nameKey: "landing.plans.pro.name",
    priceKey: "landing.plans.pro.price",
    priceYearlyKey: "landing.plans.pro.priceYearly",
    billingKey: "landing.plans.pro.billing",
    billingYearlyKey: "landing.plans.pro.billingYearly",
    ctaKey: "landing.plans.pro.cta",
    featureKeys: [
      "landing.plans.pro.includes",
      "landing.plans.pro.uploadSize",
      "landing.plans.pro.workspaceLimit",
      "landing.plans.pro.tasksCount",
      "landing.plans.pro.skills",
      "landing.plans.pro.mcpAccess",
      "landing.plans.pro.codeExecution",
      "landing.plans.pro.webAccess",
      "landing.plans.pro.projectCount",
      "landing.plans.pro.liaoranAgent",
      "landing.plans.pro.customAgent",
      "landing.plans.pro.triageIntelligence",
      "landing.plans.pro.agentPlatform",
    ],
  },
  {
    id: "max",
    nameKey: "landing.plans.max.name",
    priceKey: "landing.plans.max.price",
    priceYearlyKey: "landing.plans.max.priceYearly",
    billingKey: "landing.plans.max.billing",
    billingYearlyKey: "landing.plans.max.billingYearly",
    ctaKey: "landing.plans.max.cta",
    featureKeys: [
      "landing.plans.max.includes",
      "landing.plans.max.uploadSize",
      "landing.plans.max.workspaceLimit",
      "landing.plans.max.tasksCount",
      "landing.plans.max.skills",
      "landing.plans.max.mcpAccess",
      "landing.plans.max.codeExecution",
      "landing.plans.max.webAccess",
      "landing.plans.max.projectCount",
      "landing.plans.max.liaoranAgent",
      "landing.plans.max.customAgent",
      "landing.plans.max.triageIntelligence",
      "landing.plans.max.agentPlatform",
      "landing.plans.max.sandbox",
    ],
  },
];

// Plan-card feature rows whose "{size}" placeholder is filled from the
// live quota config (GET /billing/plans) instead of a hardcoded string.
const PLAN_CARD_SIZE_FIELD: Partial<
  Record<TranslationKey, keyof PlanQuotaLimits>
> = {
  "landing.plans.free.uploadSize": "maxFileBytes",
  "landing.plans.free.workspaceLimit": "workspaceBytes",
  "landing.plans.pro.uploadSize": "maxFileBytes",
  "landing.plans.pro.workspaceLimit": "workspaceBytes",
  "landing.plans.max.uploadSize": "maxFileBytes",
  "landing.plans.max.workspaceLimit": "workspaceBytes",
};

// One quota cell: the formatted plan limit, or a placeholder while the
// public /billing/plans config is still loading.
function formatPlanQuota(
  quotas: PlanQuotasResponse | undefined,
  plan: BillingPlanId,
  field: keyof PlanQuotaLimits,
  formatters: BillingFormatters,
  unlimitedLabel: string,
): string {
  if (!quotas) return "…";
  const limits = quotas[plan];
  // A per-file cap that meets or exceeds the whole workspace is no real
  // cap — the storage total is the binding limit — so show it as unlimited.
  if (field === "maxFileBytes" && limits.maxFileBytes >= limits.workspaceBytes) {
    return unlimitedLabel;
  }
  return formatQuotaBytes(limits[field], formatters, unlimitedLabel);
}

type PlanComparisonRow = {
  labelKey: TranslationKey;
  // When set, the row's cells render each plan's quota (from config)
  // instead of a static translation key.
  bytesField?: keyof PlanQuotaLimits;
  freeKey?: TranslationKey;
  proKey?: TranslationKey;
  maxKey?: TranslationKey;
};

export const planComparisonRows: PlanComparisonRow[] = [
  {
    labelKey: "landing.compare.row.uploadSize",
    bytesField: "maxFileBytes",
  },
  {
    labelKey: "landing.compare.row.workspaceLimit",
    bytesField: "workspaceBytes",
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
    freeKey: "landing.compare.value.noSupport",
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
    labelKey: "landing.compare.row.liaoranAgent",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.customAgent",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.triageIntelligence",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.agentPlatform",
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

const compareValueIcons: Partial<
  Record<TranslationKey, "unlimited" | "yes" | "no">
> = {
  "landing.compare.value.unlimited": "unlimited",
  "landing.compare.value.support": "yes",
  "landing.compare.value.noSupport": "no",
};

const defaultActionClassName =
  "inline-flex h-10 items-center justify-center rounded-full border border-border bg-background px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50";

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

  if (action.onClick) {
    return (
      <button
        type="button"
        className={cn(defaultActionClassName, "w-full")}
        disabled={action.disabled}
        onClick={() => action.onClick?.({ interval })}
      >
        {label}
      </button>
    );
  }

  if (!action.href || action.disabled) {
    return (
      <button
        type="button"
        className={cn(defaultActionClassName, "w-full")}
        disabled={action.disabled}
      >
        {label}
      </button>
    );
  }

  if (isExternalHref(action.href)) {
    return (
      <a href={action.href} className={cn(defaultActionClassName, "w-full")}>
        {label}
      </a>
    );
  }

  return (
    <Link to={action.href} className={cn(defaultActionClassName, "w-full")}>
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
  return (
    <div className={cn("grid gap-4 md:grid-cols-3", className)}>
      {planColumns.map((plan) => (
        <PlanCard key={plan.id} plan={plan} action={actions[plan.id]} />
      ))}
    </div>
  );
}

function PlanCard({
  plan,
  action,
}: {
  plan: (typeof planColumns)[number];
  action: PlanAction;
}) {
  const { t, locale } = useI18n();
  const { data: quotas } = usePlanQuotas();
  const formatters = useMemo(() => createBillingFormatters(locale), [locale]);
  const billedYearlyId = useId();
  const [billedYearly, setBilledYearly] = useState(true);

  const featureText = (featureKey: TranslationKey): string => {
    const field = PLAN_CARD_SIZE_FIELD[featureKey];
    if (!field) return t(featureKey);
    const size = formatPlanQuota(
      quotas,
      plan.id,
      field,
      formatters,
      t("billing.unlimited"),
    );
    return t(featureKey).replace("{size}", size);
  };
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
        <p className="mt-4 flex items-baseline gap-1 text-2xl font-semibold leading-none tabular-nums">
          {t(priceKey)}
          {hasInterval ? (
            <span className="text-sm font-normal text-muted-foreground">
              {t("landing.plans.perMonthSuffix")}
            </span>
          ) : null}
          {hasInterval ? (
            <span className="ml-2 text-sm font-normal leading-6 text-muted-foreground">
              {t(billingKey)}
            </span>
          ) : null}
        </p>
      </hgroup>

      {!hasInterval ? (
        <p className="mt-4 text-pretty text-sm leading-6 text-muted-foreground">
          {t(billingKey)}
        </p>
      ) : null}

      {hasInterval ? (
        <div className="mt-4 flex items-center gap-2">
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
      ) : null}

      <ul className="mt-6 flex flex-1 flex-col gap-4">
        {plan.featureKeys.map((featureKey) => (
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

      {action.hidden ? null : (
        <div className="pt-11">
          <PlanActionButton
            action={action}
            fallbackLabelKey={plan.ctaKey}
            interval={showYearly ? "yearly" : "monthly"}
          />
        </div>
      )}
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
              {planColumns.map((plan) => (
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
              const bytesField = row.bytesField;
              return (
              <tr key={row.labelKey}>
                <td className="bg-background px-4 py-4 text-left font-medium leading-6 text-foreground">
                  {t(row.labelKey)}
                </td>
                {bytesField
                  ? planColumns.map((plan) => (
                      <td
                        key={`${row.labelKey}-${plan.id}`}
                        className="px-4 py-4 text-center leading-6 text-muted-foreground tabular-nums"
                      >
                        {formatPlanQuota(
                          quotas,
                          plan.id,
                          bytesField,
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
                          {valueKey ? <CompareValue valueKey={valueKey} /> : null}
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
  showComparisonTitle = false,
}: {
  actions: Record<BillingPlanId, PlanAction>;
  className?: string;
  showComparisonTitle?: boolean;
}) {
  const { t } = useI18n();

  return (
    <div className={cn("space-y-10", className)}>
      <PlanCards actions={actions} />
      <section className="space-y-6">
        {showComparisonTitle ? (
          <h2 className="text-2xl font-semibold text-foreground">
            {t("landing.compare.title")}
          </h2>
        ) : null}
        <PlanFeatureComparison />
      </section>
    </div>
  );
}
