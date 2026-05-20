import { Inbox, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useSeedSampleInbox } from "@/hooks/use-tasks";
import {
  useMarkOnboardingComplete,
  useOnboardingComplete,
  useResetOnboarding,
} from "@/hooks/use-users";
import { useI18n } from "@/lib/i18n";

export function InboxEmptyState() {
  const { t } = useI18n();
  const onboardingComplete = useOnboardingComplete();
  const seed = useSeedSampleInbox();
  const markComplete = useMarkOnboardingComplete();
  const reset = useResetOnboarding();

  const showSampleCta = onboardingComplete === false;
  const showResetLink = onboardingComplete === true;

  return (
    <div className="flex flex-col gap-4">
      {showSampleCta && (
        <div className="flex flex-col gap-3 rounded-xl border border-primary/20 bg-primary/5 px-6 py-5">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-widest text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              {t("inbox.sample.kicker")}
            </div>
            <h3 className="text-sm font-semibold">{t("inbox.sample.title")}</h3>
            <p className="max-w-xl text-xs leading-5 text-muted-foreground">
              {t("inbox.sample.description")}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              size="sm"
              onClick={() => seed.mutate()}
              disabled={seed.isPending}
            >
              {seed.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              {seed.isPending
                ? t("inbox.sample.seeding")
                : t("inbox.sample.cta")}
            </Button>
            <button
              type="button"
              onClick={() => markComplete.mutate()}
              disabled={markComplete.isPending}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {t("inbox.sample.skip")}
            </button>
          </div>
        </div>
      )}

      <Empty className="border border-border bg-card/30 py-10">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="h-11 w-11 rounded-full bg-primary/10 text-primary">
            <Inbox className="h-5 w-5" />
          </EmptyMedia>
          <EmptyTitle>{t("inbox.empty.title")}</EmptyTitle>
          <EmptyDescription>{t("inbox.empty.description")}</EmptyDescription>
          <EmptyDescription className="text-xs">
            {t("inbox.empty.hint")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>

      {showResetLink && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() =>
              reset.mutate(undefined, {
                onSuccess: () => toast.success(t("inbox.sample.resetDone")),
              })
            }
            disabled={reset.isPending}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground/70 hover:text-foreground"
          >
            {reset.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RotateCcw className="h-3 w-3" />
            )}
            {t("inbox.sample.resetCta")}
          </button>
        </div>
      )}
    </div>
  );
}
