import {
  accountDeletionStatus,
  type BackofficeUserDetailResponse,
  type TranslationKey,
} from "@liaoran/shared";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { AccountBilling } from "@/components/backoffice/account-billing";
import { AccountDeletionControl } from "@/components/backoffice/account-deletion-control";
import { AccountOverview } from "@/components/backoffice/account-overview";
import { AccountStatusBadge } from "@/components/backoffice/account-status-badge";
import { AccountUsage } from "@/components/backoffice/account-usage";
import { BackofficeSandboxes } from "@/components/backoffice/backoffice-sandboxes";
import { BackofficeSchedules } from "@/components/backoffice/backoffice-schedules";
import { BackofficeShell } from "@/components/backoffice/backoffice-shell";
import { KeyValue, Panel } from "@/components/backoffice/detail";
import { WorkLoopControl } from "@/components/backoffice/work-loop-control";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBackofficeUserDetail } from "@/hooks/use-backoffice";
import { formatDate } from "@/lib/backoffice-format";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const TABS = [
  "overview",
  "billing",
  "usage",
  "schedules",
  "sandboxes",
  "deletion",
] as const;
type Tab = (typeof TABS)[number];

const TAB_LABELS: Record<Tab, TranslationKey> = {
  overview: "backoffice.tab.overview",
  billing: "backoffice.tab.billing",
  usage: "backoffice.drawer.usage",
  schedules: "backoffice.drawer.schedules",
  sandboxes: "backoffice.sandboxes.title",
  deletion: "backoffice.tab.deletion",
};

export default function BackofficeUserPage() {
  const { t } = useI18n();
  const { userId } = useParams<{ userId: string }>();
  const detail = useBackofficeUserDetail(userId ?? null);

  return (
    <BackofficeShell>
      {detail.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-12 w-96" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : detail.isError || !detail.data ? (
        <div className="rounded-lg border p-4 text-sm text-destructive">
          {t("backoffice.loadFailed")}
        </div>
      ) : (
        <Account data={detail.data} />
      )}
    </BackofficeShell>
  );
}

function Account({ data }: { data: BackofficeUserDetailResponse }) {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const { user } = data;
  const live = ["active", "pending"].includes(
    accountDeletionStatus(user.deletion),
  );
  const tabs = TABS.filter((tab) =>
    tab === "deletion"
      ? Boolean(user.deletion)
      : tab === "schedules" || tab === "sandboxes"
        ? live
        : true,
  );
  const tab =
    tabs.find((candidate) => candidate === params.get("tab")) ?? "overview";
  const readOnly = Boolean(user.deletion);

  return (
    <>
      <AccountHeader data={data} />
      <nav className="flex shrink-0 flex-wrap gap-1 border-b">
        {tabs.map((candidate) => (
          <Link
            key={candidate}
            to={candidate === "overview" ? "." : `?tab=${candidate}`}
            replace
            aria-current={candidate === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-1.5 text-sm",
              candidate === tab
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(TAB_LABELS[candidate])}
          </Link>
        ))}
      </nav>
      {tab === "overview" && <AccountOverview data={data} live={live} />}
      {tab === "billing" && <AccountBilling data={data} />}
      {tab === "usage" && <AccountUsage data={data} />}
      {tab === "schedules" && (
        <>
          <Panel title={t("backoffice.workLoop.title")}>
            <WorkLoopControl userId={user.id} readOnly={readOnly} />
          </Panel>
          <div className="rounded-lg border p-3">
            <BackofficeSchedules
              key={user.id}
              userId={user.id}
              readOnly={readOnly}
            />
          </div>
        </>
      )}
      {tab === "sandboxes" && (
        <Panel key={user.id} title={t("backoffice.sandboxes.title")}>
          <BackofficeSandboxes userId={user.id} readOnly={readOnly} />
        </Panel>
      )}
      {tab === "deletion" && user.deletion && (
        <Panel title={t("backoffice.tab.deletion")}>
          <KeyValue
            label={t("backoffice.deletion.requestedAt")}
            value={formatDate(user.deletion.requestedAt)}
          />
          <KeyValue
            label={t("backoffice.deletion.purgeAfter")}
            value={formatDate(user.deletion.purgeAfter)}
          />
          {user.deletion.processingAt && (
            <KeyValue
              label={t("backoffice.deletion.processingAt")}
              value={formatDate(user.deletion.processingAt)}
            />
          )}
          {user.deletion.completedAt ? (
            <KeyValue
              label={t("backoffice.deletion.completedAt")}
              value={formatDate(user.deletion.completedAt)}
            />
          ) : (
            <AccountDeletionControl
              key={user.id}
              userId={user.id}
              email={user.email || user.name || user.id}
              processing={Boolean(user.deletion.processingAt)}
            />
          )}
        </Panel>
      )}
    </>
  );
}

function AccountHeader({ data }: { data: BackofficeUserDetailResponse }) {
  const { t } = useI18n();
  const { user } = data;
  const title = user.email || user.name || user.id;

  async function copyId() {
    try {
      await navigator.clipboard.writeText(user.id);
      toast.success(t("backoffice.account.copied"));
    } catch {
      toast.error(t("backoffice.account.copyFailed"));
    }
  }

  return (
    <header className="flex shrink-0 flex-wrap items-start gap-3">
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold uppercase text-muted-foreground"
      >
        {title.slice(0, 2)}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-xs text-muted-foreground">
          <Link to="/backoffice" className="underline underline-offset-2">
            {t("backoffice.nav.accounts")}
          </Link>
          {" / "}
          {title}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-all text-xl font-semibold tracking-normal">
            {title}
          </h1>
          <Badge className="capitalize">{data.entitlement.effectivePlan}</Badge>
          <Badge variant="outline">
            {t(
              user.kind === "organization"
                ? "spaces.organization"
                : "spaces.personal",
            )}
          </Badge>
          <AccountStatusBadge deletion={user.deletion} />
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {user.email && user.name ? <span>{user.name}</span> : null}
          {user.ownerUserId ? (
            <span>
              {t("spaces.owner")}:{" "}
              <Link
                to={`/backoffice/users/${encodeURIComponent(user.ownerUserId)}`}
                className="underline underline-offset-2"
              >
                {user.ownerEmail ?? user.ownerUserId}
              </Link>
            </span>
          ) : null}
          <code className="break-all font-mono">{user.id}</code>
          <Button size="xs" variant="ghost" onClick={() => void copyId()}>
            {t("backoffice.account.copyId")}
          </Button>
          <span>
            {t("backoffice.column.created")} {formatDate(user.createdAt)}
          </span>
          <span>
            {t("backoffice.column.updated")} {formatDate(user.updatedAt)}
          </span>
          <span>
            DO{" "}
            <code className="break-all font-mono">{user.doId ?? "-"}</code>
          </span>
        </div>
      </div>
    </header>
  );
}
