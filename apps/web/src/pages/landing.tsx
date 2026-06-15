import type { ReactNode } from "react";
import { useId, useState } from "react";
import { Check, CircleCheck, Infinity as InfinityIcon, Minus } from "lucide-react";
import { Link } from "react-router";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { TranslationKey } from "@/locales";
import { useSession } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { getLandingCtaHref, isExternalHref } from "@/lib/landing-cta";
import { cn } from "@/lib/utils";
import "./landing.css";

const planColumns: Array<{
  nameKey: TranslationKey;
  priceKey: TranslationKey;
  priceYearlyKey?: TranslationKey;
  billingKey: TranslationKey;
  billingYearlyKey?: TranslationKey;
  ctaKey: TranslationKey;
  featureKeys: TranslationKey[];
}> = [
  {
    nameKey: "landing.plans.free.name",
    priceKey: "landing.plans.free.price",
    billingKey: "landing.plans.free.billing",
    ctaKey: "landing.plans.free.cta",
    featureKeys: [
      "landing.plans.free.uploadSize",
      "landing.plans.free.tasksCount",
      "landing.plans.free.projectCount",
      "landing.plans.free.liaoranAgent",
    ],
  },
  {
    nameKey: "landing.plans.pro.name",
    priceKey: "landing.plans.pro.price",
    priceYearlyKey: "landing.plans.pro.priceYearly",
    billingKey: "landing.plans.pro.billing",
    billingYearlyKey: "landing.plans.pro.billingYearly",
    ctaKey: "landing.plans.pro.cta",
    featureKeys: [
      "landing.plans.pro.includes",
      "landing.plans.pro.uploadSize",
      "landing.plans.pro.customAgent",
      "landing.plans.pro.mcpAccess",
    ],
  },
  {
    nameKey: "landing.plans.max.name",
    priceKey: "landing.plans.max.price",
    priceYearlyKey: "landing.plans.max.priceYearly",
    billingKey: "landing.plans.max.billing",
    billingYearlyKey: "landing.plans.max.billingYearly",
    ctaKey: "landing.plans.max.cta",
    featureKeys: [
      "landing.plans.max.includes",
      "landing.plans.max.uploadSize",
      "landing.plans.max.customAgent",
      "landing.plans.max.sandbox",
    ],
  },
];

type PlanComparisonRow = {
  labelKey: TranslationKey;
  freeKey: TranslationKey;
  proKey: TranslationKey;
  maxKey: TranslationKey;
};

const planComparisonRows: PlanComparisonRow[] = [
  {
    labelKey: "landing.compare.row.uploadSize",
    freeKey: "landing.compare.value.uploadSizeFree",
    proKey: "landing.compare.value.uploadSizePro",
    maxKey: "landing.compare.value.uploadSizeMax",
  },
  {
    labelKey: "landing.compare.row.workspaceLimit",
    freeKey: "landing.compare.value.unlimited",
    proKey: "landing.compare.value.unlimited",
    maxKey: "landing.compare.value.unlimited",
  },
  {
    labelKey: "landing.compare.row.tasksCount",
    freeKey: "landing.compare.value.tasksFree",
    proKey: "landing.compare.value.unlimited",
    maxKey: "landing.compare.value.unlimited",
  },
  {
    labelKey: "landing.compare.row.skills",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.mcpAccess",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.projectCount",
    freeKey: "landing.compare.value.projectsFree",
    proKey: "landing.compare.value.unlimited",
    maxKey: "landing.compare.value.unlimited",
  },
  {
    labelKey: "landing.compare.row.liaoranAgent",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.customAgent",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.triageIntelligence",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.agentPlatform",
    freeKey: "landing.compare.value.support",
    proKey: "landing.compare.value.support",
    maxKey: "landing.compare.value.support",
  },
  {
    labelKey: "landing.compare.row.sandbox",
    freeKey: "landing.compare.value.noSupport",
    proKey: "landing.compare.value.noSupport",
    maxKey: "landing.compare.value.support",
  },
];

const inkButtonClassName =
  "inline-flex h-11 items-center justify-center gap-2.5 rounded-full bg-foreground px-6 text-sm font-medium text-background transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const quietLinkClassName =
  "text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline";

const secondaryButtonClassName =
  "inline-flex h-11 items-center justify-center gap-2.5 rounded-full border border-border bg-background px-6 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const headerIconButtonClassName =
  "size-9 rounded-full border-transparent bg-transparent text-muted-foreground shadow-none hover:bg-muted/60 hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground";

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
  const heroTitleSize =
    locale === "zh-CN"
      ? "text-[clamp(2rem,9.5vw,5.25rem)]"
      : "text-[clamp(1.25rem,6.5vw,4.25rem)]";

  return (
    <section className="relative overflow-hidden border-b border-border">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="relative flex min-h-[34rem] items-center py-20 sm:py-28">
          <div
            className="landing-spine landing-display pointer-events-none absolute inset-y-12 right-0 hidden select-none text-[7rem] leading-none text-foreground/[0.07] lg:block"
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
                href="#compare"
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

function PlanCard({
  plan,
  href,
}: {
  plan: (typeof planColumns)[number];
  href: string;
}) {
  const { t } = useI18n();
  const billedYearlyId = useId();
  const [billedYearly, setBilledYearly] = useState(true);
  const hasInterval = Boolean(plan.priceYearlyKey);
  const showYearly = hasInterval && billedYearly;
  const priceKey =
    showYearly && plan.priceYearlyKey ? plan.priceYearlyKey : plan.priceKey;
  const billingKey =
    showYearly && plan.billingYearlyKey
      ? plan.billingYearlyKey
      : plan.billingKey;

  return (
    <article className="flex min-h-full flex-col rounded-lg border border-border bg-background p-5 text-foreground">
      <hgroup>
        <h3 className="landing-display text-3xl leading-none">
          {t(plan.nameKey)}
        </h3>
        <p className="mt-4 flex items-baseline gap-1 text-2xl font-semibold leading-none tabular-nums">
          {t(priceKey)}
          {hasInterval ? (
            <span className="text-sm font-normal text-muted-foreground">
              {t("landing.plans.perMonthSuffix")}
            </span>
          ) : null}
        </p>
      </hgroup>

      <p
        className="mt-4 text-pretty text-sm leading-6 text-muted-foreground"
      >
        {t(billingKey)}
      </p>

      {hasInterval ? (
        <div className="mt-4 flex items-center gap-2">
          <Switch
            id={billedYearlyId}
            checked={billedYearly}
            onCheckedChange={(checked) => setBilledYearly(checked === true)}
          />
          <Label
            htmlFor={billedYearlyId}
            className="cursor-pointer text-sm font-normal text-muted-foreground"
          >
            {t("landing.plans.billedYearly")}
          </Label>
        </div>
      ) : null}

      <ul className="mt-6 flex flex-1 flex-col gap-4">
        {plan.featureKeys.map((featureKey) => (
          <li key={featureKey} className="flex gap-3 text-sm leading-6">
            <CircleCheck
              className="mt-1 size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="text-pretty text-muted-foreground">
              {t(featureKey)}
            </span>
          </li>
        ))}
      </ul>

      <div className="pt-11">
        <LandingActionLink
          href={href}
          className={cn(secondaryButtonClassName, "h-10 w-full px-4")}
        >
          {t(plan.ctaKey)}
        </LandingActionLink>
      </div>
    </article>
  );
}

function LandingPlans({
  ctaHref,
  billingHref,
}: {
  ctaHref: string;
  billingHref: string;
}) {
  const { t } = useI18n();

  return (
    <section id="plans" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <h2 className="landing-display text-balance text-5xl leading-tight text-foreground sm:text-6xl">
          {t("landing.plans.title")}
        </h2>

        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {planColumns.map((plan, index) => (
            <PlanCard
              key={plan.nameKey}
              plan={plan}
              href={index === 0 ? ctaHref : billingHref}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

const compareValueIcons: Partial<Record<TranslationKey, "unlimited" | "yes" | "no">> = {
  "landing.compare.value.unlimited": "unlimited",
  "landing.compare.value.uploadSizePro": "unlimited",
  "landing.compare.value.uploadSizeMax": "unlimited",
  "landing.compare.value.support": "yes",
  "landing.compare.value.noSupport": "no",
};

function CompareValue({ valueKey }: { valueKey: TranslationKey }) {
  const { t } = useI18n();
  const icon = compareValueIcons[valueKey];

  if (!icon) {
    return <>{t(valueKey)}</>;
  }

  const Icon = icon === "unlimited" ? InfinityIcon : icon === "yes" ? Check : Minus;

  return (
    <>
      <Icon
        className={cn(
          "mx-auto size-4",
          icon === "no" ? "text-muted-foreground/40" : "text-foreground",
        )}
        aria-hidden="true"
      />
      <span className="sr-only">{t(valueKey)}</span>
    </>
  );
}

function LandingComparison() {
  const { t } = useI18n();

  return (
    <section id="compare" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <div className="max-w-3xl">
          <div>
            <h2 className="landing-display text-balance text-4xl leading-tight text-foreground sm:text-5xl">
              {t("landing.compare.title")}
            </h2>
          </div>
        </div>
        <div className="mt-12 overflow-x-auto">
          <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm">
            <thead className="bg-background">
              <tr className="bg-background shadow-[0_1px_0_var(--color-border)]">
                <th className="w-[240px] bg-background px-4 py-4 text-left text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground sm:w-[320px]">
                  {t("landing.compare.tableFeature")}
                </th>
                {planColumns.map((plan) => (
                  <th
                    key={plan.nameKey}
                    className="w-[160px] bg-background px-4 py-4 text-center text-sm font-medium text-foreground sm:w-[190px]"
                  >
                    {t(plan.nameKey)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {planComparisonRows.map((row) => (
                <tr key={row.labelKey}>
                  <td className="bg-background px-4 py-4 text-left font-medium leading-6 text-foreground">
                    {t(row.labelKey)}
                  </td>
                  {[row.freeKey, row.proKey, row.maxKey].map(
                    (valueKey, index) => (
                      <td
                        key={`${row.labelKey}-${valueKey}-${index}`}
                        className="px-4 py-4 text-center leading-6 text-muted-foreground tabular-nums"
                      >
                        <CompareValue valueKey={valueKey} />
                      </td>
                    ),
                  )}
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

function LandingFooter() {
  const { t } = useI18n();

  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto flex max-w-6xl flex-wrap items-baseline justify-between gap-4 px-4 py-10 sm:px-6 lg:px-8">
        <span className="landing-display text-2xl text-foreground">
          {t("brand.displayName")}
        </span>
        <div className="flex flex-wrap items-baseline gap-6">
          <a href="#plans" className={quietLinkClassName}>
            {t("landing.nav.plans")}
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
  const billingHref = isSignedIn ? "/settings/billing" : "/login";
  const ctaLabelKey: TranslationKey = isSignedIn
    ? "landing.cta.signedIn"
    : "landing.cta.signedOut";

  return (
    <div
      className="h-dvh overflow-y-auto bg-background text-foreground"
      data-testid="landing-page"
    >
      <LandingHeader ctaHref={ctaHref} ctaLabelKey={ctaLabelKey} />
      <main>
        <LandingHero ctaHref={ctaHref} ctaLabelKey={ctaLabelKey} />
        <LandingPlans ctaHref={ctaHref} billingHref={billingHref} />
        <LandingComparison />
      </main>
      <LandingFooter />
    </div>
  );
}
