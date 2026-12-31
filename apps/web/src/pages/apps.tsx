import type { AppIntegration } from "@liaoran/shared/agent/composio";
import { canManageSpace } from "@liaoran/shared/organizations";
import {
  useAppActions,
  useAppConnections,
  useApps,
} from "@liaoran/shared/hooks/use-apps";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  LayoutGrid,
  Loader2,
  LockKeyhole,
  RefreshCw,
  Search,
  Unplug,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "@/api/client";
import { UpgradeDialog } from "@/components/billing/upgrade-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import { useCurrentSpace } from "@/hooks/use-spaces";
import { getApiQuotaError } from "@/lib/billing-errors";
import { useI18n } from "@/lib/i18n";
import { useProtectedSession } from "@/lib/session-context";
import {
  getCurrentSpace,
  isSpaceTransitioning,
  pageSpaceId,
} from "@/lib/space-session";
import { cn } from "@/lib/utils";

function useAppClient() {
  const { user } = useProtectedSession();
  return {
    api,
    queryClient: useQueryClient(),
    userId: user.id,
    spaceId: pageSpaceId,
  };
}

export default function AppsPage() {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [connected, setConnected] = useState(false);
  const client = useAppClient();
  const directory = useApps({ ...client, search, category, connected });
  const account = useAppAccount(client);
  const categories = [
    { value: "", label: t("apps.allCategories") },
    ...directory.categories.map(({ slug, name }) => ({
      value: slug,
      label: name,
    })),
  ];

  return (
    <div className="@container mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">{t("settings.apps")}</h1>
          <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">
            {account.teamName && `${account.teamName} · `}
            {t(
              client.spaceId
                ? "apps.teamDescription"
                : "settings.appsDescription",
            )}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          aria-label={t("apps.refresh")}
          onClick={account.refresh}
          disabled={directory.isFetching}
        >
          <RefreshCw
            className={directory.isFetching ? "animate-spin" : undefined}
          />
          <span className="hidden @sm:inline">{t("apps.refresh")}</span>
        </Button>
      </header>

      {directory.configured ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-muted p-0.5">
              {[false, true].map((value) => (
                <Button
                  key={String(value)}
                  size="sm"
                  variant="ghost"
                  aria-pressed={connected === value}
                  className="aria-pressed:bg-background aria-pressed:shadow-xs"
                  onClick={() => setConnected(value)}
                >
                  {t(value ? "apps.connected" : "apps.all")}
                </Button>
              ))}
            </div>
            <AppSearch
              value={search}
              onChange={setSearch}
              label={t("apps.search")}
            />
            <Select
              items={categories}
              value={category}
              onValueChange={(next) => setCategory(next ?? "")}
            >
              <SelectTrigger
                className="min-w-0 flex-1 @lg:max-w-44"
                aria-label={t("apps.allCategories")}
              >
                <SelectValue
                  className="truncate"
                  placeholder={t("apps.allCategories")}
                />
              </SelectTrigger>
              <SelectContent>
                {categories.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {account.waiting && (
            <p
              role="status"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <ArrowUpRight className="size-4 shrink-0" />
              {t("apps.awaitingAuth")}
            </p>
          )}
          <Results
            query={directory}
            empty={t(
              connected && !search && !category
                ? "apps.emptyConnected"
                : "apps.empty",
            )}
          >
            <ul className="divide-y rounded-xl border bg-card">
              {directory.items.map((app) => (
                <AppRow key={app.slug} app={app} account={account} />
              ))}
            </ul>
          </Results>
        </>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          <LayoutGrid className="size-6" />
          {t("apps.notConfigured")}
        </div>
      )}

      <UpgradeDialog
        open={account.canManage && account.upgrade}
        onOpenChange={account.setUpgrade}
        description={t("billing.limit.featureNotInPlan")}
      />
    </div>
  );
}

function useAppAccount(client: ReturnType<typeof useAppClient>) {
  const { t } = useI18n();
  const { space, canManage } = useCurrentSpace();
  const { connect, disconnect, refresh, waiting, setWaiting } =
    useAppConnections(client);
  const billing = useBillingUsage();
  const blocked = billing.data?.features.mcpAccess === false;
  const [upgrade, setUpgrade] = useState(false);
  const busy = waiting || connect.isPending || disconnect.isPending;

  function canStillManage() {
    const current = getCurrentSpace();
    return (
      !isSpaceTransitioning() &&
      current?.id === (client.spaceId ?? client.userId) &&
      canManageSpace(current.role)
    );
  }

  async function authorize(slug: string) {
    if (!canStillManage() || busy || billing.isLoading) return;
    if (blocked) {
      setUpgrade(true);
      return;
    }
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      toast.error(t("apps.popupBlocked"));
      return;
    }
    const closePopup = () => popup.close();
    window.addEventListener("pagehide", closePopup);
    try {
      popup.opener = null;
      const { url } = await connect.mutateAsync(slug);
      if (!canStillManage()) {
        popup.close();
        return;
      }
      if (popup.closed || new URL(url).protocol !== "https:") {
        popup.close();
        toast.error(t("apps.connectFailed"));
        return;
      }
      popup.location.replace(url);
      setWaiting(true);
    } catch (error) {
      popup.close();
      if (!canStillManage()) return;
      if (getApiQuotaError(error)?.code === "feature_not_in_plan")
        setUpgrade(true);
      else toast.error(t("apps.connectFailed"));
    } finally {
      window.removeEventListener("pagehide", closePopup);
    }
  }

  function remove({ name, slug, accountId }: AppIntegration) {
    if (!canStillManage() || !accountId || busy) return;
    const message = t(
      client.spaceId ? "apps.teamDisconnectConfirm" : "apps.disconnectConfirm",
    ).replace("{name}", name);
    if (!window.confirm(message)) return;
    disconnect.mutate(
      { slug, accountId },
      { onError: () => toast.error(t("apps.disconnectFailed")) },
    );
  }

  return {
    canManage,
    teamName: space?.kind === "organization" ? space.name : null,
    blocked,
    busy,
    checkingPlan: billing.isLoading,
    upgrade,
    setUpgrade,
    waiting,
    authorize,
    remove,
    connecting: connect.isPending ? connect.variables : null,
    refresh,
  };
}

function AppLogo({ app }: { app: AppIntegration }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-white text-sm font-semibold text-neutral-600"
    >
      {app.logo && app.logo !== failedSrc ? (
        <img
          src={app.logo}
          alt=""
          className="size-7 object-contain"
          loading="lazy"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(app.logo)}
        />
      ) : (
        app.name[0]?.toUpperCase()
      )}
    </span>
  );
}

function AppRow({
  app,
  account,
}: {
  app: AppIntegration;
  account: ReturnType<typeof useAppAccount>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const connected = app.status === "connected";
  const needsAuth = app.status === "disconnected" || app.status === "expired";
  const connecting = account.connecting === app.slug;
  const ConnectIcon = connecting
    ? Loader2
    : account.blocked
      ? LockKeyhole
      : ArrowUpRight;
  const connectLabel =
    app.status === "expired" ? t("apps.reconnect") : t("apps.connect");
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2 px-3 py-3 @md:gap-4 @md:px-4">
        <button
          type="button"
          className="group flex min-w-0 basis-full items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring @sm:flex-1"
          aria-expanded={open}
          aria-label={`${app.name} · ${t("apps.viewActions")}`}
          title={t("apps.viewActions")}
          onClick={() => setOpen(!open)}
        >
          <AppLogo app={app} />
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-medium wrap-anywhere">
                {app.name}
              </span>
              {(!account.canManage || app.status !== "disconnected") && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-xs text-muted-foreground",
                    connected && "text-emerald-700 dark:text-emerald-400",
                    app.status === "expired" &&
                      "text-amber-700 dark:text-amber-400",
                  )}
                >
                  {connected && <CircleCheck className="size-3.5" />}
                  {t(`apps.status.${app.status}`)}
                </span>
              )}
            </span>
            <span
              className={cn(
                "text-xs leading-5 text-muted-foreground wrap-anywhere",
                open ? "block" : "line-clamp-2",
              )}
            >
              {app.description || app.categories.join(" · ")}
            </span>
          </span>
          <ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground",
              open && "rotate-90",
            )}
          />
        </button>
        {account.canManage && (needsAuth || app.accountId) && (
          <div className="ml-13 flex items-center gap-1 @sm:ml-0">
            {needsAuth && (
              <Button
                size="sm"
                variant="outline"
                disabled={account.busy || account.checkingPlan}
                title={account.blocked ? t("apps.upgrade") : undefined}
                aria-label={`${connectLabel} ${app.name}`}
                onClick={() => void account.authorize(app.slug)}
              >
                <ConnectIcon
                  className={connecting ? "animate-spin" : undefined}
                />
                {connecting ? t("apps.connecting") : connectLabel}
              </Button>
            )}
            {app.accountId && (
              <Button
                size="icon"
                variant="ghost"
                disabled={account.busy}
                title={t("apps.disconnect")}
                aria-label={`${t("apps.disconnect")} ${app.name}`}
                onClick={() => account.remove(app)}
              >
                <Unplug className="text-muted-foreground" />
              </Button>
            )}
          </div>
        )}
      </div>
      {open && <AppActions slug={app.slug} />}
    </li>
  );
}

function AppActions({ slug }: { slug: string }) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const query = useAppActions({ ...useAppClient(), slug, search });
  return (
    <div className="space-y-3 border-t bg-muted/30 p-3 @lg:px-4 @lg:pl-16">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{t("apps.actions")}</h2>
        <AppSearch
          value={search}
          onChange={setSearch}
          label={t("apps.searchActions")}
        />
      </div>
      <Results query={query} empty={t("apps.emptyActions")}>
        <ul className="max-h-80 divide-y overflow-y-auto overscroll-contain">
          {query.items.map((action) => (
            <li
              key={action.slug}
              className="space-y-1 py-2 text-sm wrap-anywhere"
            >
              <p className="font-medium">{action.name}</p>
              <p className="text-xs leading-5 text-muted-foreground">
                {action.description}
              </p>
            </li>
          ))}
        </ul>
      </Results>
    </div>
  );
}

function AppSearch({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  label: string;
}) {
  return (
    <div className="relative order-last w-full @lg:order-none @lg:w-auto @lg:min-w-32 @lg:flex-1">
      <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        aria-label={label}
        className="bg-background pl-8"
      />
    </div>
  );
}

function Results({
  query,
  empty,
  children,
}: {
  query: ReturnType<typeof useApps> | ReturnType<typeof useAppActions>;
  empty: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  if (query.isPending || query.isDebouncing) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" />
        {t("common.loading")}
      </div>
    );
  }
  return (
    <>
      {query.items.length
        ? children
        : !query.isError && (
            <p
              role="status"
              className="py-8 text-center text-sm text-muted-foreground"
            >
              {empty}
            </p>
          )}
      {query.isError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-center gap-2 text-sm text-destructive"
        >
          {t("apps.loadFailed")}
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetching}
            onClick={() =>
              void (query.isFetchNextPageError
                ? query.fetchNextPage()
                : query.refetch())
            }
          >
            {t("apps.retry")}
          </Button>
        </div>
      )}
      {query.hasNextPage && !query.isError && (
        <div className="flex justify-center">
          <Button
            size="sm"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage && <Loader2 className="animate-spin" />}
            {t("apps.loadMore")}
          </Button>
        </div>
      )}
    </>
  );
}
