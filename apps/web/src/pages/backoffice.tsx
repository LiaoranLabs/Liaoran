import type { BackofficeUserListItem } from "@liaoran/shared";
import { Link, useSearchParams } from "react-router";
import { AccountFilters } from "@/components/backoffice/account-filters";
import { AccountStatusBadge } from "@/components/backoffice/account-status-badge";
import { BackofficeShell } from "@/components/backoffice/backoffice-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackofficeUsers } from "@/hooks/use-backoffice";
import {
  formatBytes,
  formatCredits,
  formatDate,
} from "@/lib/backoffice-format";
import { SOURCE_LABELS, accountListQuery } from "@/lib/backoffice-filters";
import { useI18n } from "@/lib/i18n";

const COLUMNS = [
  ["backoffice.column.user", ""],
  ["backoffice.filter.plan", ""],
  ["backoffice.column.subscription", ""],
  ["billing.aiCredits", "text-right"],
  ["backoffice.column.workspace", "text-right"],
  ["backoffice.column.created", ""],
  ["backoffice.column.updated", ""],
] as const;

export default function BackofficePage() {
  return (
    <BackofficeShell>
      <Accounts />
    </BackofficeShell>
  );
}

function Accounts() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const users = useBackofficeUsers(accountListQuery(params));
  const items = users.data?.pages.flatMap((page) => page.items) ?? [];
  const total = users.data?.pages[0]?.total ?? null;

  function update(values: Record<string, string>) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [name, value] of Object.entries(values)) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      { replace: true },
    );
  }

  const summary = !users.isSuccess
    ? null
    : total === null
      ? t("backoffice.list.count").replace("{count}", String(items.length))
      : t("backoffice.list.total")
          .replace("{shown}", String(items.length))
          .replace("{total}", String(total));

  return (
    <>
      <AccountFilters
        params={params}
        onChange={(name, value) => update({ [name]: value })}
        onClear={(names) =>
          update(Object.fromEntries(names.map((name) => [name, ""])))
        }
        summary={summary}
      />
      <AccountTable
        items={items}
        loading={users.isLoading}
        failed={users.isError}
      />
      {users.hasNextPage && (
        <Button
          variant="outline"
          className="mx-auto shrink-0"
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
    </>
  );
}

function AccountTable({
  items,
  loading,
  failed,
}: {
  items: BackofficeUserListItem[];
  loading: boolean;
  failed: boolean;
}) {
  const { t } = useI18n();
  if (failed) {
    return (
      <div className="rounded-lg border p-4 text-sm text-destructive">
        {t("backoffice.loadFailed")}
      </div>
    );
  }
  if (loading) return <Skeleton className="h-96 w-full shrink-0" />;
  if (items.length === 0) {
    return (
      <div className="rounded-lg border p-4 text-sm text-muted-foreground">
        {t("backoffice.list.empty")}
      </div>
    );
  }

  return (
    <div className="shrink-0 overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[920px] text-left text-sm">
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
          <tr>
            {COLUMNS.map(([label, className]) => (
              <th key={label} className={`px-3 py-2 font-medium ${className}`}>
                {t(label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => (
            <AccountRow key={item.user.id} item={item} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AccountRow({ item }: { item: BackofficeUserListItem }) {
  const { t } = useI18n();
  const { user, subscription, usage } = item;
  const title = user.email || user.name || user.id;
  const isTeam = user.kind === "organization";
  const subtitle = isTeam
    ? `${t("spaces.owner")}: ${user.ownerEmail ?? user.ownerUserId ?? "-"}`
    : user.email
      ? user.name
      : user.id;

  return (
    <tr className="relative transition-colors hover:bg-accent/40">
      <td className="px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold uppercase text-muted-foreground"
          >
            {title.slice(0, 2)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Link
                to={`/backoffice/users/${encodeURIComponent(user.id)}`}
                className="truncate font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              >
                {title}
              </Link>
              {isTeam && (
                <Badge variant="outline">{t("spaces.organization")}</Badge>
              )}
              {user.deletion && <AccountStatusBadge deletion={user.deletion} />}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {subtitle}
            </div>
          </div>
        </div>
      </td>
      <td className="px-3 py-2">
        <div className="font-medium capitalize">{item.effectivePlan}</div>
        <div className="text-xs text-muted-foreground">
          {t(SOURCE_LABELS[item.effectiveSource])}
        </div>
      </td>
      <td className="px-3 py-2">
        {subscription ? (
          <>
            <div>
              {[
                subscription.providerStore ?? subscription.provider,
                subscription.interval,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="text-xs text-muted-foreground">
              {subscription.status}
            </div>
          </>
        ) : (
          <span className="text-muted-foreground">-</span>
        )}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatCredits(usage?.aiCreditsUsed)}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {formatBytes(usage?.workspaceBytesSnapshot)}
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        {formatDate(user.createdAt)}
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        {formatDate(user.updatedAt)}
      </td>
    </tr>
  );
}
