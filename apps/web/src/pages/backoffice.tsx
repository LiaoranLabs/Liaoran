import {
  type BackofficeEntitlementSource,
  type BackofficeUserListItem,
  type BackofficeUserListQuery,
  type BackofficeUserSortBy,
  type BillingPlan,
  type TranslationKey,
} from "@liaoran/shared";
import { ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { ReactNode } from "react";
import { AccountStatusBadge } from "@/components/backoffice/account-status-badge";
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
  useBackofficeMe,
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
const PLANS: BillingPlan[] = ["free", "pro", "max"];
const SORT_OPTIONS: BackofficeUserSortBy[] = ["createdAt", "updatedAt"];
export const SOURCES: Record<BackofficeEntitlementSource, TranslationKey> = {
  subscription: "backoffice.source.subscription",
  baseline_override: "backoffice.source.baselineOverride",
};
const SORT_LABELS: Record<BackofficeUserSortBy, TranslationKey> = {
  createdAt: "backoffice.sort.createdAt",
  updatedAt: "backoffice.sort.updatedAt",
};

type FilterState = {
  search: string;
  plan: BillingPlan | typeof ALL;
  provider: "stripe" | "revenuecat" | "none" | typeof ALL;
  sortBy: BackofficeUserSortBy;
};

export default function BackofficePage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const me = useBackofficeMe();
  const [filters, setFilters] = useState<FilterState>({
    search: "",
    plan: ALL,
    provider: ALL,
    sortBy: "createdAt",
  });
  const query = useMemo<BackofficeUserListQuery>(
    () => ({
      limit: 50,
      search: filters.search.trim() || undefined,
      plan: filters.plan === ALL ? undefined : filters.plan,
      provider: filters.provider === ALL ? undefined : filters.provider,
      sortBy: filters.sortBy,
    }),
    [filters],
  );
  const users = useBackofficeUsers(query);

  if (me.isLoading) {
    return (
      <div className="space-y-4 p-4">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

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
    <div className="flex h-full min-h-0 flex-col gap-3 p-3 lg:p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-normal">
          {t("backoffice.title")}
        </h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t("backoffice.description")}
        </p>
      </header>

      <BackofficeFilters filters={filters} onChange={setFilters} />

      <div className="min-h-0 flex-1">
        <BackofficeTable
          items={users.data?.items ?? []}
          loading={users.isLoading}
          failed={users.isError}
          onSelect={(userId) => navigate(`/backoffice/users/${userId}`)}
        />
      </div>
    </div>
  );
}

function BackofficeFilters({
  filters,
  onChange,
}: {
  filters: FilterState;
  onChange: (filters: FilterState) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2 md:grid-cols-[minmax(220px,1fr)_repeat(3,minmax(130px,160px))]">
      <Input
        value={filters.search}
        onChange={(event) =>
          onChange({ ...filters, search: event.currentTarget.value })
        }
        aria-label={t("backoffice.searchPlaceholder")}
        placeholder={t("backoffice.searchPlaceholder")}
        className="h-8"
      />
      <FilterSelect
        label={t("backoffice.filter.plan")}
        value={filters.plan}
        onValueChange={(plan) =>
          onChange({ ...filters, plan: plan as FilterState["plan"] })
        }
        options={PLANS}
      />
      <FilterSelect
        label={t("backoffice.filter.provider")}
        value={filters.provider}
        onValueChange={(provider) =>
          onChange({
            ...filters,
            provider: provider as FilterState["provider"],
          })
        }
        options={["stripe", "revenuecat", "none"]}
      />
      <FilterSelect
        label={t("backoffice.filter.sortBy")}
        value={filters.sortBy}
        onValueChange={(sortBy) =>
          onChange({
            ...filters,
            sortBy: sortBy as FilterState["sortBy"],
          })
        }
        options={SORT_OPTIONS}
        optionLabel={(option) => t(SORT_LABELS[option as BackofficeUserSortBy])}
        includeAll={false}
      />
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
  options: string[];
  optionLabel?: (value: string) => string;
  includeAll?: boolean;
  onValueChange: (value: string) => void;
}) {
  const { t } = useI18n();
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
              : (optionLabel?.(String(selected ?? "")) ??
                String(selected ?? "").replace(/_/g, " "))
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {includeAll && (
          <SelectItem value={ALL}>{t("backoffice.filter.all")}</SelectItem>
        )}
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {optionLabel?.(option) ?? option.replace(/_/g, " ")}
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

  return (
    <div className="min-h-0 overflow-hidden rounded-lg border">
      <div className="hidden h-full overflow-auto lg:block">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead className="sticky top-0 z-10 bg-muted text-xs uppercase text-muted-foreground">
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
