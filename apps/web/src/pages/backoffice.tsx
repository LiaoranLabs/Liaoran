import {
  type BackofficeEntitlementSource,
  type BackofficeUserListItem,
  type BackofficeUserListQuery,
  type BackofficeUserSortBy,
  type BillingPlan,
  formatLocalDateTime,
  type TranslationKey,
} from "@liaoran/shared";
import { ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import type { ReactNode } from "react";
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
  type BackofficeUserDataObjectStatus,
  useBackofficeMe,
  useBackofficeUsers,
  useSetBackofficeUserPlan,
  useWipeBackofficeUserData,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";

const ALL = "all";
const PLANS: BillingPlan[] = ["free", "pro", "max"];
const SORT_OPTIONS: BackofficeUserSortBy[] = [
  "createdAt",
  "updatedAt",
];
export const SOURCES: Record<BackofficeEntitlementSource, TranslationKey> = {
  subscription: "backoffice.source.subscription",
  baseline_override: "backoffice.source.baselineOverride",
};
const SORT_LABELS: Record<BackofficeUserSortBy, TranslationKey> = {
  createdAt: "backoffice.sort.createdAt",
  updatedAt: "backoffice.sort.updatedAt",
};
const numberFormatter = new Intl.NumberFormat();
const usdFormatter = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

type FilterState = {
  search: string;
  plan: BillingPlan | typeof ALL;
  provider: "stripe" | "revenuecat" | "none" | typeof ALL;
  sortBy: BackofficeUserSortBy;
};

export function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatLocalDateTime(date);
}

export function formatNumber(value: number | null | undefined) {
  if (value == null) return "-";
  return numberFormatter.format(value);
}

export function formatUsd(value: number | null | undefined) {
  if (value == null) return "-";
  return usdFormatter.format(value);
}

export function formatBytes(value: number | null | undefined) {
  if (value == null) return "-";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} KB`;
  return `${value} B`;
}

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

function DestructiveUserActionButton({
  userId,
  mutation,
  confirmMessage,
  idleLabel,
  pendingLabel,
  errorFallback,
}: {
  userId: string;
  mutation: {
    isPending: boolean;
    mutate: (
      userId: string,
      options: { onError: (error: unknown) => void },
    ) => void;
  };
  confirmMessage: string;
  idleLabel: string;
  pendingLabel: string;
  errorFallback: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-destructive hover:text-destructive"
      disabled={mutation.isPending}
      onClick={() => {
        if (!window.confirm(confirmMessage)) return;
        mutation.mutate(userId, {
          onError: (error) =>
            window.alert(
              error instanceof Error ? error.message : errorFallback,
            ),
        });
      }}
    >
      {mutation.isPending ? pendingLabel : idleLabel}
    </Button>
  );
}

// Wipes the user's entire UserData DO: tasks, projects, comments, sync
// state, reminders. The account is marked for factory re-provisioning —
// their next sign-in reseeds the fresh-signup defaults (Liaoran agent).
export function WipeUserDataButton({
  userId,
  email,
}: {
  userId: string;
  email: string;
}) {
  return (
    <DestructiveUserActionButton
      userId={userId}
      mutation={useWipeBackofficeUserData()}
      confirmMessage={`Wipe ALL data for ${email}? Every task, project, comment, and sync record is permanently deleted. On their next sign-in the account is re-provisioned like a fresh signup. This cannot be undone.`}
      idleLabel="Wipe data"
      pendingLabel="Wiping…"
      errorFallback="Wipe failed"
    />
  );
}

function relativeToNow(iso: string): string {
  const diffMs = new Date(iso).getTime() - Date.now();
  const absMs = Math.abs(diffMs);
  const [unitMs, unit] =
    absMs >= 86_400_000
      ? [86_400_000, "d"]
      : absMs >= 3_600_000
        ? [3_600_000, "h"]
        : absMs >= 60_000
          ? [60_000, "m"]
          : [1_000, "s"];
  const count = Math.round(absMs / unitMs);
  return diffMs >= 0 ? `in ${count}${unit}` : `${count}${unit} ago`;
}

function AlarmTime({ iso }: { iso: string | null | undefined }) {
  if (!iso) return <span className="text-muted-foreground">none</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <code className="font-mono">{iso}</code>
      <Badge variant="outline" className="font-normal">
        {relativeToNow(iso)}
      </Badge>
    </span>
  );
}

function StatusSubsection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1 rounded-md border bg-muted/10 p-2">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </div>
      {children}
    </div>
  );
}

export function DoStatusDetail({
  status,
}: {
  status: BackofficeUserDataObjectStatus | null;
}) {
  if (!status) {
    return <div className="text-xs text-muted-foreground">No status.</div>;
  }
  if (status.ok === false) {
    return (
      <div className="text-xs text-destructive">
        {status.error ?? "unreachable"}
      </div>
    );
  }
  const migrations = status.migrations;
  const nonZeroRows = Object.entries(status.rowCounts ?? {}).filter(
    ([, value]) => value !== 0,
  );
  const queue = [
    ...(status.reminders ?? []).map((reminder) => ({
      key: `reminder:${reminder.source}:${reminder.taskId}`,
      at: reminder.triggerAt,
      what: `reminder (${reminder.source ?? "dueDate"}${reminder.dispatchOnly ? ", dispatch-only" : ""})`,
      detail: `task ${reminder.taskId.slice(0, 8)}${reminder.title ? ` · ${reminder.title}` : ""}`,
    })),
    ...(status.pushReceipts ?? []).map((receipt) => ({
      key: `receipt:${receipt.receiptId}`,
      at: receipt.checkAfterAt,
      what: "push-receipt",
      detail: `device ${receipt.deviceId.slice(0, 8)}`,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <div className="grid gap-2 text-xs">
      <StatusSubsection title="Worker alarm (UserData DO)">
        <AlarmTime iso={status.reminderAlarm} />
        {queue.length === 0 ? (
          <div className="text-muted-foreground">queue empty</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left">
              <thead className="text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3 font-medium">Trigger</th>
                  <th className="py-1 pr-3 font-medium">In</th>
                  <th className="py-1 pr-3 font-medium">Type</th>
                  <th className="py-1 font-medium">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 align-top">
                {queue.map((entry) => (
                  <tr key={entry.key}>
                    <td className="whitespace-nowrap py-1 pr-3">
                      <code className="font-mono">{entry.at}</code>
                    </td>
                    <td className="whitespace-nowrap py-1 pr-3 text-muted-foreground">
                      {relativeToNow(entry.at)}
                    </td>
                    <td className="whitespace-nowrap py-1 pr-3">{entry.what}</td>
                    <td className="py-1">{entry.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </StatusSubsection>

      {(status.agentAlarms?.length ?? 0) > 0 || status.agentAlarmsError ? (
        <StatusSubsection title="Agent-run DO alarms">
          {status.agentAlarmsError ? (
            <div className="text-destructive">{status.agentAlarmsError}</div>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left">
              <thead className="text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3 font-medium">Run</th>
                  <th className="py-1 pr-3 font-medium">Kind</th>
                  <th className="py-1 pr-3 font-medium">Status</th>
                  <th className="py-1 pr-3 font-medium">Alarm</th>
                  <th className="py-1 font-medium">Schedules</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 align-top">
                {(status.agentAlarms ?? []).map((run) => (
                  <tr key={run.agentTaskId}>
                    <td className="py-1 pr-3">
                      <code className="font-mono">
                        {run.agentTaskId.slice(0, 8)}
                      </code>
                    </td>
                    <td className="py-1 pr-3">{run.kind}</td>
                    <td className="py-1 pr-3">{run.status}</td>
                    {run.error ? (
                      <td colSpan={2} className="py-1 text-destructive">
                        {run.error}
                      </td>
                    ) : (
                      <>
                        <td className="whitespace-nowrap py-1 pr-3">
                          <AlarmTime iso={run.alarm} />
                        </td>
                        <td className="py-1">
                          {(run.schedules ?? []).length === 0 ? (
                            <span className="text-muted-foreground">-</span>
                          ) : (
                            (run.schedules ?? []).map((schedule) => (
                              <div
                                key={schedule.id}
                                className="whitespace-nowrap"
                              >
                                {schedule.callback ?? schedule.type}
                                {schedule.intervalSeconds
                                  ? ` · every ${schedule.intervalSeconds}s`
                                  : ""}
                                {schedule.nextAt
                                  ? ` · next ${relativeToNow(schedule.nextAt)}`
                                  : ""}
                              </div>
                            ))
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </StatusSubsection>
      ) : null}

      <StatusSubsection title="Storage">
        <KeyValue
          label="Migrations"
          value={
            migrations == null
              ? "none"
              : migrations.length === 0
                ? "empty"
                : migrations.join(", ")
          }
        />
        <KeyValue label="Tables" value={String(status.tables?.length ?? 0)} />
        <KeyValue label="Sync head" value={String(status.syncHeadSeq ?? "-")} />
        <KeyValue
          label="Rows"
          value={
            nonZeroRows.length === 0
              ? "all empty"
              : nonZeroRows
                  .map(([table, value]) => `${table}: ${value}`)
                  .join(", ")
          }
        />
      </StatusSubsection>

      {/* Diagnostic fields evolve faster than this view — the raw
          payload stays available, collapsed, as the debugging
          source of truth. */}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Raw payload
        </summary>
        <pre className="mt-1 max-h-64 overflow-auto rounded bg-muted/50 p-2 font-mono text-[10px] leading-4">
          {JSON.stringify(status, null, 2)}
        </pre>
      </details>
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
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger className="h-8 w-full" aria-label={label}>
        <SelectValue>
          {(selected) =>
            selected === ALL
              ? label
              : optionLabel?.(String(selected ?? "")) ??
                String(selected ?? "").replace(/_/g, " ")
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
                  <span className="truncate font-medium">{item.user.email}</span>
                  <Badge variant="outline">{item.effectivePlan}</Badge>
                </div>
                <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                  <span>{item.subscription?.provider ?? "none"}</span>
                  <span>{formatUsd(item.usage?.aiCreditsUsed)}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {t("backoffice.column.created")}: {formatDate(item.user.createdAt)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t("backoffice.column.updated")}: {formatDate(item.user.updatedAt)}
                </div>
              </button>
            ))}
      </div>
    </div>
  );
}

function UserCell({ item }: { item: BackofficeUserListItem }) {
  return (
    <>
      <div className="min-w-0 px-3 py-2">
        <div className="truncate font-medium">{item.user.email}</div>
        <div className="truncate text-xs text-muted-foreground">
          {item.user.name || item.user.id}
        </div>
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
        <div>{formatUsd(item.usage?.aiCreditsUsed)}</div>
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

export function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">{label}</div>
      <div className="min-w-0 break-words">{value}</div>
    </div>
  );
}
