import {
  ArrowRight,
  Check,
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
import type { ReactNode } from "react";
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
import { getLandingCtaHref, isExternalHref } from "@/lib/landing-cta";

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

function ctaClassName(kind: "primary" | "secondary") {
  if (kind === "primary") {
    return "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
  }
  return "inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border bg-background/70 px-4 text-sm font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
}

const headerIconButtonClassName =
  "size-9 rounded-full border-border/70 bg-background/40 text-muted-foreground shadow-none hover:bg-muted/70 hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground";

const headerNavLinkClassName =
  "rounded-full px-3 py-1.5 transition hover:bg-background hover:text-foreground";

const headerCtaClassName =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/15 transition hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function compareStatusClassName(status: CompareStatus, isLiaoran: boolean) {
  const base =
    "mx-auto flex size-7 items-center justify-center rounded-full text-sm font-semibold";

  if (status === "yes") {
    return `${base} ${
      isLiaoran
        ? "bg-primary text-primary-foreground"
        : "bg-primary/10 text-primary"
    }`;
  }

  if (status === "partial") {
    return `${base} bg-muted text-muted-foreground`;
  }

  return `${base} text-muted-foreground/50`;
}

function CompareStatusMark({
  status,
  isLiaoran,
}: {
  status: CompareStatus;
  isLiaoran: boolean;
}) {
  const { t } = useI18n();
  const labelKey: TranslationKey = `landing.compare.status.${status}`;

  return (
    <span
      className={compareStatusClassName(status, isLiaoran)}
      aria-label={t(labelKey)}
      title={t(labelKey)}
    >
      {status === "yes" ? (
        <Check className="size-4" aria-hidden="true" />
      ) : (
        <span aria-hidden="true">{status === "partial" ? "~" : "-"}</span>
      )}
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

function LandingLanguageToggle({ className }: { className?: string } = {}) {
  const { locale, localeLabels, locales, setLocale, t } = useI18n();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={`${t("common.language")}: ${localeLabels[locale]}`}
            className={className}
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
    <header className="sticky top-0 z-20 border-b border-border/60 bg-background/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="flex min-w-0 items-center gap-2.5 text-sm font-semibold text-foreground"
        >
          <span className="grid size-9 shrink-0 place-items-center">
            <img
              src="/logo.svg"
              alt={t("login.logoAlt")}
              className="size-8"
            />
          </span>
          <span className="truncate">{t("brand.displayName")}</span>
        </Link>
        <nav className="hidden items-center rounded-full border border-border/70 bg-muted/25 p-1 text-sm text-muted-foreground md:flex">
          <a href="#capabilities" className={headerNavLinkClassName}>
            {t("landing.nav.features")}
          </a>
          <a href="#how-it-works" className={headerNavLinkClassName}>
            {t("landing.nav.howItWorks")}
          </a>
          <a href="#compare" className={headerNavLinkClassName}>
            {t("landing.nav.compare")}
          </a>
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center gap-1 rounded-full border border-border/70 bg-background/35 p-1">
            <LandingLanguageToggle className={headerIconButtonClassName} />
            <ThemeToggle
              triggerVariant="ghost"
              triggerSize="icon"
              className={headerIconButtonClassName}
            />
          </div>
          <LandingActionLink href={ctaHref} className={headerCtaClassName}>
            {t(ctaLabelKey)}
            <ArrowRight className="size-4" aria-hidden="true" />
          </LandingActionLink>
        </div>
      </div>
    </header>
  );
}

function LandingHero({ ctaHref, ctaLabelKey }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <section className="border-b border-border bg-[color-mix(in_oklab,var(--color-primary)_5%,var(--color-background))]">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <div className="max-w-4xl">
          <h1 className="text-4xl font-semibold leading-tight text-foreground sm:text-6xl sm:leading-none lg:text-7xl">
            {t("landing.hero.title")}
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
            {t("landing.hero.subtitle")}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <LandingActionLink
              href={ctaHref}
              className={ctaClassName("primary")}
            >
              {t(ctaLabelKey)}
              <ArrowRight className="size-4" aria-hidden="true" />
            </LandingActionLink>
            <a href="#how-it-works" className={ctaClassName("secondary")}>
              {t("landing.hero.secondaryCta")}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

function LandingFlow() {
  const { t } = useI18n();

  return (
    <section
      id="how-it-works"
      className="scroll-mt-20 border-b border-border bg-muted/30"
    >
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
    <section
      id="capabilities"
      className="scroll-mt-20 border-b border-border bg-background"
    >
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
    <section
      id="compare"
      className="scroll-mt-20 border-b border-border bg-muted/30"
    >
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <p className="text-sm font-medium text-primary">
            {t("landing.compare.kicker")}
          </p>
          <h2 className="mt-3 text-3xl font-semibold text-foreground sm:text-4xl">
            {t("landing.compare.title")}
          </h2>
        </div>
        <div className="mt-10 overflow-x-auto rounded-lg border border-border bg-background">
          <table className="w-full min-w-[960px] border-collapse text-sm sm:min-w-[1060px]">
            <thead>
              <tr className="border-b border-border bg-muted/35 text-xs font-semibold tracking-[0.02em] text-muted-foreground">
                <th className="w-[260px] bg-muted px-4 py-4 text-left sm:w-[360px] md:sticky md:left-0 md:z-10">
                  {t("landing.compare.tableFeature")}
                </th>
                {compareColumns.map((column) => {
                  const isLiaoran = column === "Liaoran";
                  return (
                    <th
                      key={column}
                      className={
                        isLiaoran
                          ? "w-[96px] bg-primary/10 px-3 py-4 text-center text-primary sm:w-[110px]"
                          : "w-[86px] px-3 py-4 text-center sm:w-[100px]"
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
                <tr key={labelKey} className="border-b border-border last:border-b-0">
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
                            ? "bg-primary/5 px-3 py-4 text-center"
                            : "px-3 py-4 text-center"
                        }
                      >
                        <CompareStatusMark
                          status={values[column]}
                          isLiaoran={isLiaoran}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          {t("landing.compare.tableNote")}
        </p>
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
            <LandingActionLink
              href={ctaHref}
              className={ctaClassName("primary")}
            >
              {t(ctaLabelKey)}
              <ArrowRight className="size-4" aria-hidden="true" />
            </LandingActionLink>
          </div>
        </div>
      </div>
    </section>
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
    </div>
  );
}
