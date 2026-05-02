import { Sparkles, Loader2, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useProcessInbox } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

export function InboxCoachBar() {
  const { t } = useI18n();
  const openAgentTerminal = useUiStore((s) => s.openAgentTerminal);
  const process = useProcessInbox();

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

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="flex flex-1 flex-col gap-1">
          <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
            {t("inbox.coach.kicker")}
          </div>
          <div className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="h-4 w-4 text-primary" />
            {t("inbox.coach.title")}
          </div>
          <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
            {t("inbox.coach.description")}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={start}
          disabled={process.isPending}
          className="shrink-0"
        >
          {process.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <ArrowRight className="h-3 w-3" />
          )}
          {process.isPending ? t("inbox.coach.starting") : t("inbox.coach.cta")}
        </Button>
      </div>
      {errorMessage && (
        <p className="text-xs text-destructive">{errorMessage}</p>
      )}
    </div>
  );
}
