import {
  BackofficeAccountKindSchema,
  BackofficeAccountStatusSchema,
  BackofficeEntitlementSourceSchema,
  BackofficeProviderFilterSchema,
  BackofficeUsageFilterSchema,
  BackofficeUserSortBySchema,
  BillingPlanSchema,
  type BackofficeEntitlementSource,
  type BackofficeUserListItem,
  type BackofficeUserSortBy,
  type BillingPlan,
  type TranslationKey,
} from "@liaoran/shared";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { ReactNode } from "react";
import { AccountStatusBadge } from "@/components/backoffice/account-status-badge";
import { BackofficeShell } from "@/components/backoffice/backoffice-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useBackofficeUsers,
  useSetBackofficeUserPlan,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";
import {
  formatBytes,
  formatCredits,
  formatDate,
} from "@/lib/backoffice-format";

const ALL = "all";
const PLANS = BillingPlanSchema.options;
export const SOURCES: Record<BackofficeEntitlementSource, TranslationKey> = {
  subscription: "backoffice.source.subscription",
  baseline_override: "backoffice.source.baselineOverride",
};
const SORT_LABELS: Record<BackofficeUserSortBy, TranslationKey> = {
  createdAt: "backoffice.sort.createdAt",
  updatedAt: "backoffice.sort.updatedAt",
};

type SelectFilter = {
  param: "plan" | "provider" | "kind" | "status" | "source" | "usage";
  label: TranslationKey;
  options: readonly string[];
  optionLabels?: Record<string, TranslationKey>;
};

const SELECT_FILTERS: SelectFilter[] = [
  { param: "plan", label: "backoffice.filter.plan", options: PLANS },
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
    optionLabels: SOURCES,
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

export default function BackofficePage() {
  return (
    <BackofficeShell>
      <Accounts />
    </BackofficeShell>
  );
}

function Accounts() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const users = useBackofficeUsers({
    limit: 50,
    search: params.get("q")?.trim() || undefined,
    plan: option(PLANS, params.get("plan")),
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
    sortBy:
      option(BackofficeUserSortBySchema.options, params.get("sort")) ??
      "createdAt",
    createdFrom: dayBound(params.get("from"), "00:00:00"),
    createdTo: dayBound(params.get("to"), "23:59:59.999"),
  });
  const items = users.data?.pages.flatMap((page) => page.items) ?? [];

  function setParam(name: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value && value !== ALL) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  }

  return (
    <>
      <BackofficeFilters
        params={params}
        onChange={setParam}
        onReset={() => setParams({}, { replace: true })}
      />
      <BackofficeTable
        items={items}
        loading={users.isLoading}
        failed={users.isError}
        onSelect={(userId) => navigate(`/backoffice/users/${userId}`)}
      />
      {users.isSuccess && (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <span>
            {t("backoffice.list.count").replace(
              "{count}",
              String(items.length),
            )}
          </span>
          {users.hasNextPage && (
            <Button
              size="sm"
              variant="outline"
              disabled={users.isFetchingNextPage}
              onClick={() => void users.fetchNextPage()}
            >
              {t(
                users.isFetchingNextPage
                  ? "common.loading"
                  : "backoffice.list.loadMore",
              )}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function BackofficeFilters({
  params,
  onChange,
  onReset,
}: {
  params: URLSearchParams;
  onChange: (name: string, value: string) => void;
  onReset: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid shrink-0 grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
      <Input
        value={params.get("q") ?? ""}
        onChange={(event) => onChange("q", event.currentTarget.value)}
        aria-label={t("backoffice.searchPlaceholder")}
        placeholder={t("backoffice.searchPlaceholder")}
        className="col-span-2 h-8"
      />
      {SELECT_FILTERS.map((filter) => (
        <FilterSelect
          key={filter.param}
          label={t(filter.label)}
          value={option(filter.options, params.get(filter.param)) ?? ALL}
          onValueChange={(value) => onChange(filter.param, value)}
          options={filter.options}
          optionLabel={
            filter.optionLabels &&
            ((value) => t(filter.optionLabels![value]!))
          }
        />
      ))}
      <FilterSelect
        label={t("backoffice.filter.sortBy")}
        value={
          option(BackofficeUserSortBySchema.options, params.get("sort")) ??
          "createdAt"
        }
        onValueChange={(value) => onChange("sort", value)}
        options={BackofficeUserSortBySchema.options}
        optionLabel={(value) => t(SORT_LABELS[value as BackofficeUserSortBy])}
        includeAll={false}
      />
      {(
        [
          ["from", "backoffice.filter.createdFrom"],
          ["to", "backoffice.filter.createdTo"],
        ] as const
      ).map(([name, label]) => (
        <label
          key={name}
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <span className="shrink-0">{t(label)}</span>
          <Input
            type="date"
            value={params.get(name) ?? ""}
            onChange={(event) => onChange(name, event.currentTarget.value)}
            className="h-8 min-w-0"
          />
        </label>
      ))}
      {params.size > 0 && (
        <Button size="sm" variant="ghost" className="w-fit" onClick={onReset}>
          {t("backoffice.filter.reset")}
        </Button>
      )}
    </div>
  );
}

function FilterSelect({
  label,
  value,
  options,
  optionLabel,
  includeAll = true,
  onValueChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  optionLabel?: (value: string) => string;
  includeAll?: boolean;
  onValueChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const text = (value: string) =>
    optionLabel?.(value) ?? value.replace(/_/g, " ");
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectTrigger className="h-8 w-full" aria-label={label}>
        <SelectValue>
          {(selected) =>
            selected === ALL
              ? label
              : `${label}: ${text(String(selected ?? ""))}`
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {includeAll && (
          <SelectItem value={ALL}>{t("backoffice.filter.all")}</SelectItem>
        )}
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {text(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function BackofficeTable({
  items,
  loading,
  failed,
  onSelect,
}: {
  items: BackofficeUserListItem[];
  loading: boolean;
  failed: boolean;
  onSelect: (userId: string) => void;
}) {
  const { t } = useI18n();
  if (failed) {
    return (
      <div className="rounded-lg border p-4 text-sm text-destructive">
        {t("backoffice.loadFailed")}
      </div>
    );
  }
  if (!loading && items.length === 0) {
    return (
      <div className="rounded-lg border p-4 text-sm text-muted-foreground">
        {t("backoffice.list.empty")}
      </div>
    );
  }

  return (
    <div className="shrink-0 rounded-lg border">
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead className="bg-muted text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">
                {t("backoffice.column.user")}
              </th>
              <th className="px-3 py-2 font-medium">
                {t("backoffice.column.effective")}
              </th>
              <th className="px-3 py-2 font-medium">
                {t("backoffice.column.subscription")}
              </th>
              <th className="px-3 py-2 font-medium">
                {t("backoffice.column.usage")}
              </th>
              <th className="px-3 py-2 font-medium">
                {t("backoffice.column.created")}
              </th>
              <th className="px-3 py-2 font-medium">
                {t("backoffice.column.updated")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading
              ? Array.from({ length: 8 }).map((_, index) => (
                  <tr key={index}>
                    <td colSpan={6} className="px-3 py-2">
                      <Skeleton className="h-8 w-full" />
                    </td>
                  </tr>
                ))
              : items.map((item) => (
                  <tr key={item.user.id}>
                    <td colSpan={6} className="p-0">
                      <button
                        type="button"
                        onClick={() => onSelect(item.user.id)}
                        className="grid w-full grid-cols-[1.6fr_1fr_1.2fr_1fr_1fr_1fr] items-center text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <UserCell item={item} />
                      </button>
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      <div className="divide-y lg:hidden">
        {loading
          ? Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="p-3">
                <Skeleton className="h-16 w-full" />
              </div>
            ))
          : items.map((item) => (
              <button
                key={item.user.id}
                type="button"
                onClick={() => onSelect(item.user.id)}
                className="flex w-full flex-col gap-2 p-3 text-left text-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    {item.user.email || item.user.name || item.user.id}
                  </span>
                  <Badge variant="outline">{item.effectivePlan}</Badge>
                </div>
                <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                  <AccountStatusBadge deletion={item.user.deletion} />
                  <span>
                    {t(
                      item.user.kind === "organization"
                        ? "spaces.organization"
                        : "spaces.personal",
                    )}
                  </span>
                  <OwnerLabel user={item.user} />
                  <span>{item.subscription?.provider ?? "none"}</span>
                  <span>{formatCredits(item.usage?.aiCreditsUsed)}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {t("backoffice.column.created")}:{" "}
                  {formatDate(item.user.createdAt)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t("backoffice.column.updated")}:{" "}
                  {formatDate(item.user.updatedAt)}
                </div>
              </button>
            ))}
      </div>
    </div>
  );
}

function OwnerLabel({
  user,
  className,
}: {
  user: BackofficeUserListItem["user"];
  className?: string;
}) {
  const { t } = useI18n();
  if (!user.ownerUserId) return null;
  return (
    <span className={className}>
      {t("spaces.owner")}: {user.ownerEmail ?? user.ownerUserId}
    </span>
  );
}

function UserCell({ item }: { item: BackofficeUserListItem }) {
  const { t } = useI18n();
  return (
    <>
      <div className="min-w-0 px-3 py-2">
        <div className="truncate font-medium">
          {item.user.email || item.user.name || item.user.id}
        </div>
        <Badge variant="outline">
          {t(
            item.user.kind === "organization"
              ? "spaces.organization"
              : "spaces.personal",
          )}
        </Badge>
        <AccountStatusBadge deletion={item.user.deletion} />
        <div className="truncate text-xs text-muted-foreground">
          {item.user.name || item.user.id}
        </div>
        <OwnerLabel
          user={item.user}
          className="block truncate text-xs text-muted-foreground"
        />
        <div className="truncate font-mono text-[10px] text-muted-foreground">
          DO {item.user.doId ?? "—"}
        </div>
      </div>
      <div className="px-3 py-2">
        <div className="flex flex-wrap gap-1">
          <Badge variant="outline">{item.effectivePlan}</Badge>
          <Badge variant="secondary">
            {item.effectiveSource.replace(/_/g, " ")}
          </Badge>
        </div>
      </div>
      <div className="min-w-0 px-3 py-2 text-xs">
        {item.subscription ? (
          <>
            <div className="truncate">{item.subscription.provider}</div>
            <div className="truncate text-muted-foreground">
              {item.subscription.plan} / {item.subscription.status}
            </div>
          </>
        ) : (
          <span className="text-muted-foreground">none</span>
        )}
      </div>
      <div className="px-3 py-2 text-xs">
        <div>{formatCredits(item.usage?.aiCreditsUsed)}</div>
        <div className="text-muted-foreground">
          {formatBytes(item.usage?.workspaceBytesSnapshot)}
        </div>
      </div>
      <div className="px-3 py-2 text-xs text-muted-foreground">
        {formatDate(item.user.createdAt)}
      </div>
      <div className="px-3 py-2 text-xs text-muted-foreground">
        {formatDate(item.user.updatedAt)}
      </div>
    </>
  );
}

export function PlanOverrideControl({
  userId,
  currentPlan,
}: {
  userId: string;
  currentPlan: BillingPlan;
}) {
  const { t } = useI18n();
  const [draftPlan, setDraftPlan] = useState<BillingPlan | null>(null);
  const mutation = useSetBackofficeUserPlan();
  const plan = draftPlan ?? currentPlan;

  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">
        {t("backoffice.override.plan")}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Select
          value={plan}
          onValueChange={(value) => setDraftPlan(value as BillingPlan)}
        >
          <SelectTrigger
            className="h-8 w-28"
            aria-label={t("backoffice.override.plan")}
          >
            <SelectValue>{(selected) => String(selected ?? "")}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PLANS.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={mutation.isPending || plan === currentPlan}
          onClick={() => {
            mutation.mutate(
              { userId, plan },
              {
                onError: (error) =>
                  window.alert(
                    error instanceof Error
                      ? error.message
                      : t("backoffice.override.failed"),
                  ),
              },
            );
          }}
        >
          {mutation.isPending
            ? t("backoffice.override.saving")
            : t("backoffice.override.save")}
        </Button>
      </div>
    </div>
  );
}

export function DetailSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-xs font-semibold uppercase text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function KeyValue({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">{label}</div>
      <div className="min-w-0 break-words">{value}</div>
    </div>
  );
}
