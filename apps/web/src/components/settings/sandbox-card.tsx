import { useCurrentSpace } from "@/hooks/use-spaces";
import { Box, ChevronRight, Trash2 } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  SANDBOX_TERMINAL_PATH,
  useSandboxActions,
  useSandboxStatus,
} from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";

function SandboxDetails({ status }: { status: SandboxStatus | undefined }) {
  const { t } = useI18n();
  if (!status?.lastUsedAt) return <>{t("sandbox.settings.empty")}</>;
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
}: {
  sandboxStatus: SandboxStatus["status"];
}) {
  const { t } = useI18n();
  const { stop, purge } = useSandboxActions();
  const { canWrite } = useCurrentSpace();
  const stopping = sandboxStatus === "stopping" || stop.isPending;
  return (
    <>
      {(isSandboxUp(sandboxStatus) || stopping) && (
        <Button
          size="sm"
          variant="ghost"
          disabled={!canWrite || stopping || sandboxStatus === "starting"}
          onClick={() => stop.mutate()}
        >
          {t(
            stopping
              ? SANDBOX_STATUS_LABEL_KEYS.stopping
              : "sandbox.panel.stop",
          )}
        </Button>
      )}
      {sandboxStatus !== "none" && (
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          disabled={!canWrite || purge.isPending || sandboxStatus !== "stopped"}
          title={
            sandboxStatus === "stopped"
              ? undefined
              : t("sandbox.settings.stopBeforeDelete")
          }
          onClick={() => {
            if (window.confirm(t("sandbox.settings.purgeConfirm"))) {
              purge.mutate();
            }
          }}
        >
          <Trash2 className="size-4" />
          {t("sandbox.settings.purge")}
        </Button>
      )}
    </>
  );
}

export function SandboxCard() {
  const { t } = useI18n();
  const status = useSandboxStatus();
  const sandboxStatus = status.data?.status ?? "none";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sandbox.settings.title")}</CardTitle>
        <CardDescription>{t("sandbox.settings.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {status.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : (
          <div className="flex items-center gap-3 px-1 py-2">
            <Link
              to={SANDBOX_TERMINAL_PATH}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left hover:bg-accent/40"
            >
              <Box className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium">
                    {t("sandbox.settings.open")}
                  </p>
                  <Badge
                    variant={
                      sandboxStatus === "running" ? "default" : "secondary"
                    }
                  >
                    {t(SANDBOX_STATUS_LABEL_KEYS[sandboxStatus])}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  <SandboxDetails status={status.data} />
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
            <SandboxActions sandboxStatus={sandboxStatus} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
