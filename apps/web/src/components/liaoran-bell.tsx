import { Bell, Loader2, Check, AlertTriangle } from "lucide-react";
import { useNavigate } from "react-router";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  useLiaoranRuns,
  useDismissAllLiaoranRuns,
  useDismissLiaoranRun,
} from "@/hooks/use-liaoran";
import { useUiStore } from "@/stores/ui";
import type { LiaoranRun } from "@liaoran/shared";

const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;

function groupRuns(runs: LiaoranRun[]): Record<"now" | "today" | "earlier", LiaoranRun[]> {
  const now: LiaoranRun[] = [];
  const today: LiaoranRun[] = [];
  const earlier: LiaoranRun[] = [];
  const t = Date.now();
  for (const r of runs) {
    if (r.status === "pending" || r.status === "running") {
      now.push(r);
      continue;
    }
    const ts = r.completedAt ? new Date(r.completedAt).getTime() : 0;
    if (t - ts < ONE_DAY_MS) today.push(r);
    else earlier.push(r);
  }
  return { now, today, earlier };
}

export function LiaoranBell() {
  const { t } = useI18n();
  const { data: runs = [] } = useLiaoranRuns();
  const dismissAll = useDismissAllLiaoranRuns();
  const dismiss = useDismissLiaoranRun();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const navigate = useNavigate();

  const hasDot = runs.some(
    (r) => r.status === "pending" || r.status === "running" || (r.unreviewedCount ?? 0) > 0,
  );

  const groups = groupRuns(runs);

  function onClickRun(r: LiaoranRun) {
    if (r.kind === "gtd-inbox") {
      navigate("/inbox");
      openAgentTerminal(r.id);
    } else if (r.kind === "gtd-task-triage") {
      const targetId = (r as unknown as { targetTaskId?: string }).targetTaskId;
      if (targetId) openTaskDetail(targetId);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("liaoran.bell.title")}
          className="relative"
        >
          <Bell className="h-4 w-4" />
          {hasDot && (
            <span
              data-testid="liaoran-bell-dot"
              className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-background"
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-h-[420px] overflow-auto p-0">
        <div className="flex items-center justify-between border-b px-3 py-2 text-xs">
          <span className="font-semibold">{t("liaoran.bell.title")}</span>
          {runs.length > 0 && (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => dismissAll.mutate()}
            >
              {t("liaoran.bell.clearAll")}
            </button>
          )}
        </div>
        {runs.length === 0 && (
          <div className="px-3 py-4 text-xs text-muted-foreground">
            {t("liaoran.bell.empty")}
          </div>
        )}
        {(["now", "today", "earlier"] as const).map((g) =>
          groups[g].length === 0 ? null : (
            <div key={g}>
              <div className="px-3 py-1 text-[10px] uppercase tracking-widest text-muted-foreground">
                {t(`liaoran.bell.group.${g}` as never)}
              </div>
              {groups[g].map((r) => (
                <LiaoranBellRow
                  key={r.id}
                  run={r}
                  onClick={() => onClickRun(r)}
                  onDismiss={() => dismiss.mutate(r.id)}
                />
              ))}
            </div>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LiaoranBellRow({
  run,
  onClick,
  onDismiss,
}: {
  run: LiaoranRun;
  onClick: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const Icon =
    run.status === "pending" || run.status === "running"
      ? Loader2
      : run.status === "failed"
        ? AlertTriangle
        : Check;
  const title =
    run.kind === "gtd-inbox"
      ? t("liaoran.bell.run.inbox")
      : t("liaoran.bell.run.task").replace("{title}", "");
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-start gap-2 border-t px-3 py-2 text-left text-xs hover:bg-muted/40"
    >
      <Icon
        className={`mt-0.5 h-3.5 w-3.5 ${
          run.status === "running"
            ? "animate-spin text-primary"
            : run.status === "failed"
              ? "text-destructive"
              : "text-emerald-400"
        }`}
      />
      <span className="flex-1 truncate">
        <span className="font-medium">{title}</span>
      </span>
      <span
        className="text-muted-foreground hover:text-foreground"
        onClick={(e) => {
          e.stopPropagation();
          onDismiss();
        }}
      >
        ×
      </span>
    </button>
  );
}
