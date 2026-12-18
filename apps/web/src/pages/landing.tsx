import {
  DEFAULT_LEGAL_CONFIG,
  LIAORAN_COMMUNITY_LINKS,
  legalDocumentPath,
} from "@liaoran/shared";
import appStoreQrUrl from "@liaoran/shared/assets/stores/app-store-qr.svg?url";
import { landingPaths } from "@liaoran/shared/locales/landing";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  PlanCards,
  PlanFeatureComparison,
  type BillingPlanId,
  type PlanAction,
} from "@/components/billing/plan-sections";
import {
  AppleBrandIcon,
  GooglePlayBrandIcon,
  DiscordBrandIcon,
  GitHubBrandIcon,
  XBrandIcon,
} from "@/components/community-brand-icons";
import { LanguageToggle } from "@/components/language-toggle";
import { LogoMark } from "@/components/logo-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { ButtonLink } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { TranslationKey } from "@/locales";
import { appStoreHref, googlePlayHref } from "@/lib/app-store-link";
import { useI18n } from "@/lib/i18n";
import { getLandingCtaHref, isExternalHref } from "@/lib/landing-cta";
import { readCachedSession } from "@/lib/session-cache";
import "./landing.css";

const inkButtonClassName =
  "inline-flex h-11 items-center justify-center gap-2.5 rounded-full bg-foreground px-6 text-sm font-medium text-background transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const storeButtonClassName =
  "inline-flex h-11 w-44 items-center justify-center gap-2.5 rounded-full border border-white/20 bg-black text-sm font-medium text-white transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const quietLinkClassName =
  "text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline";

const quietIconLinkClassName = `${quietLinkClassName} inline-flex items-center gap-1.5`;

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
  const { t, locale } = useI18n();

  const scrollToTop = () => {
    document
      .querySelector('[data-testid="landing-page"]')
      ?.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
        <Link
          to={landingPaths[locale]}
          onClick={scrollToTop}
          className="flex shrink-0 items-center gap-2.5 sm:gap-3"
        >
          <LogoMark label={t("login.logoAlt")} className="size-7" />
          <span className="landing-display whitespace-nowrap text-xl text-foreground">
            {t("brand.displayName")}
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
          <div className="flex items-center">
            <ButtonLink
              href={LIAORAN_COMMUNITY_LINKS.github}
              target="_blank"
              rel="noreferrer"
              variant="ghost"
              size="icon"
              aria-label="GitHub"
              title="GitHub"
              className={`${headerIconButtonClassName} max-sm:hidden`}
            >
              <GitHubBrandIcon className="size-4" />
            </ButtonLink>
            <LanguageToggle className={headerIconButtonClassName} />
            <ThemeToggle
              triggerVariant="ghost"
              triggerSize="icon"
              className={headerIconButtonClassName}
            />
          </div>
          <LandingActionLink
            href={ctaHref}
            className={`${inkButtonClassName} h-9 px-3 max-[360px]:hidden sm:px-4`}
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
            <div className="mx-auto w-fit max-w-full sm:mx-0">
              <h1
                className={`landing-reveal landing-display whitespace-nowrap leading-[1.05] text-foreground ${heroTitleSize}`}
              >
                {t("landing.hero.title")}
              </h1>
              <p className="landing-reveal landing-reveal-delay-1 mt-8 text-right text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
                {t("landing.hero.subtitle")}
              </p>
            </div>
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

function LandingDownload() {
  const { t } = useI18n();

  return (
    <section id="download" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto grid max-w-6xl items-end gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1fr_auto] lg:px-8">
        <div className="max-w-2xl">
          <h2 className="landing-display text-balance text-4xl leading-tight text-foreground sm:text-5xl">
            {t("landing.download.title")}
          </h2>
          <ul className="mt-10 border-t border-border">
            <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border py-5">
              <span className="text-base font-medium text-foreground">
                iPhone · iPad
              </span>
              <a
                href={appStoreHref}
                target="_blank"
                rel="noreferrer"
                className={storeButtonClassName}
              >
                <AppleBrandIcon className="size-4" />
                {t("landing.nav.appStore")}
              </a>
            </li>
            <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border py-5">
              <span className="text-base font-medium text-foreground">
                Android
              </span>
              <a
                href={googlePlayHref}
                target="_blank"
                rel="noreferrer"
                className={storeButtonClassName}
              >
                <GooglePlayBrandIcon className="size-4" />
                {t("landing.nav.googlePlay")}
              </a>
            </li>
          </ul>
        </div>
        <figure className="hidden shrink-0 flex-col items-center gap-3 lg:flex">
          <img
            src={appStoreQrUrl}
            alt=""
            className="size-36 rounded-2xl border border-border bg-white p-2"
          />
          <figcaption className="text-xs text-muted-foreground">
            {t("landing.download.qrCaption")}
          </figcaption>
        </figure>
      </div>
    </section>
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
  const billedYearlyId = useId();
  const [billedYearly, setBilledYearly] = useState(true);
  const actions: Record<BillingPlanId, PlanAction> = {
    free: { href: ctaHref },
    pro: { href: billingHref },
    max: { href: billingHref },
  };

  return (
    <section id="plans" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
        <h2 className="landing-display text-balance text-5xl leading-tight text-foreground sm:text-6xl">
          {t("landing.plans.title")}
        </h2>

        <div className="mt-10 space-y-4">
          <div className="flex items-center justify-end gap-2">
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
          <PlanCards
            actions={actions}
            interval={billedYearly ? "yearly" : "monthly"}
          />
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
        <div className="max-w-3xl">
          <div>
            <h2 className="landing-display text-balance text-4xl leading-tight text-foreground sm:text-5xl">
              {t("landing.compare.title")}
            </h2>
          </div>
        </div>
        <PlanFeatureComparison className="mt-12" />
      </div>
    </section>
  );
}

function FooterColumn({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div>
      <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground/70">
        {title}
      </h2>
      <ul className="mt-4 space-y-3">{children}</ul>
    </div>
  );
}

function FooterLink({
  href,
  external = false,
  children,
}: {
  href: string;
  external?: boolean;
  children: ReactNode;
}) {
  return (
    <li>
      <a
        href={href}
        target={external ? "_blank" : undefined}
        rel={external ? "noreferrer" : undefined}
        className={quietIconLinkClassName}
      >
        {children}
      </a>
    </li>
  );
}

function LandingFooter() {
  const { t, locale } = useI18n();

  return (
    <footer className="bg-background">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 py-14 lg:grid-cols-[1fr_auto]">
          <div>
            <div className="flex items-center gap-3">
              <LogoMark label={t("login.logoAlt")} className="size-8" />
              <span className="landing-display text-2xl text-foreground">
                {t("brand.displayName")}
              </span>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {t("brand.tagline")}
            </p>
          </div>
          <nav className="grid grid-cols-2 gap-x-12 gap-y-10 sm:grid-cols-3 sm:gap-x-20">
            <FooterColumn title={t("landing.footer.product")}>
              <FooterLink href="#plans">{t("landing.plans.title")}</FooterLink>
              <FooterLink href="#compare">
                {t("landing.compare.title")}
              </FooterLink>
              <FooterLink href={appStoreHref} external>
                <AppleBrandIcon className="size-3.5" />
                {t("landing.nav.appStore")}
              </FooterLink>
              <FooterLink href={googlePlayHref} external>
                <GooglePlayBrandIcon className="size-3.5" />
                {t("landing.nav.googlePlay")}
              </FooterLink>
            </FooterColumn>
            <FooterColumn title={t("settings.community")}>
              <FooterLink href={LIAORAN_COMMUNITY_LINKS.github} external>
                <GitHubBrandIcon className="size-3.5" />
                GitHub
              </FooterLink>
              <FooterLink href={LIAORAN_COMMUNITY_LINKS.x} external>
                <XBrandIcon className="size-3.5" />
                {t("settings.community.x")}
              </FooterLink>
              <FooterLink href={LIAORAN_COMMUNITY_LINKS.discord} external>
                <DiscordBrandIcon className="size-3.5" />
                {t("settings.community.discord")}
              </FooterLink>
            </FooterColumn>
            <FooterColumn title={t("legal.eyebrow")}>
              <FooterLink href={legalDocumentPath("privacy", locale)}>
                {t("privacy.policy")}
              </FooterLink>
              <FooterLink href={legalDocumentPath("terms", locale)}>
                {t("privacy.terms")}
              </FooterLink>
              <FooterLink href={`mailto:${DEFAULT_LEGAL_CONFIG.supportEmail}`}>
                {t("legal.contact")}
              </FooterLink>
            </FooterColumn>
          </nav>
        </div>
        <p
          className="border-t border-border py-6 text-xs text-muted-foreground/70"
          suppressHydrationWarning
        >
          © {new Date().getFullYear()} {DEFAULT_LEGAL_CONFIG.operator}
        </p>
      </div>
    </footer>
  );
}

export default function LandingPage() {
  const isSignedIn = readCachedSession() !== null;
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
        <LandingDownload />
      </main>
      <LandingFooter />
    </div>
  );
}
