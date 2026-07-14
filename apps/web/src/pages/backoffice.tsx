import {
  type BackofficeEntitlementSource,
  type BackofficeUserDetailResponse,
  type BackofficeUserListItem,
  type BackofficeUserListQuery,
  type BackofficeUserSortBy,
  type BillingPlan,
  formatLocalDateTime,
  type TranslationKey,
} from "@liaoran/shared";
import { ShieldAlert, X } from "lucide-react";
import { useMemo, useState } from "react";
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
  type BackofficeAllUserDataObject,
  type BackofficeUserDataObjectStatus,
  useBackofficeAllUserDataObjects,
  useBackofficeMe,
  useBackofficeUserDataObjectStatus,
  useBackofficeUserDetail,
  useBackofficeUsers,
  useDeleteUserDataObject,
  useSetBackofficeUserPlan,
  useWipeBackofficeUserData,
} from "@/hooks/use-backoffice";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const ALL = "all";
const PLANS: BillingPlan[] = ["free", "pro", "max"];
const SORT_OPTIONS: BackofficeUserSortBy[] = [
  "createdAt",
  "updatedAt",
];
const SOURCES: Record<BackofficeEntitlementSource, TranslationKey> = {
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

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatLocalDateTime(date);
}

function formatNumber(value: number | null | undefined) {
  if (value == null) return "-";
  return numberFormatter.format(value);
}

function formatUsd(value: number | null | undefined) {
  if (value == null) return "-";
  return usdFormatter.format(value);
}

function formatBytes(value: number | null | undefined) {
  if (value == null) return "-";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} GB`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} KB`;
  return `${value} B`;
}

export default function BackofficePage() {
  const { t } = useI18n();
  const me = useBackofficeMe();
  const [filters, setFilters] = useState<FilterState>({
    search: "",
    plan: ALL,
    provider: ALL,
    sortBy: "createdAt",
  });
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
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

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_420px]">
        <BackofficeTable
          items={users.data?.items ?? []}
          loading={users.isLoading}
          failed={users.isError}
          selectedUserId={selectedUserId}
          onSelect={setSelectedUserId}
        />
        <BackofficeDrawer
          userId={selectedUserId}
          onClose={() => setSelectedUserId(null)}
        />
      </div>

      <UserDataObjectsPanel />
    </div>
  );
}

// Admin debug panel: lists every object in the UserData namespace via the
// Cloudflare API — orphans (no live user) included. Loaded on demand. The
// main users table above shows per-user DO ids and state.
function UserDataObjectsPanel() {
  const [open, setOpen] = useState(false);

  return (
    <section className="rounded-lg border">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <h2 className="text-sm font-semibold">User DOs (Cloudflare)</h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Hide" : "Load user DOs"}
        </Button>
      </div>

      {open ? (
        <div className="border-t">
          <AllUserDosView />
        </div>
      ) : null}
    </section>
  );
}

function AllUserDosView() {
  const dos = useBackofficeAllUserDataObjects(true);
  const [inspectedDoId, setInspectedDoId] = useState<string | null>(null);
  // DOs deleted this session. The Cloudflare list is lagged, so we hide them
  // locally instead of waiting for the index to drop them (and keep them
  // hidden across refreshes that still return the stale rows).
  const [deletedDoIds, setDeletedDoIds] = useState<Set<string>>(
    () => new Set(),
  );

  const pages = dos.data?.pages ?? [];
  const unavailable = pages.find((page) => page.available === false) as
    | { available: false; reason: string }
    | undefined;
  const { items, owned } = pages.reduce<{
    items: BackofficeAllUserDataObject[];
    owned: number;
  }>(
    (summary, page) => {
      if (!page.available) {
        return summary;
      }
      for (const item of page.items) {
        if (deletedDoIds.has(item.doId)) {
          continue;
        }
        summary.items.push(item);
        if (item.userId !== null) {
          summary.owned += 1;
        }
      }
      return summary;
    },
    { items: [], owned: 0 },
  );

  return (
    <>
      <PanelToolbar
        summary={
          items.length > 0
            ? `${items.length} loaded · ${owned} owned · ${items.length - owned} orphan${
                dos.hasNextPage ? " · more available" : ""
              }`
            : null
        }
        onRefresh={() => dos.refetch()}
        refreshing={dos.isFetching && !dos.isFetchingNextPage}
      />
      {dos.isLoading ? (
        <PanelSkeleton />
      ) : dos.isError ? (
        <PanelError message="Failed to list objects (check CF_API_TOKEN / account access)." />
      ) : unavailable ? (
        <div className="p-3 text-sm text-muted-foreground">
          {unavailable.reason}.
        </div>
      ) : (
        <>
          <div className="overflow-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-muted text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">DO id</th>
                  <th className="px-3 py-2 font-medium">Owner</th>
                  <th className="px-3 py-2 font-medium">Stored data</th>
                  <th className="px-3 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((item) => (
                  <AllUserDataObjectRow
                    key={item.doId}
                    item={item}
                    inspected={inspectedDoId === item.doId}
                    onToggleInspect={() =>
                      setInspectedDoId((current) =>
                        current === item.doId ? null : item.doId,
                      )
                    }
                    onDeleted={() =>
                      setDeletedDoIds((current) =>
                        new Set(current).add(item.doId),
                      )
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
          {dos.hasNextPage ? (
            <div className="flex justify-center border-t p-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => dos.fetchNextPage()}
                disabled={dos.isFetchingNextPage}
              >
                {dos.isFetchingNextPage ? "Loading…" : "Load more"}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

function PanelToolbar({
  summary,
  onRefresh,
  refreshing,
}: {
  summary: string | null;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground">
      <span>{summary}</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onRefresh}
        disabled={refreshing}
      >
        {refreshing ? "Loading…" : "Refresh"}
      </Button>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div className="p-3">
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function PanelError({ message }: { message?: string }) {
  return (
    <div className="p-3 text-sm text-destructive">
      {message ?? "Failed to load user DOs."}
    </div>
  );
}

function AllUserDataObjectRow({
  item,
  inspected,
  onToggleInspect,
  onDeleted,
}: {
  item: BackofficeAllUserDataObject;
  inspected: boolean;
  onToggleInspect: () => void;
  onDeleted: () => void;
}) {
  return (
    <>
      <tr className="align-top">
        <td className="px-3 py-2">
          <code className="break-all font-mono text-xs">{item.doId}</code>
        </td>
        <td className="px-3 py-2 text-xs">
          {item.userId ? (
            <>
              <div className="truncate">{item.email}</div>
              <div className="truncate text-muted-foreground">
                {item.userId}
              </div>
            </>
          ) : (
            <Badge variant="secondary">orphan</Badge>
          )}
        </td>
        <td className="px-3 py-2 text-xs text-muted-foreground">
          {item.hasStoredData ? "yes" : "no"}
        </td>
        <td className="px-3 py-2">
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onToggleInspect}
            >
              {inspected ? "Hide" : "Inspect"}
            </Button>
            {item.userId === null ? (
              <DeleteOrphanButton doId={item.doId} onDeleted={onDeleted} />
            ) : null}
          </div>
        </td>
      </tr>
      {inspected ? (
        <tr>
          <td colSpan={4} className="bg-muted/30 px-3 py-2">
            <InspectDoStatus doId={item.doId} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function DeleteOrphanButton({
  doId,
  onDeleted,
}: {
  doId: string;
  onDeleted: () => void;
}) {
  const remove = useDeleteUserDataObject();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-destructive hover:text-destructive"
      disabled={remove.isPending}
      onClick={() => {
        if (
          !window.confirm(
            `Permanently delete orphan DO ${doId}? This wipes its storage and cannot be undone.`,
          )
        ) {
          return;
        }
        remove.mutate(doId, {
          onSuccess: onDeleted,
          onError: (error) =>
            window.alert(
              error instanceof Error ? error.message : "Delete failed",
            ),
        });
      }}
    >
      {remove.isPending ? "Deleting…" : "Delete"}
    </Button>
  );
}

// Wipes the user's entire UserData DO: tasks, projects, comments, sync
// state, reminders. The store re-initializes empty on the user's next
// request and every client replica re-bootstraps.
function WipeUserDataButton({
  userId,
  email,
}: {
  userId: string;
  email: string;
}) {
  const wipe = useWipeBackofficeUserData();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-destructive hover:text-destructive"
      disabled={wipe.isPending}
      onClick={() => {
        if (
          !window.confirm(
            `Wipe ALL data for ${email}? Every task, project, comment, and sync record is permanently deleted, and their clients re-bootstrap empty. This cannot be undone.`,
          )
        ) {
          return;
        }
        wipe.mutate(userId, {
          onError: (error) =>
            window.alert(
              error instanceof Error ? error.message : "Wipe failed",
            ),
        });
      }}
    >
      {wipe.isPending ? "Wiping…" : "Wipe data"}
    </Button>
  );
}

function InspectDoStatus({ doId }: { doId: string }) {
  const query = useBackofficeUserDataObjectStatus(doId);
  if (query.isLoading) {
    return <Skeleton className="h-16 w-full" />;
  }
  if (query.isError) {
    return (
      <div className="text-xs text-destructive">Failed to inspect DO.</div>
    );
  }
  return <DoStatusDetail status={query.data?.status ?? null} />;
}

function DoStatusDetail({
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
  return (
    <div className="grid gap-1 text-xs">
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
      <KeyValue
        label="Tables"
        value={String(status.tables?.length ?? 0)}
      />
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
  selectedUserId,
  onSelect,
}: {
  items: BackofficeUserListItem[];
  loading: boolean;
  failed: boolean;
  selectedUserId: string | null;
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
                        className={cn(
                          "grid w-full grid-cols-[1.6fr_1fr_1.2fr_1fr_1fr_1fr] items-center text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selectedUserId === item.user.id && "bg-accent/50",
                        )}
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
                className={cn(
                  "flex w-full flex-col gap-2 p-3 text-left text-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selectedUserId === item.user.id && "bg-accent/50",
                )}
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

function BackofficeDrawer({
  userId,
  onClose,
}: {
  userId: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const detail = useBackofficeUserDetail(userId);

  if (!userId) {
    return (
      <aside className="rounded-lg border bg-muted/20 p-4 text-sm text-muted-foreground">
        {t("backoffice.drawer.empty")}
      </aside>
    );
  }

  if (detail.isLoading) {
    return (
      <aside className="rounded-lg border p-4">
        <Skeleton className="h-80 w-full" />
      </aside>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <aside className="rounded-lg border p-4 text-sm text-destructive">
        {t("backoffice.loadFailed")}
      </aside>
    );
  }

  return <BackofficeDrawerContent data={detail.data} onClose={onClose} />;
}

function BackofficeDrawerContent({
  data,
  onClose,
}: {
  data: BackofficeUserDetailResponse;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <aside className="min-h-0 overflow-auto rounded-lg border bg-background p-3 xl:h-full">
      <div className="space-y-4">
        <DrawerCloseButton onClose={onClose} />
        <DetailSection title={t("backoffice.drawer.identity")}>
          <KeyValue label="Email" value={data.user.email} />
          <KeyValue label="Name" value={data.user.name || "-"} />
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
          <KeyValue label="Last access" value={formatDate(data.user.updatedAt)} />
          <WipeUserDataButton userId={data.user.id} email={data.user.email} />
        </DetailSection>

        <DetailSection title={t("backoffice.drawer.entitlement")}>
          <div className="flex flex-wrap gap-1">
            <Badge>{data.entitlement.effectivePlan}</Badge>
            <Badge variant="secondary">
              {t(SOURCES[data.entitlement.effectiveSource])}
            </Badge>
          </div>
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
            label="Workspace"
            value={formatBytes(data.entitlement.quotas.workspaceBytes)}
          />
          <KeyValue
            label="Max file"
            value={formatBytes(data.entitlement.quotas.maxFileBytes)}
          />
          <PlanOverrideControl
            key={`${data.user.id}:${data.entitlement.baselinePlan}`}
            userId={data.user.id}
            currentPlan={data.entitlement.baselinePlan}
          />
        </DetailSection>

        <DetailSection title={t("backoffice.column.subscription")}>
          {data.entitlement.activeSubscriptions.length === 0 ? (
            <div className="text-sm text-muted-foreground">none</div>
          ) : (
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
                    {subscription.status} / {formatDate(subscription.currentPeriodEnd)}
                    {subscription.providerStore
                      ? ` / ${subscription.providerStore}`
                      : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </DetailSection>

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
          <KeyValue label="AI runs" value={formatNumber(data.usage?.aiRunCount)} />
          <KeyValue
            label="Workspace"
            value={formatBytes(data.usage?.workspaceBytesSnapshot)}
          />
          <KeyValue label="Synced" value={formatDate(data.usage?.syncedAt)} />
        </DetailSection>
      </div>
    </aside>
  );
}

function PlanOverrideControl({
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

function DrawerCloseButton({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onClose}
        aria-label={t("backoffice.action.close")}
      >
        <X />
      </Button>
    </div>
  );
}

function DetailSection({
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

function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-sm">
      <div className="text-muted-foreground">{label}</div>
      <div className="min-w-0 break-words">{value}</div>
    </div>
  );
}
