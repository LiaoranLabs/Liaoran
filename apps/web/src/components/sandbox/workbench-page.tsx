import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SandboxExplorer } from "./sandbox-explorer";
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
import { cn } from "@/lib/utils";

function snapshotSandbox(base: string) {
  const url = `/api${base}/snapshot`;
  if (navigator.sendBeacon?.(url)) return;
  void fetch(url, {
    method: "POST",
    credentials: "include",
    keepalive: true,
  }).catch(() => {});
}

/**
 * Full-page workbench chrome shared by the project sandbox page and
 * the sandbox detail page. Terminal is the primary surface and fills
 * the viewport; it stays MOUNTED across tab switches (hidden via CSS)
 * so switching to Files and back keeps the WS connection and
 * scrollback instead of reconnecting the PTY.
 */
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
  const [tab, setTab] = useState<"terminal" | "files">("terminal");
  const status = useSandboxStatus(target);
  const stop = useSandboxStop(target);
  const restart = useSandboxRestart(target);

  // Snapshot when the user walks away: terminal/file work would
  // otherwise only survive until the container auto-sleeps (~10 min).
  // Best-effort belt for interactive sessions — the authoritative
  // snapshot is the server-side one at every run conclusion/Stop.
  // keepalive lets the request outlive tab close; server-side it's a
  // no-op when the container isn't running.
  const base = sandboxApiBase(target);
  useEffect(() => {
    const snapshot = () => snapshotSandbox(base);
    window.addEventListener("pagehide", snapshot);
    return () => {
      window.removeEventListener("pagehide", snapshot);
      snapshot(); // SPA navigation away from the page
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
          <div className="inline-flex rounded-md border border-border bg-background">
            <button
              type="button"
              onClick={() => setTab("terminal")}
              aria-pressed={tab === "terminal"}
              className={cn(
                "px-2.5 py-1 text-xs",
                tab === "terminal"
                  ? "bg-accent/40 text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("sandbox.panel.tabTerminal")}
            </button>
            <button
              type="button"
              onClick={() => setTab("files")}
              aria-pressed={tab === "files"}
              className={cn(
                "px-2.5 py-1 text-xs",
                tab === "files"
                  ? "bg-accent/40 text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("sandbox.panel.tabFiles")}
            </button>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!s?.exists || stop.isPending}
            // Stop backs up + tears down server-side; leave the page so the
            // still-mounted terminal / file explorer don't touch the
            // container and revive it right back.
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
      <div className="min-h-0 flex-1">
        <div className={cn("h-full p-4", tab !== "terminal" && "hidden")}>
          <SandboxTerminal target={target} className="h-full" />
        </div>
        {tab === "files" && <SandboxExplorer target={target} />}
      </div>
    </div>
  );
}
