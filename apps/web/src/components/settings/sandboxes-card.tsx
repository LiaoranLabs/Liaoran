import { Box, ChevronRight, Trash2 } from "lucide-react";
import { Link } from "react-router";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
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
  sandboxDisplayName,
  sandboxStatusChip,
  useSandboxList,
  useSandboxPurge,
  useSandboxStop,
  type SandboxListEntry,
} from "@/hooks/use-sandbox";
import { useI18n } from "@/lib/i18n";

/** List row = status + snapshot info + delete. The workbench itself
 * (terminal / files) lives on the detail page the row links to. */
function SandboxRow({
  entry,
  projectName,
}: {
  entry: SandboxListEntry;
  projectName: string;
}) {
  const { t } = useI18n();
  const purge = useSandboxPurge();
  const stop = useSandboxStop({ sandboxKey: entry.sandboxKey });
  // Probed container liveness (list endpoint), refreshed by the 10s
  // poll + action invalidations.
  const chip = sandboxStatusChip(entry.status, t);
  return (
    <li className="flex items-center gap-3 px-1 py-2">
      <Link
        to={`/settings/sandboxes/${encodeURIComponent(entry.sandboxKey)}`}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left hover:bg-accent/40"
      >
        <Box className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium">{projectName}</p>
            <Badge variant={chip.tone}>{chip.label}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("sandbox.settings.lastUsed")}{" "}
            {new Date(entry.lastUsedAt).toLocaleString()}
            {entry.hasSnapshot && (
              <span title={t("sandbox.settings.snapshotHint")}>
                {" · "}
                {t("sandbox.settings.snapshotSaved")}
              </span>
            )}
          </p>
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
      {entry.status === "running" && (
        <Button
          size="sm"
          variant="ghost"
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
        >
          {t("sandbox.panel.stop")}
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="text-destructive"
        // Must stop a running container before deleting it, or the purge
        // could orphan a still-running container against the instance cap.
        disabled={purge.isPending || entry.status === "running"}
        title={
          entry.status === "running"
            ? t("sandbox.settings.stopBeforeDelete")
            : undefined
        }
        onClick={() => {
          if (window.confirm(t("sandbox.settings.purgeConfirm"))) {
            purge.mutate(entry.sandboxKey);
          }
        }}
      >
        <Trash2 className="size-4" />
        {t("sandbox.settings.purge")}
      </Button>
    </li>
  );
}

export function SandboxesCard() {
  const { t } = useI18n();
  const list = useSandboxList();
  const { data: projects = [] } = useProjects(true);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sandbox.settings.title")}</CardTitle>
        <CardDescription>{t("sandbox.settings.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {list.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : !list.data || list.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("sandbox.settings.empty")}
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {/* Server returns rows most-recently-used first. */}
            {list.data.map((entry) => (
              <SandboxRow
                key={entry.sandboxKey}
                entry={entry}
                projectName={sandboxDisplayName(entry.projectId, projects)}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
