import { Sparkles, Loader2, ArrowRight, ListChecks } from "lucide-react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { useProcessInbox, useTasks } from "@/hooks/use-tasks";
import { useLastInboxLiaoranRun } from "@/hooks/use-liaoran";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

// Emerald is Liaoran's completion color across the inbox surface
// (the done-unreviewed bar uses emerald-500 for border/kicker). The
// Clarify CTA reuses it so the action and the result share one hue.
const CLARIFY_BUTTON_CLASS =
  "bg-emerald-600 text-white hover:bg-emerald-600/90 focus-visible:ring-emerald-500/30";

function fmtRelative(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  return `${days}d`;
}

function interp(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    k in vars ? String(vars[k]) : `{${k}}`,
  );
}

export function InboxLiaoranBar() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const process = useProcessInbox();
  const { data: lastRun } = useLastInboxLiaoranRun();
  // Same query the inbox page already runs — React Query dedupes.
  const { data: inboxTasks } = useTasks({ status: "inbox" });
  const hasInbox = (inboxTasks?.length ?? 0) > 0;
  const clarifyDisabled = process.isPending || !hasInbox;

  const errorMessage = process.error
    ? process.error instanceof Error
      ? process.error.message
      : String(process.error)
    : null;

  function start() {
    process.mutate(undefined, {
      onSuccess: (result) => {
        openAgentTerminal(result.agentTaskId);
      },
    });
  }

  const now = Date.now();
  const completedAtMs = lastRun?.completedAt ? new Date(lastRun.completedAt).getTime() : null;
  const isRecent =
    completedAtMs !== null && now - completedAtMs < TWENTY_FOUR_HOURS_MS;

  let state: "idle" | "running" | "done-unreviewed" | "done-reviewed";
  if (!lastRun) {
    state = "idle";
  } else if (lastRun.status === "pending" || lastRun.status === "running") {
    state = "running";
  } else if ((lastRun.unreviewedCount ?? 0) > 0) {
    state = "done-unreviewed";
  } else if (isRecent) {
    state = "done-reviewed";
  } else {
    state = "idle";
  }

  const relativeTime = lastRun?.completedAt
    ? fmtRelative(new Date(lastRun.completedAt))
    : "";

  if (state === "running" && lastRun) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          {t("inbox.liaoran.running.title")}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => openAgentTerminal(lastRun.id)}
        >
          {t("inbox.liaoran.running.cta")}
          <ArrowRight className="ml-1 h-3 w-3" />
        </Button>
      </div>
    );
  }

  if (state === "done-unreviewed" && lastRun) {
    const summary = lastRun.liaoranSummary;
    const touched = summary?.touchedTasks.length ?? 0;
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3">
        <div className="flex flex-col gap-0.5">
          <div className="text-xs font-medium uppercase tracking-widest text-emerald-400">
            {interp(t("inbox.liaoran.done.kicker"), { time: relativeTime })}
          </div>
          <div className="text-sm">
            {interp(t("inbox.liaoran.done.bodyTouched"), { touched })} ·{" "}
            <strong>
              {interp(t("inbox.liaoran.done.bodyReview"), { count: lastRun.unreviewedCount ?? 0 })}
            </strong>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={() => navigate("/filters?filter=to-review")}
          >
            <ListChecks className="mr-1 h-3 w-3" />
            {interp(t("inbox.liaoran.done.reviewCta"), {
              count: lastRun.unreviewedCount ?? 0,
            })}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={start}
            disabled={clarifyDisabled}
            className={CLARIFY_BUTTON_CLASS}
          >
            {t("inbox.liaoran.runAgain")}
          </Button>
        </div>
      </div>
    );
  }

  if (state === "done-reviewed") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
        <span>{interp(t("inbox.liaoran.doneAll.title"), { time: relativeTime })}</span>
        <Button
          type="button"
          size="sm"
          onClick={start}
          disabled={clarifyDisabled}
          className={CLARIFY_BUTTON_CLASS}
        >
          {t("inbox.liaoran.runAgain")}
        </Button>
      </div>
    );
  }

  // Idle (default).
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="flex flex-1 flex-col gap-1">
          <div className="text-xs font-medium uppercase tracking-widest text-primary">
            {t("inbox.liaoran.kicker")}
          </div>
          <div className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="h-4 w-4 text-primary" />
            {t("inbox.liaoran.title")}
          </div>
          <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
            {t("inbox.liaoran.description")}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={start}
          disabled={clarifyDisabled}
          className={`shrink-0 ${CLARIFY_BUTTON_CLASS}`}
        >
          {process.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <ArrowRight className="h-3 w-3" />
          )}
          {process.isPending ? t("inbox.liaoran.starting") : t("inbox.liaoran.cta")}
        </Button>
      </div>
      {errorMessage && (
        <p className="text-xs text-destructive">{errorMessage}</p>
      )}
    </div>
  );
}
