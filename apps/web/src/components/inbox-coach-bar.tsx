import { Sparkles, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useProcessInbox } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

export function InboxCoachBar() {
  const { t } = useI18n();
  const openTaskDetail = useUiStore((s) => s.openTaskDetail);
  const process = useProcessInbox();

  const errorMessage = process.error
    ? process.error instanceof Error
      ? process.error.message
      : String(process.error)
    : null;

  function start() {
    process.mutate(undefined, {
      onSuccess: (result) => {
        openTaskDetail(result.taskId);
      },
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-card/40 px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="flex flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Sparkles className="h-4 w-4 text-primary" />
            {t("inbox.coach.title")}
          </div>
          <p className="text-xs text-muted-foreground">{t("inbox.coach.description")}</p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={start}
          disabled={process.isPending}
        >
          {process.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
          {process.isPending ? t("inbox.coach.starting") : t("inbox.coach.cta")}
        </Button>
      </div>
      {errorMessage && (
        <p className="text-xs text-destructive">{errorMessage}</p>
      )}
    </div>
  );
}
