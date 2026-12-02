import {
  BackofficeAccountKindSchema,
  BackofficeAccountStatusSchema,
  BackofficeEntitlementSourceSchema,
  BackofficeProviderFilterSchema,
  BackofficeUsageFilterSchema,
  BackofficeUserSortBySchema,
  BillingPlanSchema,
  type BackofficeEntitlementSource,
  type BackofficeUserListQuery,
  type BackofficeUserSortBy,
  type TranslationKey,
} from "@liaoran/shared";

export const SOURCE_LABELS: Record<BackofficeEntitlementSource, TranslationKey> =
  {
    subscription: "backoffice.source.subscription",
    baseline_override: "backoffice.source.baselineOverride",
  };

export const SORT_LABELS: Record<BackofficeUserSortBy, TranslationKey> = {
  createdAt: "backoffice.sort.createdAt",
  updatedAt: "backoffice.sort.updatedAt",
};

export type AccountFilter = {
  param: "plan" | "provider" | "kind" | "status" | "source" | "usage";
  label: TranslationKey;
  options: readonly string[];
  optionLabels?: Record<string, TranslationKey>;
};

export const ACCOUNT_FILTERS: AccountFilter[] = [
  {
    param: "plan",
    label: "backoffice.filter.plan",
    options: BillingPlanSchema.options,
  },
  {
    param: "provider",
    label: "backoffice.filter.provider",
    options: BackofficeProviderFilterSchema.options,
  },
  {
    param: "kind",
    label: "backoffice.filter.kind",
    options: BackofficeAccountKindSchema.options,
    optionLabels: {
      person: "spaces.personal",
      organization: "spaces.organization",
    },
  },
  {
    param: "status",
    label: "backoffice.filter.status",
    options: BackofficeAccountStatusSchema.options,
    optionLabels: {
      active: "backoffice.accountStatus.active",
      pending: "backoffice.accountStatus.pending",
      deleting: "backoffice.accountStatus.deleting",
      deleted: "backoffice.accountStatus.deleted",
    },
  },
  {
    param: "source",
    label: "backoffice.filter.source",
    options: BackofficeEntitlementSourceSchema.options,
    optionLabels: SOURCE_LABELS,
  },
  {
    param: "usage",
    label: "backoffice.filter.usage",
    options: BackofficeUsageFilterSchema.options,
    optionLabels: {
      used: "backoffice.filter.usage.used",
      unused: "backoffice.filter.usage.unused",
    },
  },
];

function option<T extends string>(
  options: readonly T[],
  value: string | null,
): T | undefined {
  return options.find((candidate) => candidate === value);
}

function dayBound(value: string | null, time: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T${time}`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function accountFilterValue(
  filter: AccountFilter,
  params: URLSearchParams,
): string | undefined {
  return option(filter.options, params.get(filter.param));
}

export function accountSort(params: URLSearchParams): BackofficeUserSortBy {
  return (
    option(BackofficeUserSortBySchema.options, params.get("sort")) ??
    "createdAt"
  );
}

export function accountListQuery(
  params: URLSearchParams,
): Omit<BackofficeUserListQuery, "cursor"> {
  return {
    limit: 50,
    search: params.get("q")?.trim() || undefined,
    plan: option(BillingPlanSchema.options, params.get("plan")),
    provider: option(
      BackofficeProviderFilterSchema.options,
      params.get("provider"),
    ),
    kind: option(BackofficeAccountKindSchema.options, params.get("kind")),
    status: option(BackofficeAccountStatusSchema.options, params.get("status")),
    source: option(
      BackofficeEntitlementSourceSchema.options,
      params.get("source"),
    ),
    usage: option(BackofficeUsageFilterSchema.options, params.get("usage")),
    sortBy: accountSort(params),
    createdFrom: dayBound(params.get("from"), "00:00:00"),
    createdTo: dayBound(params.get("to"), "23:59:59.999"),
  };
}
