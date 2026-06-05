import {
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Inbox,
  Languages,
  Network,
  Search,
  ShieldCheck,
  Sparkles,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TranslationKey } from "@/locales";
import { useSession } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

const flowItems: Array<{
  icon: LucideIcon;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
}> = [
  {
    icon: Inbox,
    titleKey: "landing.flow.capture.title",
    bodyKey: "landing.flow.capture.body",
  },
  {
    icon: Sparkles,
    titleKey: "landing.flow.understand.title",
    bodyKey: "landing.flow.understand.body",
  },
  {
    icon: ClipboardList,
    titleKey: "landing.flow.plan.title",
    bodyKey: "landing.flow.plan.body",
  },
  {
    icon: Network,
    titleKey: "landing.flow.act.title",
    bodyKey: "landing.flow.act.body",
  },
];

const featureItems: Array<{
  icon: LucideIcon;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
}> = [
  {
    icon: Workflow,
    titleKey: "landing.features.context.title",
    bodyKey: "landing.features.context.body",
  },
  {
    icon: ClipboardList,
    titleKey: "landing.features.planning.title",
    bodyKey: "landing.features.planning.body",
  },
  {
    icon: Search,
    titleKey: "landing.features.tools.title",
    bodyKey: "landing.features.tools.body",
  },
  {
    icon: ShieldCheck,
    titleKey: "landing.features.control.title",
    bodyKey: "landing.features.control.body",
  },
];

const mockTaskKeys: TranslationKey[] = [
  "landing.mock.task1",
  "landing.mock.task2",
  "landing.mock.task3",
  "landing.mock.task4",
];

const mockPlanKeys: TranslationKey[] = [
  "landing.mock.planStep1",
  "landing.mock.planStep2",
  "landing.mock.planStep3",
];

const compareKeys: TranslationKey[] = [
  "landing.compare.listApps",
  "landing.compare.gtdApps",
  "landing.compare.notesApps",
  "landing.compare.liaoran",
];

function ctaClassName(kind: "primary" | "secondary") {
  if (kind === "primary") {
    return "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
  }
  return "inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background/70 px-4 text-sm font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
}

type LandingSectionProps = {
  ctaHref: string;
  ctaLabelKey: TranslationKey;
};

function LandingLanguageToggle() {
  const { locale, localeLabels, locales, setLocale, t } = useI18n();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={`${t("common.language")}: ${localeLabels[locale]}`}
            className="bg-background/80"
          />
        }
      >
        <Languages data-icon="inline-start" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuLabel>{t("common.language")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {locales.map((value) => (
          <DropdownMenuItem key={value} onClick={() => setLocale(value)}>
            <span className="flex-1">{localeLabels[value]}</span>
            {locale === value && <Check data-icon="inline-end" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LandingHeader({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="flex min-w-0 items-center gap-3 text-sm font-semibold text-foreground"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background shadow-sm">
            <img
              src="/logo.svg"
              alt={t("login.logoAlt")}
              className="size-6"
            />
          </span>
          <span className="truncate">{t("brand.displayName")}</span>
        </Link>
        <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
          <a href="#capabilities" className="transition hover:text-foreground">
            {t("landing.nav.features")}
          </a>
          <a href="#how-it-works" className="transition hover:text-foreground">
            {t("landing.nav.howItWorks")}
          </a>
          <a href="#compare" className="transition hover:text-foreground">
            {t("landing.nav.compare")}
          </a>
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <LandingLanguageToggle />
          <ThemeToggle
            triggerVariant="outline"
            triggerSize="icon"
            className="bg-background/80"
          />
          <Link
            to="/login"
            className="hidden h-10 items-center justify-center px-3 text-sm font-medium text-muted-foreground transition hover:text-foreground lg:inline-flex"
          >
            {t("landing.nav.signIn")}
          </Link>
          <Link to={ctaHref} className={ctaClassName("primary")}>
            {t(ctaLabelKey)}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </header>
  );
}

function LandingProductMock() {
  const { t } = useI18n();

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card shadow-lg shadow-primary/10">
      <div className="flex items-center justify-between border-b border-border bg-muted/25 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-primary" />
          <span className="size-2 rounded-full bg-[color-mix(in_oklab,var(--color-primary)_55%,var(--color-background))]" />
          <span className="size-2 rounded-full bg-[color-mix(in_oklab,var(--color-foreground)_25%,transparent)]" />
        </div>
        <div className="text-xs font-medium text-muted-foreground">
          {t("landing.mock.planTitle")}
        </div>
      </div>
      <div className="grid divide-y divide-border lg:grid-cols-[0.9fr_1.15fr_0.8fr] lg:divide-x lg:divide-y-0">
        <section
          aria-label={t("landing.mock.today")}
          className="bg-background/70 p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              {t("landing.mock.today")}
            </h2>
            <span className="h-2 w-2 rounded-full bg-primary" />
          </div>
          <div className="space-y-3">
            {mockTaskKeys.map((key, index) => (
              <div
                key={key}
                className="flex items-start gap-3 border-b border-border pb-3 last:border-b-0 last:pb-0"
              >
                <CheckCircle2
                  className={
                    index === 0
                      ? "mt-0.5 size-4 text-primary"
                      : "mt-0.5 size-4 text-muted-foreground"
                  }
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {t(key)}
                  </p>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-muted">
                    <div
                      className="h-1.5 rounded-full bg-primary"
                      style={{ width: `${72 - index * 12}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-muted/25 p-5">
          <div className="mb-4 flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                {t("landing.mock.planTitle")}
              </h2>
              <p className="text-xs text-muted-foreground">
                {t("landing.mock.planIntro")}
              </p>
            </div>
          </div>
          <ol className="space-y-3">
            {mockPlanKeys.map((key, index) => (
              <li key={key} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-xs font-semibold text-primary">
                  {index + 1}
                </span>
                <span className="pt-0.5 text-sm text-foreground">{t(key)}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="bg-background/70 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            {t("landing.features.tools.title")}
          </h2>
          <div className="mt-4 space-y-3">
            <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/30 p-3">
              <Search className="mt-0.5 size-4 text-primary" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t("landing.mock.toolStatus")}
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {t("landing.features.tools.body")}
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-dashed border-primary/35 bg-primary/5 p-3 text-xs leading-5 text-muted-foreground">
              {t("landing.features.control.body")}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function LandingHero({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <section className="border-b border-border bg-[color-mix(in_oklab,var(--color-primary)_5%,var(--color-background))]">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <div className="max-w-4xl">
          <p className="mb-4 text-sm font-semibold text-primary">
            {t("landing.hero.kicker")}
          </p>
          <h1 className="text-5xl font-semibold leading-none text-foreground sm:text-6xl lg:text-7xl">
            {t("landing.hero.title")}
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
            {t("landing.hero.subtitle")}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to={ctaHref} className={ctaClassName("primary")}>
              {t(ctaLabelKey)}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            <a href="#how-it-works" className={ctaClassName("secondary")}>
              {t("landing.hero.secondaryCta")}
            </a>
          </div>
        </div>
        <div className="mt-10">
          <LandingProductMock />
        </div>
      </div>
    </section>
  );
}

function LandingFlow() {
  const { t } = useI18n();

  return (
    <section id="how-it-works" className="border-b border-border bg-muted/30">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid overflow-hidden rounded-lg border border-border bg-background md:grid-cols-4">
          {flowItems.map(({ icon: IconComponent, titleKey, bodyKey }, index) => (
            <article
              key={titleKey}
              className="border-b border-border p-5 last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0"
            >
              <div className="mb-5 flex items-center justify-between">
                <span className="text-xs font-semibold text-primary">
                  0{index + 1}
                </span>
                <IconComponent
                  className="size-5 text-primary"
                  aria-hidden="true"
                />
              </div>
              <h2 className="text-base font-semibold text-foreground">
                {t(titleKey)}
              </h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                {t(bodyKey)}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function LandingFeatures() {
  const { t } = useI18n();

  return (
    <section id="capabilities" className="border-b border-border bg-background">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-sm font-medium text-primary">
            {t("landing.features.kicker")}
          </p>
          <h2 className="mt-3 text-3xl font-semibold text-foreground sm:text-4xl">
            {t("landing.features.title")}
          </h2>
          <p className="mt-4 text-base leading-7 text-muted-foreground">
            {t("landing.features.subtitle")}
          </p>
        </div>
        <div className="mt-10 grid gap-4 md:grid-cols-2">
          {featureItems.map(({ icon: IconComponent, titleKey, bodyKey }) => (
            <article
              key={titleKey}
              className="rounded-lg border border-border bg-card p-5"
            >
              <div className="flex items-start gap-4">
                <IconComponent
                  className="mt-1 size-5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <div>
                  <h3 className="text-lg font-semibold text-foreground">
                    {t(titleKey)}
                  </h3>
                  <p className="mt-3 text-sm leading-6 text-muted-foreground">
                    {t(bodyKey)}
                  </p>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function LandingComparison() {
  const { t } = useI18n();

  return (
    <section id="compare" className="border-b border-border bg-muted/30">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[0.8fr_1.2fr] lg:px-8">
        <div>
          <p className="text-sm font-medium text-primary">
            {t("landing.compare.kicker")}
          </p>
          <h2 className="mt-3 text-3xl font-semibold text-foreground sm:text-4xl">
            {t("landing.compare.title")}
          </h2>
          <p className="mt-4 text-base leading-7 text-muted-foreground">
            {t("landing.compare.body")}
          </p>
        </div>
        <ul className="space-y-3">
          {compareKeys.map((key, index) => (
            <li
              key={key}
              className="flex gap-3 rounded-lg border border-border bg-background p-4 text-sm leading-6 text-foreground"
            >
              <span className="mt-1 flex size-5 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                {index + 1}
              </span>
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function LandingCTA({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <section className="bg-background">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="rounded-lg border border-border bg-[color-mix(in_oklab,var(--color-primary)_6%,var(--color-card))] p-6 sm:p-8">
          <div className="max-w-3xl">
            <h2 className="text-3xl font-semibold text-foreground">
              {t("landing.finalCta.title")}
            </h2>
            <p className="mt-4 text-base leading-7 text-muted-foreground">
              {t("landing.finalCta.body")}
            </p>
          </div>
          <div className="mt-8">
            <Link to={ctaHref} className={ctaClassName("primary")}>
              {t(ctaLabelKey)}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function LandingPage() {
  const { data } = useSession();
  const isSignedIn = Boolean(data?.user);
  const ctaHref = isSignedIn ? "/today" : "/login";
  const ctaLabelKey: TranslationKey = isSignedIn
    ? "landing.cta.signedIn"
    : "landing.cta.signedOut";

  return (
    <div
      className="h-screen overflow-y-auto bg-background text-foreground"
      data-testid="landing-page"
    >
      <LandingHeader ctaHref={ctaHref} ctaLabelKey={ctaLabelKey} />
      <main>
        <LandingHero ctaHref={ctaHref} ctaLabelKey={ctaLabelKey} />
        <LandingFlow />
        <LandingFeatures />
        <LandingComparison />
        <LandingCTA ctaHref={ctaHref} ctaLabelKey={ctaLabelKey} />
      </main>
    </div>
  );
}
