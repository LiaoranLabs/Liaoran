import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Inbox,
  Loader2,
  Sparkles,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { AutoLiaoranBadge } from "@/components/auto-liaoran-badge";
import { OnboardingFlow } from "@/components/onboarding-flow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAutoLiaoran } from "@/hooks/use-auto-liaoran";
import { useCaptureTask, useSeedSampleInbox } from "@/hooks/use-tasks";
import {
  useCurrentUser,
  useMarkOnboardingComplete,
} from "@/hooks/use-users";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";

// Vocabulary cheatsheet — six GTD primitives a brand-new user has to
// internalize to make sense of the rest of the app. Order matches GTD
// canonical sequence (action → outcome → contexts → buckets).
const CONCEPTS: Array<{ titleKey: TranslationKey; bodyKey: TranslationKey }> = [
  {
    titleKey: "onboarding.concepts.nextAction.title",
    bodyKey: "onboarding.concepts.nextAction.body",
  },
  {
    titleKey: "onboarding.concepts.project.title",
    bodyKey: "onboarding.concepts.project.body",
  },
  {
    titleKey: "onboarding.concepts.context.title",
    bodyKey: "onboarding.concepts.context.body",
  },
  {
    titleKey: "onboarding.concepts.someday.title",
    bodyKey: "onboarding.concepts.someday.body",
  },
  {
    titleKey: "onboarding.concepts.reference.title",
    bodyKey: "onboarding.concepts.reference.body",
  },
  {
    titleKey: "onboarding.concepts.waiting.title",
    bodyKey: "onboarding.concepts.waiting.body",
  },
];

export default function OnboardingPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data: me } = useCurrentUser();
  const seed = useSeedSampleInbox();
  const markComplete = useMarkOnboardingComplete();

  // Auto-seed the canonical sample inbox the first time a fresh user
  // lands here, so they see the 5-step walkthrough waiting in /inbox
  // after they hit Done. seedSampleInbox is idempotent on the backend,
  // and the ref guard prevents StrictMode double-effects from firing
  // two requests.
  const seededRef = useRef(false);
  useEffect(() => {
    if (!me || me.onboardingCompletedAt || seededRef.current) return;
    seededRef.current = true;
    seed.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.onboardingCompletedAt]);

  function handleDone(next: string) {
    if (me?.onboardingCompletedAt) {
      navigate(next);
      return;
    }
    markComplete.mutate(undefined, {
      onSuccess: () => navigate(next),
    });
  }

  const done = markComplete.isPending;

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <header className="border-b border-border px-6 py-5">
        <p className="text-xs font-medium uppercase tracking-widest text-primary">
          {t("onboarding.kicker")}
        </p>
        <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("onboarding.title")}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              {t("onboarding.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleDone("/inbox")}
            disabled={done}
            className="self-start text-xs text-muted-foreground hover:text-foreground lg:self-end"
          >
            {t("onboarding.skip")}
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-6 px-6 py-6">
        <CaptureHero />
        <LiaoranCallout />
        <OnboardingFlow onSelect={handleDone} />
        <ConceptsPanel />
        <footer className="flex justify-end pb-2">
          <Button onClick={() => handleDone("/inbox")} disabled={done}>
            {done ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Inbox className="h-4 w-4" />
            )}
            {t("onboarding.primaryCta")}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </footer>
      </div>
    </div>
  );
}

// ── Inline capture form ─────────────────────────────────────
//
// Live quick-capture wired to /tasks/capture so the very first action
// a new user takes is the actual GTD wedge — get something out of
// your head — without ever leaving the onboarding page.
function CaptureHero() {
  const { t } = useI18n();
  const capture = useCaptureTask();
  const autoLiaoranQueue = useAutoLiaoran();
  const [text, setText] = useState("");
  const [autoLiaoran, setAutoLiaoran] = useState(false);
  const [recentlyCaptured, setRecentlyCaptured] = useState(0);

  async function maybeQueueAutoLiaoran(taskId: string) {
    if (!autoLiaoran) return;
    try {
      await autoLiaoranQueue.mutateAsync(taskId);
    } catch {
      // Non-blocking: the hook already shows localized failure copy.
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const raw = text.trim();
    if (!raw) return;
    const shouldAutoLiaoran = autoLiaoran;
    try {
      const task = await capture.mutateAsync(raw);
      setText("");
      setAutoLiaoran(false);
      setRecentlyCaptured((n) => n + 1);
      toast.success(t("onboarding.capture.success"));
      if (shouldAutoLiaoran && task?.id) {
        await maybeQueueAutoLiaoran(task.id);
      }
    } catch {
      // Non-blocking: useCaptureTask already shows localized failure copy.
    }
  }

  return (
    <section className="rounded-xl border border-primary/30 bg-primary/5 p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <p className="text-xs font-medium uppercase tracking-widest text-primary">
            {t("onboarding.capture.kicker")}
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">
            {t("onboarding.capture.title")}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t("onboarding.capture.body")}
          </p>
        </div>
        {recentlyCaptured > 0 && (
          <div className="inline-flex items-center gap-1.5 rounded-full bg-success px-2.5 py-1 text-xs text-success-foreground">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{recentlyCaptured}</span>
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-4 flex w-full items-center gap-2 rounded-xl border border-primary/40 bg-background p-2 shadow-sm focus-within:border-primary/70"
      >
        <Input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("onboarding.capture.placeholder")}
          disabled={capture.isPending || autoLiaoranQueue.isPending}
          className="h-12 flex-1 border-0 bg-transparent text-base shadow-none focus-visible:ring-0"
        />
        <AutoLiaoranBadge
          pressed={autoLiaoran}
          onPressedChange={setAutoLiaoran}
          disabled={capture.isPending || !text.trim()}
        />
        <Button
          type="submit"
          size="lg"
          className="h-12 gap-2 px-6"
          disabled={
            capture.isPending || autoLiaoranQueue.isPending || !text.trim()
          }
        >
          {capture.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          {t("onboarding.capture.submit")}
        </Button>
      </form>

      <p className="mt-3 text-xs text-muted-foreground">
        {t("onboarding.capture.tip")}
      </p>
    </section>
  );
}

// ── Liaoran callout ─────────────────────────────────────────
//
// Tells the user they don't need to set anything up — Liaoran is
// already configured and will handle the Clarify step for them. Sits
// between Capture (step 1) and the rest of the loop, framing why
// they can skip the manual classification step a vanilla GTD setup
// would force on them.
function LiaoranCallout() {
  const { t } = useI18n();
  return (
    <section className="rounded-xl border border-border bg-card/40 p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Bot className="h-4 w-4" />
        </div>
        <div className="flex-1">
          <p className="text-xs font-medium uppercase tracking-widest text-primary">
            {t("onboarding.liaoran.kicker")}
          </p>
          <h2 className="mt-1 text-base font-semibold tracking-tight">
            {t("onboarding.liaoran.title")}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t("onboarding.liaoran.body")}
          </p>
        </div>
      </div>
    </section>
  );
}

// ── Concepts cheatsheet ─────────────────────────────────────
//
// Six-card glossary of the GTD primitives the inbox/filters/labels
// surfaces assume the user knows. Read-only — these aren't actions,
// just vocabulary. Kept compact so the page doesn't bloat into a
// wall of text.
function ConceptsPanel() {
  const { t } = useI18n();
  return (
    <section className="rounded-xl border border-border bg-card/40 p-5 shadow-sm">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium uppercase tracking-widest text-primary">
          {t("onboarding.concepts.kicker")}
        </p>
        <h2 className="text-lg font-semibold tracking-tight">
          {t("onboarding.concepts.title")}
        </h2>
      </div>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {CONCEPTS.map(({ titleKey, bodyKey }) => (
          <div
            key={titleKey}
            className="rounded-lg border border-border/70 bg-background/70 p-3"
          >
            <dt className="text-sm font-medium">{t(titleKey)}</dt>
            <dd className="mt-1 text-xs leading-5 text-muted-foreground">
              {t(bodyKey)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
