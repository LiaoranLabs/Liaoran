import { useEffect, useState } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SandboxJobsList } from "./sandbox-jobs-card";
import { SandboxTerminal } from "./sandbox-terminal";
import {
  SANDBOX_API,
  SANDBOX_STATUS_LABEL_KEYS,
} from "@liaoran/shared/agent/sandbox-tools";
import { useSandboxActions, useSandboxStatus } from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";
import { scopedHeaders } from "@/api/client";
import { isSpaceReadOnly } from "@/lib/space-session";
import { useCurrentSpace } from "@/hooks/use-spaces";

function snapshotSandbox() {
  if (isSpaceReadOnly()) return;
  const url = `/api${SANDBOX_API}/snapshot`;
  void fetch(url, {
    method: "POST",
    credentials: "include",
    headers: scopedHeaders(),
    keepalive: true,
  }).catch(() => {});
}

export function WorkbenchPage({
  title,
  backTo,
  backLabel,
}: {
  title: string;
  backTo: string;
  backLabel: string;
}) {
  const { canWrite, space } = useCurrentSpace();
  const { t } = useI18n();
  const navigate = useNavigate();
  const status = useSandboxStatus();
  const { stop, restart } = useSandboxActions();
  const [terminalGeneration, setTerminalGeneration] = useState(0);

  useEffect(() => {
    window.addEventListener("pagehide", snapshotSandbox);
    return () => {
      window.removeEventListener("pagehide", snapshotSandbox);
      snapshotSandbox();
    };
  }, []);

  const s = status.data;
  const sandboxStatus = s?.status ?? "none";
  const stopping = sandboxStatus === "stopping" || stop.isPending;
  const busy = stopping || sandboxStatus === "starting";

  if (!canWrite)
    return (
      <p className="p-6 text-sm text-muted-foreground">
        {t("spaces.readOnly")}
      </p>
    );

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
        <Badge variant={sandboxStatus === "running" ? "default" : "secondary"}>
          {t(SANDBOX_STATUS_LABEL_KEYS[sandboxStatus])}
        </Badge>
        {s?.hasSnapshot && (
          <Badge variant="secondary" title={t("sandbox.settings.snapshotHint")}>
            {t("sandbox.settings.snapshotSaved")}
          </Badge>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <Popover>
            <PopoverTrigger render={<Button size="sm" variant="outline" />}>
              {t("sandbox.jobs.title")}
              <ChevronDown aria-hidden="true" className="text-muted-foreground group-aria-expanded/button:rotate-180" />
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label={t("sandbox.jobs.title")}
              className="max-h-[min(28rem,var(--available-height))] w-[min(32rem,var(--available-width))] overflow-y-auto p-3"
            >
              <SandboxJobsList tenantId={space?.id ?? null} />
            </PopoverContent>
          </Popover>
          <Button
            size="sm"
            variant="outline"
            disabled={sandboxStatus === "none" || stopping}
            onClick={() =>
              stop.mutate(undefined, { onSuccess: () => navigate(backTo) })
            }
          >
            {t(
              stopping
                ? SANDBOX_STATUS_LABEL_KEYS.stopping
                : "sandbox.panel.stop",
            )}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={restart.isPending || busy}
            onClick={() =>
              restart.mutate(undefined, {
                onSuccess: () => setTerminalGeneration((generation) => generation + 1),
              })
            }
          >
            {t("sandbox.panel.restart")}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 p-4">
        <SandboxTerminal key={terminalGeneration} className="h-full" />
      </div>
    </div>
  );
}
