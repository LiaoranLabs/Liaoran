import {
  ArrowUpRight,
  Filter,
  Inbox,
  ListChecks,
  Repeat,
  Target,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import { cn } from "@/lib/utils";

const LOOP_STEPS: Array<{
  icon: typeof Inbox;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
  to: string;
}> = [
  {
    icon: Inbox,
    titleKey: "onboarding.loop.capture.title",
    bodyKey: "onboarding.loop.capture.body",
    to: "/inbox",
  },
  {
    icon: ListChecks,
    titleKey: "onboarding.loop.clarify.title",
    bodyKey: "onboarding.loop.clarify.body",
    // Clarify happens via the Clarify button on the inbox toolbar,
    // so dropping the user there is the most direct next step.
    to: "/inbox",
  },
  {
    icon: Filter,
    titleKey: "onboarding.loop.organize.title",
    bodyKey: "onboarding.loop.organize.body",
    // Filters are the natural surface for browsing organized buckets.
    to: "/filters",
  },
  {
    icon: Repeat,
    titleKey: "onboarding.loop.focus.title",
    bodyKey: "onboarding.loop.focus.body",
    to: "/review",
  },
  {
    icon: Target,
    titleKey: "onboarding.loop.delegate.title",
    bodyKey: "onboarding.loop.delegate.body",
    // Engage = pick the next right thing. Today is the focus surface.
    to: "/today",
  },
];

export function OnboardingFlow({
  onSelect,
}: {
  /**
   * Click handler for each step card. Receives the destination path.
   * The onboarding page wires this to a mark-complete + navigate so
   * the gate releases; if omitted, cards render disabled.
   */
  onSelect?: (to: string) => void;
}) {
  const { t } = useI18n();
  const interactive = !!onSelect;

  return (
    <section className="rounded-xl border border-border bg-card/40 p-4 shadow-sm">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium uppercase tracking-widest text-primary">
          {t("onboarding.flow.kicker")}
        </p>
        <h2 className="text-lg font-semibold tracking-tight">
          {t("onboarding.flow.title")}
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {t("onboarding.flow.description")}
        </p>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {LOOP_STEPS.map(({ icon: Icon, titleKey, bodyKey, to }) => (
          <button
            key={titleKey}
            type="button"
            onClick={() => onSelect?.(to)}
            disabled={!interactive}
            className={cn(
              "group flex flex-col rounded-lg border border-border/70 bg-background/70 p-3 text-left transition",
              interactive
                ? "hover:border-primary/40 hover:bg-accent/40"
                : "cursor-default",
            )}
          >
            <div className="mb-2 flex items-center justify-between">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Icon className="h-4 w-4" />
              </div>
              {interactive && (
                <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              )}
            </div>
            <div className="text-sm font-medium">{t(titleKey)}</div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t(bodyKey)}
            </p>
          </button>
        ))}
      </div>
    </section>
  );
}
