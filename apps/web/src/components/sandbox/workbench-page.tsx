import { useEffect } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SandboxTerminal } from "./sandbox-terminal";
import {
  sandboxApiBase,
  sandboxStatusChip,
  useSandboxRestart,
  useSandboxStatus,
  useSandboxStop,
  type SandboxTarget,
} from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";

function snapshotSandbox(base: string) {
  const url = `/api${base}/snapshot`;
  if (navigator.sendBeacon?.(url)) return;
  void fetch(url, {
    method: "POST",
    credentials: "include",
    keepalive: true,
  }).catch(() => {});
}

export function WorkbenchPage({
  target,
  title,
  backTo,
  backLabel,
}: {
  target: SandboxTarget;
  title: string;
  backTo: string;
  backLabel: string;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const status = useSandboxStatus(target);
  const stop = useSandboxStop(target);
  const restart = useSandboxRestart(target);

  const base = sandboxApiBase(target);
  useEffect(() => {
    const snapshot = () => snapshotSandbox(base);
    window.addEventListener("pagehide", snapshot);
    return () => {
      window.removeEventListener("pagehide", snapshot);
      snapshot();
    };
  }, [base]);

  const s = status.data;
  const chip = sandboxStatusChip(s?.status ?? "none", t);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-3">
        <Link
          to={backTo}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel}
        </Link>
        <span className="text-muted-foreground">/</span>
        <h1 className="min-w-0 truncate text-lg font-semibold">{title}</h1>
        <Badge variant={chip.tone}>{chip.label}</Badge>
        {s?.exists && s.hasSnapshot && (
          <Badge variant="secondary" title={t("sandbox.settings.snapshotHint")}>
            {t("sandbox.settings.snapshotSaved")}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!s?.exists || stop.isPending}
            onClick={() =>
              stop.mutate(undefined, { onSuccess: () => navigate(backTo) })
            }
          >
            {t("sandbox.panel.stop")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={restart.isPending}
            onClick={() => restart.mutate()}
          >
            {t("sandbox.panel.restart")}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 p-4">
        <SandboxTerminal target={target} className="h-full" />
      </div>
    </div>
  );
}
