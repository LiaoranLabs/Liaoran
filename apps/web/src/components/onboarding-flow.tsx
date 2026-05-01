import { Bot, Filter, Inbox, ListChecks } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";

const LOOP_STEPS: Array<{
  icon: typeof Inbox;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
}> = [
  {
    icon: Inbox,
    titleKey: "onboarding.loop.capture.title",
    bodyKey: "onboarding.loop.capture.body",
  },
  {
    icon: ListChecks,
    titleKey: "onboarding.loop.clarify.title",
    bodyKey: "onboarding.loop.clarify.body",
  },
  {
    icon: Filter,
    titleKey: "onboarding.loop.focus.title",
    bodyKey: "onboarding.loop.focus.body",
  },
  {
    icon: Bot,
    titleKey: "onboarding.loop.delegate.title",
    bodyKey: "onboarding.loop.delegate.body",
  },
];

export function OnboardingFlow() {
  const { t } = useI18n();

  return (
    <section className="rounded-xl border border-border bg-card/40 p-4 shadow-sm">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-primary">
          {t("onboarding.flow.kicker")}
        </p>
        <h2 className="text-lg font-semibold tracking-[-0.02em]">
          {t("onboarding.flow.title")}
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t("onboarding.flow.description")}
        </p>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-4">
        {LOOP_STEPS.map(({ icon: Icon, titleKey, bodyKey }) => (
          <div key={titleKey} className="rounded-lg border border-border/70 bg-background/70 p-3">
            <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Icon className="h-4 w-4" />
            </div>
            <div className="text-sm font-medium">{t(titleKey)}</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{t(bodyKey)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
