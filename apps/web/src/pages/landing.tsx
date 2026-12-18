import {
  DEFAULT_LEGAL_CONFIG,
  LIAORAN_COMMUNITY_LINKS,
  legalDocumentPath,
} from "@liaoran/shared";
import appStoreQrUrl from "@liaoran/shared/assets/stores/app-store-qr.svg?url";
import { ArrowRight, ChevronDown, Download, Menu } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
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
import { Button, ButtonLink } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { appStoreHref, googlePlayHref } from "@/lib/app-store-link";
import { useI18n } from "@/lib/i18n";
import { getLandingCtaHref, isExternalHref } from "@/lib/landing-cta";
import { readCachedSession } from "@/lib/session-cache";
import { LandingNotebook } from "./landing-notebook";
import "./landing.css";

const quietLinkClassName =
  "text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline";

const quietIconLinkClassName = `${quietLinkClassName} inline-flex items-center gap-1.5`;

const headerIconButtonClassName =
  "size-10 rounded-full text-foreground hover:bg-foreground/5 [&_svg]:size-[18px]";

const sections = [
  { href: "#features", label: "landing.nav.features" },
  { href: "#plans", label: "landing.plans.title" },
  { href: "#download", label: "landing.download.title" },
] as const;

type LandingSectionProps = {
  ctaHref: string;
  isSignedIn: boolean;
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

function LandingHeader({ ctaHref, isSignedIn }: LandingSectionProps) {
  const { t } = useI18n();

  return (
    <header className="landing-header">
      <div className="landing-width flex items-center justify-between gap-4">
        <a href="#top" className="landing-display landing-brand">
          <LogoMark className="size-8" />
          {t("brand.displayName")}
        </a>
        <nav className="hidden items-center gap-9 text-[0.95rem] font-medium min-[800px]:flex">
          {sections.map(({ href, label }) => (
            <a key={href} href={href}>
              {t(label)}
            </a>
          ))}
        </nav>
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
            <GitHubBrandIcon className="size-[18px]" />
          </ButtonLink>
          <LanguageToggle className={headerIconButtonClassName} />
          <ThemeToggle
            triggerVariant="ghost"
            triggerSize="icon"
            className={headerIconButtonClassName}
          />
          <LandingActionLink href={ctaHref} className="landing-sign-in">
            {t(isSignedIn ? "landing.cta.signedIn" : "auth.signIn")}
          </LandingActionLink>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("landing.nav.menu")}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className={`${headerIconButtonClassName} ml-1 min-[800px]:hidden`}
                />
              }
            >
              <Menu />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {sections.map(({ href, label }) => (
                <DropdownMenuItem
                  key={href}
                  render={<a href={href}>{t(label)}</a>}
                  className="min-h-11 px-3"
                />
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}

function LandingHero({ ctaHref, isSignedIn }: LandingSectionProps) {
  const { t, locale } = useI18n();

  return (
    <section className="landing-width landing-hero">
      <div className="landing-copy">
        <h1 className="landing-display">
          {t("landing.hero.lead")}
          {locale === "en" && " "}
          <em>
            {t("landing.hero.emphasis")}
            <svg
              viewBox="0 0 280 24"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d="M4 15Q112-9 268 8Q283 11 272 15Q137 7 13 23Q-4 24 4 15Z" />
            </svg>
          </em>
        </h1>
        <p>{t("landing.hero.subtitle")}</p>
        <div className="landing-actions">
          <LandingActionLink href={ctaHref} className="landing-primary">
            {t(isSignedIn ? "landing.cta.signedIn" : "landing.cta.signedOut")}
            <ArrowRight aria-hidden="true" />
          </LandingActionLink>
          <a href="#download" className="landing-secondary">
            <Download aria-hidden="true" />
            {t("landing.hero.secondaryCta")}
          </a>
        </div>
      </div>
      <LandingNotebook />
    </section>
  );
}

const features = [
  {
    title: "landing.features.capture",
    body: "landing.features.captureBody",
    drawing: (
      <g transform="rotate(-6 43 44)">
        <path fill="#6cafef" d="M9 45 20 28h45l12 17v14q0 6-6 6H15q-6 0-6-6Z" />
        <path fill="#fffdf5" d="m23 44 5-32q.4-3 4-3l30 4q3 .5 2 4l-5 32Z" />
        <path d="m36 21 18 2m-19 6 12 1" />
        <path
          fill="#bce2ff"
          d="M9 45h22l4 7h16l4-7h22v14q0 6-6 6H15q-6 0-6-6Z"
        />
        <path stroke="#eda912" d="m10 25-7-3m14-5-4-8m59 11 6-5" />
      </g>
    ),
  },
  {
    title: "landing.features.plan",
    body: "landing.features.planBody",
    drawing: (
      <g transform="rotate(6 44 40)">
        <rect x="12" y="13" width="59" height="52" rx="8" fill="#fffefa" />
        <path fill="#ffd466" d="M12 31V21q0-8 8-8h43q8 0 8 8v10Z" />
        <path d="M26 6v14M56 6v14M24 41h3m10 0h3m-16 11h3m10 0h3" />
        <circle cx="63" cy="52" r="16" fill="#a4e6cb" />
        <path d="m56 52 5 5 9-10" strokeWidth="3.5" />
      </g>
    ),
  },
  {
    title: "landing.features.delegate",
    body: "landing.features.delegateBody",
    drawing: (
      <>
        <path d="M3 62c33 6 31-25 18-15-7 7 21 22 24-3" strokeDasharray="3 6" />
        <path fill="#7dbdf8" d="M22 30 80 8 64 63 47 45 36 54l1-15Z" />
        <path fill="#fffdf5" d="M22 30 80 8 37 39Z" />
        <path fill="#3886da" d="M37 39 80 8 47 45 36 54Z" />
        <path
          fill="#ffcd45"
          d="M16 5q2 10 11 11-9 1-11 11-2-10-11-11 9-1 11-11Z"
        />
      </>
    ),
  },
] as const;

function LandingFeatures() {
  const { t } = useI18n();
  return (
    <section
      id="features"
      className="landing-features"
      aria-label={t("landing.nav.features")}
    >
      <div className="landing-width">
        {features.map(({ drawing, title, body }) => (
          <div key={title}>
            <svg
              viewBox="0 0 86 74"
              aria-hidden="true"
              stroke="currentColor"
              strokeWidth="2.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            >
              {drawing}
            </svg>
            <h2>{t(title)}</h2>
            <p>{t(body)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function LandingDownload() {
  const { t } = useI18n();

  return (
    <section id="download" className="landing-download">
      <div className="landing-width">
        <h2 className="landing-display">{t("landing.download.title")}</h2>
        <div className="landing-stores">
          <a href={appStoreHref} target="_blank" rel="noreferrer">
            <AppleBrandIcon className="size-6" />
            <span>
              <small>iPhone · iPad</small>
              {t("landing.nav.appStore")}
            </span>
          </a>
          <a href={googlePlayHref} target="_blank" rel="noreferrer">
            <GooglePlayBrandIcon className="size-6" />
            <span>
              <small>Android</small>
              {t("landing.nav.googlePlay")}
            </span>
          </a>
        </div>
        <figure className="hidden items-center gap-4 lg:flex">
          <figcaption>{t("landing.download.qrCaption")}</figcaption>
          <img
            src={appStoreQrUrl}
            alt=""
            loading="lazy"
            width="110"
            height="110"
          />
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
    <section id="plans" className="landing-width landing-plans">
      <div className="mb-9 flex flex-wrap items-center justify-between gap-4">
        <h2 className="landing-display">{t("landing.plans.title")}</h2>
        <div className="flex items-center gap-2.5">
          <Switch
            id={billedYearlyId}
            checked={billedYearly}
            onCheckedChange={setBilledYearly}
          />
          <Label
            htmlFor={billedYearlyId}
            className="cursor-pointer text-sm font-medium"
          >
            {t("landing.plans.billedYearly")}
          </Label>
        </div>
      </div>
      <PlanCards
        className="landing-cards"
        actions={actions}
        interval={billedYearly ? "yearly" : "monthly"}
      />
      <details className="landing-compare">
        <summary>
          {t("landing.plans.compare")}
          <ChevronDown className="size-5" aria-hidden="true" />
        </summary>
        <div id="compare" className="mt-6 scroll-mt-[4.5rem]">
          <PlanFeatureComparison />
        </div>
      </details>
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
    <footer>
      <div className="landing-width">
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
                {t("landing.plans.compare")}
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
  const { hash } = useLocation();
  const isSignedIn = readCachedSession() !== null;
  const ctaHref = getLandingCtaHref({ isSignedIn });
  const billingHref = isSignedIn ? "/settings/billing" : "/login";

  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    const details = target?.closest("details");
    if (details) details.open = true;
    target?.scrollIntoView({ block: "start" });
  }, [hash]);

  return (
    <div
      className="landing-page relative h-dvh overflow-y-auto bg-background text-foreground"
      data-testid="landing-page"
    >
      <LandingHeader ctaHref={ctaHref} isSignedIn={isSignedIn} />
      <main id="top">
        <LandingHero ctaHref={ctaHref} isSignedIn={isSignedIn} />
        <LandingFeatures />
        <LandingPlans ctaHref={ctaHref} billingHref={billingHref} />
        <LandingDownload />
      </main>
      <LandingFooter />
    </div>
  );
}
