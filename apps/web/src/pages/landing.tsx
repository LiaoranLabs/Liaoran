import type { ReactNode } from "react";
import { Link } from "react-router";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import type { TranslationKey } from "@/locales";
import { useSession } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { getLandingCtaHref, isExternalHref } from "@/lib/landing-cta";
import "./landing.css";

// The landing is set like a printed prospectus: one display serif,
// hairline rules, numbered ledger rows, no icon grids, no tinted
// cards. Every visual derives from the theme tokens so the four app
// themes keep their character.

const flowItems: Array<{
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
}> = [
  {
    titleKey: "landing.flow.capture.title",
    bodyKey: "landing.flow.capture.body",
  },
  {
    titleKey: "landing.flow.understand.title",
    bodyKey: "landing.flow.understand.body",
  },
  {
    titleKey: "landing.flow.plan.title",
    bodyKey: "landing.flow.plan.body",
  },
  {
    titleKey: "landing.flow.act.title",
    bodyKey: "landing.flow.act.body",
  },
];

const featureIndexes = ["a", "b", "c", "d"] as const;

const featureItems: Array<{
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
}> = [
  {
    titleKey: "landing.features.context.title",
    bodyKey: "landing.features.context.body",
  },
  {
    titleKey: "landing.features.planning.title",
    bodyKey: "landing.features.planning.body",
  },
  {
    titleKey: "landing.features.tools.title",
    bodyKey: "landing.features.tools.body",
  },
  {
    titleKey: "landing.features.control.title",
    bodyKey: "landing.features.control.body",
  },
];

const compareColumns = [
  "Liaoran",
  "Todoist",
  "Things",
  "OmniFocus",
  "Nirvana",
  "Amplenote",
  "Notion",
  "Obsidian",
] as const;

type CompareColumn = (typeof compareColumns)[number];
type CompareStatus = "yes" | "partial" | "no";

const compareRows: Array<{
  labelKey: TranslationKey;
  values: Record<CompareColumn, CompareStatus>;
}> = [
  {
    labelKey: "landing.compare.row.gtd",
    values: {
      Liaoran: "yes",
      Todoist: "partial",
      Things: "partial",
      OmniFocus: "yes",
      Nirvana: "yes",
      Amplenote: "partial",
      Notion: "no",
      Obsidian: "no",
    },
  },
  {
    labelKey: "landing.compare.row.notesTasks",
    values: {
      Liaoran: "yes",
      Todoist: "no",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "no",
      Amplenote: "partial",
      Notion: "partial",
      Obsidian: "partial",
    },
  },
  {
    labelKey: "landing.compare.row.reviewLoop",
    values: {
      Liaoran: "yes",
      Todoist: "no",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "no",
      Amplenote: "partial",
      Notion: "partial",
      Obsidian: "partial",
    },
  },
  {
    labelKey: "landing.compare.row.aiCapture",
    values: {
      Liaoran: "yes",
      Todoist: "no",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "no",
      Amplenote: "no",
      Notion: "no",
      Obsidian: "no",
    },
  },
  {
    labelKey: "landing.compare.row.planning",
    values: {
      Liaoran: "yes",
      Todoist: "partial",
      Things: "partial",
      OmniFocus: "partial",
      Nirvana: "partial",
      Amplenote: "partial",
      Notion: "partial",
      Obsidian: "partial",
    },
  },
  {
    labelKey: "landing.compare.row.routing",
    values: {
      Liaoran: "yes",
      Todoist: "partial",
      Things: "partial",
      OmniFocus: "partial",
      Nirvana: "partial",
      Amplenote: "partial",
      Notion: "partial",
      Obsidian: "no",
    },
  },
  {
    labelKey: "landing.compare.row.agentExecution",
    values: {
      Liaoran: "yes",
      Todoist: "no",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "no",
      Amplenote: "no",
      Notion: "partial",
      Obsidian: "partial",
    },
  },
  {
    labelKey: "landing.compare.row.mcp",
    values: {
      Liaoran: "yes",
      Todoist: "no",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "no",
      Amplenote: "no",
      Notion: "partial",
      Obsidian: "partial",
    },
  },
  {
    labelKey: "landing.compare.row.workspace",
    values: {
      Liaoran: "yes",
      Todoist: "no",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "no",
      Amplenote: "partial",
      Notion: "yes",
      Obsidian: "yes",
    },
  },
  {
    labelKey: "landing.compare.row.keyboard",
    values: {
      Liaoran: "yes",
      Todoist: "partial",
      Things: "partial",
      OmniFocus: "partial",
      Nirvana: "partial",
      Amplenote: "partial",
      Notion: "no",
      Obsidian: "yes",
    },
  },
  {
    labelKey: "landing.compare.row.browser",
    values: {
      Liaoran: "yes",
      Todoist: "yes",
      Things: "no",
      OmniFocus: "no",
      Nirvana: "yes",
      Amplenote: "yes",
      Notion: "yes",
      Obsidian: "no",
    },
  },
  {
    labelKey: "landing.compare.row.calmDesign",
    values: {
      Liaoran: "yes",
      Todoist: "yes",
      Things: "yes",
      OmniFocus: "partial",
      Nirvana: "partial",
      Amplenote: "partial",
      Notion: "partial",
      Obsidian: "partial",
    },
  },
];

// Ink buttons: the page's only filled elements. Foreground-on-background
// (and the inverse on the closing band) instead of the app's primary
// tint — print uses ink, not brand chips.
const inkButtonClassName =
  "inline-flex h-11 items-center justify-center gap-2.5 rounded-full bg-foreground px-6 text-sm font-medium text-background transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const paperButtonClassName =
  "inline-flex h-11 items-center justify-center gap-2.5 rounded-full bg-background px-6 text-sm font-medium text-foreground transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background focus-visible:ring-offset-2 focus-visible:ring-offset-foreground";

const quietLinkClassName =
  "text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline";

const headerIconButtonClassName =
  "size-9 rounded-full border-transparent bg-transparent text-muted-foreground shadow-none hover:bg-muted/60 hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground";

function SectionLabel({
  number,
  labelKey,
}: {
  number: string;
  labelKey: TranslationKey;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-baseline gap-4">
      <span
        className="landing-display-italic text-lg text-muted-foreground"
        aria-hidden="true"
      >
        {number}
      </span>
      <span className="text-xs font-medium uppercase tracking-[0.22em] text-muted-foreground">
        {t(labelKey)}
      </span>
      <span
        className="h-px flex-1 translate-y-[-0.2em] bg-border"
        aria-hidden="true"
      />
    </div>
  );
}

function CompareStatusMark({
  status,
  inverted,
}: {
  status: CompareStatus;
  inverted: boolean;
}) {
  const { t } = useI18n();
  const labelKey: TranslationKey = `landing.compare.status.${status}`;
  const glyph = status === "yes" ? "●" : status === "partial" ? "◐" : "—";
  const tone =
    status === "yes"
      ? inverted
        ? "text-background"
        : "text-foreground"
      : status === "partial"
        ? inverted
          ? "text-background/60"
          : "text-muted-foreground"
        : inverted
          ? "text-background/30"
          : "text-muted-foreground/40";

  return (
    <span
      className={`text-[11px] leading-none ${tone}`}
      role="img"
      aria-label={t(labelKey)}
      title={t(labelKey)}
    >
      {glyph}
    </span>
  );
}

type LandingSectionProps = {
  ctaHref: string;
  ctaLabelKey: TranslationKey;
};

function LandingActionLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) {
  if (isExternalHref(href)) {
    return (
      <a href={href} className={className}>
        {children}
      </a>
    );
  }

  return (
    <Link to={href} className={className}>
      {children}
    </Link>
  );
}

function LandingHeader({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex min-w-0 items-center gap-3">
          <img src="/logo.svg" alt={t("login.logoAlt")} className="size-7" />
          <span className="landing-display truncate text-xl text-foreground">
            {t("brand.displayName")}
          </span>
        </Link>
        <nav className="hidden items-center gap-7 md:flex">
          <a href="#how-it-works" className={quietLinkClassName}>
            {t("landing.nav.howItWorks")}
          </a>
          <a href="#capabilities" className={quietLinkClassName}>
            {t("landing.nav.features")}
          </a>
          <a href="#compare" className={quietLinkClassName}>
            {t("landing.nav.compare")}
          </a>
        </nav>
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex items-center">
            <LanguageToggle className={headerIconButtonClassName} />
            <ThemeToggle
              triggerVariant="ghost"
              triggerSize="icon"
              className={headerIconButtonClassName}
            />
          </div>
          <LandingActionLink
            href={ctaHref}
            className={`${inkButtonClassName} h-9 px-4`}
          >
            {t(ctaLabelKey)}
            <span aria-hidden="true">→</span>
          </LandingActionLink>
        </div>
      </div>
    </header>
  );
}

function LandingHero({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t, locale } = useI18n();
  // The headline is a single set line — it must never wrap. Fluid
  // viewport-tuned sizes per locale: 9 CJK glyphs run ~1em each, the
  // latin title is longer but narrower per glyph.
  const heroTitleSize =
    locale === "zh-CN"
      ? "text-[clamp(2rem,9.5vw,5.25rem)]"
      : "text-[clamp(1.5rem,7vw,4.5rem)]";

  return (
    <section className="landing-rules relative overflow-hidden border-b border-border">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="relative flex min-h-[34rem] items-center py-20 sm:py-28">
          {/* Brand name as a book spine — the one ornament. */}
          <div
            className="landing-spine landing-display pointer-events-none absolute inset-y-12 right-0 hidden select-none border-l border-border pl-6 text-[7rem] leading-none text-foreground/[0.07] lg:block"
            aria-hidden="true"
          >
            {t("brand.displayName")}
          </div>

          <div className="w-full">
            <h1
              className={`landing-reveal landing-display whitespace-nowrap leading-[1.05] text-foreground ${heroTitleSize}`}
            >
              {t("landing.hero.title")}
            </h1>
            <p className="landing-reveal landing-reveal-delay-1 mt-8 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
              {t("landing.hero.subtitle")}
            </p>
            <div className="landing-reveal landing-reveal-delay-2 mt-10 flex flex-wrap items-center gap-6">
              <LandingActionLink href={ctaHref} className={inkButtonClassName}>
                {t(ctaLabelKey)}
                <span aria-hidden="true">→</span>
              </LandingActionLink>
              <a
                href="#how-it-works"
                className="text-sm font-medium text-foreground underline decoration-border decoration-1 underline-offset-[6px] transition-colors hover:decoration-foreground"
              >
                {t("landing.hero.secondaryCta")}
                <span aria-hidden="true"> ↓</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function LandingFlow() {
  const { t } = useI18n();

  return (
    <section id="how-it-works" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <SectionLabel number="01" labelKey="landing.nav.howItWorks" />
        <ol className="mt-4">
          {flowItems.map(({ titleKey, bodyKey }, index) => (
            <li
              key={titleKey}
              className="grid gap-3 border-b border-border py-9 last:border-b-0 md:grid-cols-12 md:gap-8"
            >
              <span
                className="landing-display-italic text-3xl leading-none text-muted-foreground/60 md:col-span-1 md:text-4xl"
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <h2 className="landing-display text-2xl leading-snug text-foreground sm:text-3xl md:col-span-4">
                {t(titleKey)}
              </h2>
              <p className="max-w-xl text-sm leading-7 text-muted-foreground sm:text-base md:col-span-7 md:justify-self-end">
                {t(bodyKey)}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function LandingFeatures() {
  const { t } = useI18n();

  return (
    <section id="capabilities" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <SectionLabel number="02" labelKey="landing.nav.features" />
        <div className="mt-10 grid gap-12 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <div className="lg:sticky lg:top-28">
              <p className="text-xs font-medium uppercase tracking-[0.22em] text-muted-foreground">
                {t("landing.features.kicker")}
              </p>
              <h2 className="landing-display mt-4 text-balance text-4xl leading-tight text-foreground sm:text-5xl">
                {t("landing.features.title")}
              </h2>
              <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">
                {t("landing.features.subtitle")}
              </p>
            </div>
          </div>
          <div className="lg:col-span-7">
            {featureItems.map(({ titleKey, bodyKey }, index) => (
              <article
                key={titleKey}
                className="grid grid-cols-[3.5rem_1fr] border-b border-border py-8 first:pt-0 last:border-b-0"
              >
                <span
                  className="landing-display-italic text-2xl leading-none text-muted-foreground/60"
                  aria-hidden="true"
                >
                  {featureIndexes[index]}.
                </span>
                <div>
                  <h3 className="landing-display text-2xl leading-snug text-foreground">
                    {t(titleKey)}
                  </h3>
                  <p className="mt-3 max-w-lg text-sm leading-7 text-muted-foreground sm:text-base">
                    {t(bodyKey)}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function LandingComparison() {
  const { t } = useI18n();

  return (
    <section id="compare" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <SectionLabel number="03" labelKey="landing.nav.compare" />
        <div className="mt-10 max-w-3xl">
          <p className="text-xs font-medium uppercase tracking-[0.22em] text-muted-foreground">
            {t("landing.compare.kicker")}
          </p>
          <h2 className="landing-display mt-4 text-balance text-4xl leading-tight text-foreground sm:text-5xl">
            {t("landing.compare.title")}
          </h2>
        </div>
        <div className="mt-12 overflow-x-auto border-y border-border">
          <table className="w-full min-w-[960px] border-collapse text-sm sm:min-w-[1060px]">
            <thead>
              <tr className="border-b border-border">
                <th className="w-[260px] bg-background px-4 py-4 text-left text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground sm:w-[360px] md:sticky md:left-0 md:z-10">
                  {t("landing.compare.tableFeature")}
                </th>
                {compareColumns.map((column) => {
                  const isLiaoran = column === "Liaoran";
                  return (
                    <th
                      key={column}
                      className={
                        isLiaoran
                          ? "landing-display w-[96px] bg-foreground px-3 py-4 text-center text-base font-normal normal-case tracking-normal text-background sm:w-[110px]"
                          : "w-[86px] px-3 py-4 text-center text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground sm:w-[100px]"
                      }
                    >
                      {column}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {compareRows.map(({ labelKey, values }) => (
                <tr
                  key={labelKey}
                  className="border-b border-border last:border-b-0"
                >
                  <td className="bg-background px-4 py-4 text-left font-medium leading-6 text-foreground md:sticky md:left-0 md:z-10 md:shadow-[1px_0_0_var(--color-border)]">
                    {t(labelKey)}
                  </td>
                  {compareColumns.map((column) => {
                    const isLiaoran = column === "Liaoran";
                    return (
                      <td
                        key={column}
                        className={
                          isLiaoran
                            ? "bg-foreground px-3 py-4 text-center"
                            : "px-3 py-4 text-center"
                        }
                      >
                        <CompareStatusMark
                          status={values[column]}
                          inverted={isLiaoran}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs leading-5 text-muted-foreground">
          {t("landing.compare.tableNote")}
        </p>
      </div>
    </section>
  );
}

function LandingCTA({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <section className="bg-foreground text-background">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28 lg:px-8">
        <h2 className="landing-display max-w-3xl text-balance text-4xl leading-[1.08] sm:text-6xl">
          {t("landing.finalCta.title")}
        </h2>
        <p className="mt-7 max-w-2xl text-base leading-7 text-background/70 sm:text-lg sm:leading-8">
          {t("landing.finalCta.body")}
        </p>
        <div className="mt-12">
          <LandingActionLink href={ctaHref} className={paperButtonClassName}>
            {t(ctaLabelKey)}
            <span aria-hidden="true">→</span>
          </LandingActionLink>
        </div>
      </div>
    </section>
  );
}

function LandingFooter() {
  const { t } = useI18n();

  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto flex max-w-6xl flex-wrap items-baseline justify-between gap-4 px-4 py-10 sm:px-6 lg:px-8">
        <span className="landing-display text-2xl text-foreground">
          {t("brand.displayName")}
        </span>
        <div className="flex flex-wrap items-baseline gap-6">
          <a href="#how-it-works" className={quietLinkClassName}>
            {t("landing.nav.howItWorks")}
          </a>
          <a href="#capabilities" className={quietLinkClassName}>
            {t("landing.nav.features")}
          </a>
          <a href="#compare" className={quietLinkClassName}>
            {t("landing.nav.compare")}
          </a>
          <span className="text-sm text-muted-foreground/70">
            © {new Date().getFullYear()}
          </span>
        </div>
      </div>
    </footer>
  );
}

export default function LandingPage() {
  const { data } = useSession();
  const isSignedIn = Boolean(data?.user);
  const ctaHref = getLandingCtaHref({ isSignedIn });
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
      <LandingFooter />
    </div>
  );
}
