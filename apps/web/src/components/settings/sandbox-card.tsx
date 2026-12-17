import { useCurrentSpace } from "@/hooks/use-spaces";
import { Box, ChevronDown, ChevronRight, Cpu, Lock, Trash2 } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SandboxStatusBadge } from "@/components/sandbox/status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  isSandboxUp,
  SANDBOX_STATUS_LABEL_KEYS,
  type SandboxStatus,
} from "@liaoran/shared/agent/sandbox-tools";
import {
  sandboxPerformanceSettings,
  type SandboxPerformanceMutation,
} from "@liaoran/shared/hooks/use-sandbox";
import { useBillingUsage } from "@/hooks/use-billing-usage";
import {
  SANDBOX_TERMINAL_PATH,
  useSandboxActions,
  useSandboxStatus,
} from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function SandboxDetails({ status }: { status: SandboxStatus }) {
  const { t } = useI18n();
  if (!status.lastUsedAt) return <>{t("sandbox.settings.empty")}</>;
  return (
    <>
      {t("sandbox.settings.lastUsed")}{" "}
      {new Date(status.lastUsedAt).toLocaleString()}
      {status.hasSnapshot && (
        <span title={t("sandbox.settings.snapshotHint")}>
          {" · "}
          {t("sandbox.settings.snapshotSaved")}
        </span>
      )}
    </>
  );
}

function SandboxActions({
  sandboxStatus,
  actions,
  canWrite,
}: {
  sandboxStatus: SandboxStatus["status"];
  actions: ReturnType<typeof useSandboxActions>;
  canWrite: boolean;
}) {
  const { t } = useI18n();
  const { stop, purge } = actions;
  const stopping = sandboxStatus === "stopping" || stop.isPending;
  if (sandboxStatus === "none") return null;
  return (
    <div className="ml-auto flex items-center gap-2">
      {(isSandboxUp(sandboxStatus) || stopping) && (
        <Button
          size="sm"
          variant="outline"
          disabled={!canWrite || actions.isBusy || stopping}
          onClick={() => stop.mutate()}
        >
          {t(
            stopping
              ? SANDBOX_STATUS_LABEL_KEYS.stopping
              : "sandbox.panel.stop",
          )}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="text-destructive"
        disabled={!canWrite || actions.isBusy || sandboxStatus !== "stopped"}
        title={sandboxStatus === "stopped" ? undefined : t("sandbox.settings.stopBeforeDelete")}
        onClick={() => {
          if (window.confirm(t("sandbox.settings.purgeConfirm"))) purge.mutate();
        }}
      >
        <Trash2 className="size-4" />
        {t("sandbox.settings.purge")}
      </Button>
    </div>
  );
}

function SandboxPerformance({
  status,
  canWrite,
  busy,
  mutation,
}: {
  status: SandboxStatus;
  canWrite: boolean;
  busy: boolean;
  mutation: SandboxPerformanceMutation;
}) {
  const { locale, t } = useI18n();
  const { locked, disabled, failed, hint, summary, options } = sandboxPerformanceSettings(
    locale,
    status,
    canWrite,
    busy,
    mutation,
  );
  return (
    <>
      <details className="group/size">
        <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md px-1 py-2 hover:bg-accent/40 [&::-webkit-details-marker]:hidden">
          <Cpu aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{t("sandbox.performance.title")}</span>
            <span className="block text-xs text-muted-foreground">{summary}</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground group-open/size:rotate-180"
          />
        </summary>
        <fieldset
          className="mt-2 ml-8 max-w-2xl min-w-0 space-y-3"
          aria-label={t("sandbox.performance.title")}
          aria-describedby="sandbox-performance-hint"
          disabled={disabled}
        >
          <p
            id="sandbox-performance-hint"
            role="status"
            className={locked
              ? "flex items-center gap-2 rounded-lg bg-muted p-3 text-sm"
              : "text-xs text-muted-foreground"}
          >
            {locked && <Lock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
            {hint}
          </p>
          <div className="@container">
            <div className="grid grid-cols-[auto_minmax(0,1fr)] divide-y overflow-hidden rounded-lg border border-input @lg:grid-cols-[auto_minmax(0,1fr)_repeat(3,auto)]">
              {options.map(({ value, name, use, resources, checked, isDefault }) => (
                <label
                  key={value}
                  className={cn(
                    "relative col-span-full grid cursor-pointer grid-cols-subgrid items-center gap-x-3 gap-y-0.5 px-3 py-2.5 has-checked:bg-primary/5 has-disabled:cursor-not-allowed has-enabled:hover:bg-accent/40",
                    locked && !checked && "opacity-60",
                  )}
                >
                  <input
                    type="radio"
                    name="sandbox-performance"
                    className="peer sr-only"
                    value={value}
                    checked={checked}
                    onChange={() => mutation.mutate(value)}
                  />
                  <span
                    aria-hidden="true"
                    className="flex size-4 items-center justify-center rounded-full border border-muted-foreground/50 peer-checked:border-primary peer-checked:after:size-2 peer-checked:after:rounded-full peer-checked:after:bg-primary peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {name}
                      {isDefault && (
                        <Badge variant="secondary">{t("sandbox.performance.default")}</Badge>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">{use}</span>
                  </span>
                  <span className="col-start-2 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground @lg:contents">
                    {resources.map((resource) => (
                      <span key={resource} className="@lg:text-right">{resource}</span>
                    ))}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </fieldset>
      </details>
      {failed && (
        <p role="alert" className="ml-8 text-xs text-destructive">
          {t("sandbox.performance.saveError")}
        </p>
      )}
    </>
  );
}

export function SandboxCard() {
  const { t } = useI18n();
  const { canWrite } = useCurrentSpace();
  const actions = useSandboxActions();
  const sandboxEnabled = useBillingUsage().data?.features.sandbox;
  const query = useSandboxStatus();
  const status = query.isError ? undefined : query.data;
  const terminalDisabled = actions.isBusy || status?.status === "stopping";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sandbox.settings.title")}</CardTitle>
        <CardDescription>{t("sandbox.settings.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : !status ? (
          <div className="flex items-center gap-2">
            <p role="alert" className="text-sm text-destructive">
              {t("sandbox.settings.loadError")}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => query.refetch()}
            >
              {t("spaces.retry")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 px-1 py-2">
            <Link
              to={SANDBOX_TERMINAL_PATH}
              aria-disabled={terminalDisabled}
              onClick={(event) => {
                if (terminalDisabled) event.preventDefault();
              }}
              className="flex min-w-0 grow basis-72 items-center gap-3 rounded-md text-left hover:bg-accent/40 aria-disabled:cursor-wait aria-disabled:opacity-60"
            >
              <Box className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-medium">
                    {t("sandbox.settings.open")}
                  </p>
                  <SandboxStatusBadge status={status} />
                </div>
                <p className="text-xs text-muted-foreground">
                  <SandboxDetails status={status} />
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            <SandboxActions
              sandboxStatus={status.status}
              actions={actions}
              canWrite={canWrite}
            />
          </div>
        )}
        {sandboxEnabled && status && (
          <SandboxPerformance
            status={status}
            canWrite={canWrite}
            busy={actions.isBusy || query.isFetching || query.isPaused}
            mutation={actions.setPerformance}
          />
        )}
      </CardContent>
    </Card>
  );
}
