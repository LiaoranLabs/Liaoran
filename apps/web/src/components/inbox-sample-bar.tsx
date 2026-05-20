import { Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClearSampleInbox, useHasSampleInbox } from "@/hooks/use-tasks";
import { useMarkOnboardingComplete } from "@/hooks/use-users";
import { useI18n } from "@/lib/i18n";

/**
 * Shows when the user has seeded the sample inbox (W2 walkthrough) and
 * still has those rows around. Clearing samples doubles as the
 * "I'm done with onboarding" signal — we mark the user complete and
 * confirm with a toast.
 */
export function InboxSampleBar() {
  const { t } = useI18n();
  const { data: hasSample = false } = useHasSampleInbox();
  const clear = useClearSampleInbox();
  const markComplete = useMarkOnboardingComplete();

  if (!hasSample) return null;

  function handleClear() {
    clear.mutate(undefined, {
      onSuccess: () => {
        markComplete.mutate(undefined, {
          onSuccess: () => {
            toast.success(t("inbox.sample.cleared"));
          },
        });
      },
    });
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
        <span>{t("inbox.sample.activeBanner")}</span>
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={handleClear}
        disabled={clear.isPending || markComplete.isPending}
        className="h-7 gap-1 px-2"
      >
        {clear.isPending ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <X className="h-3 w-3" />
        )}
        {t("inbox.sample.clearCta")}
      </Button>
    </div>
  );
}
