import { LogoMark } from "@/components/logo-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SocialProviderLogo } from "@/components/auth/social-provider-logo";
import {
  DiscordBrandIcon,
  XBrandIcon,
} from "@/components/community-brand-icons";
import { emailOtp, signIn } from "@/lib/auth";
import {
  getPostAuthDestination,
  getSocialAuthCallbackURL,
} from "@/lib/auth-redirect";
import {
  getSocialAuthErrorCallbackURL,
  parseSocialAuthFailure,
  removeSocialAuthFailureParams,
  restoreSocialAuthRedirectState,
  type SocialAuthFailure,
  type SocialAuthProvider,
} from "@/lib/auth-failure";
import { APP_VERSION } from "@/lib/app-metadata";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales";
import {
  classifyAuthEmailError,
  LIAORAN_COMMUNITY_LINKS,
  normalizeAuthFailure,
  readAuthErrorCode,
} from "@liaoran/shared";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";

interface AuthModes {
  emailAuth: boolean;
  socialProviders: string[];
  /** Dev-only fixed verification code, pre-filled on the code screen. */
  devVerificationCode?: string;
}

/** Passwordless login: `email` collects the address, `verify` the code
 * (which signs in an existing account or creates a new one). */
type Step = "email" | "verify";

const SOCIAL_PROVIDER_BUTTONS: Array<{
  provider: SocialAuthProvider;
  labelKey: TranslationKey;
  className: string;
  logoClassName: string;
}> = [
  {
    provider: "google",
    labelKey: "login.continueWithGoogle",
    className:
      "border-oauth-google-border bg-oauth-google text-oauth-google-foreground hover:bg-oauth-google-hover hover:text-oauth-google-foreground",
    logoClassName: "size-5",
  },
  {
    provider: "apple",
    labelKey: "login.continueWithApple",
    className:
      "border-oauth-apple-border bg-oauth-apple text-oauth-apple-foreground hover:bg-oauth-apple-hover hover:text-oauth-apple-foreground",
    logoClassName: "size-5",
  },
];

async function fetchAuthModes(): Promise<AuthModes | null> {
  try {
    const response = await fetch("/api/auth-modes", { credentials: "include" });
    if (!response.ok) return null;
    return (await response.json()) as AuthModes;
  } catch {
    return { emailAuth: false, socialProviders: [] };
  }
}

function AuthFailureAlert({
  failure,
  onRetryApple,
}: {
  failure: SocialAuthFailure;
  onRetryApple: () => void;
}) {
  const { t } = useI18n();
  if (!failure.reason) return null;

  const isAppleEmailUnavailable = failure.reason === "apple_email_unavailable";
  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border border-warning-border bg-warning-subtle/50 px-3.5 py-3 text-sm"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warning-foreground"
        />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-foreground">
            {isAppleEmailUnavailable
              ? t("login.error.appleEmailUnavailable.title")
              : t("login.error.oauthFailed.title")}
          </p>
          <p className="mt-1 leading-5 text-muted-foreground">
            {isAppleEmailUnavailable
              ? t("login.error.appleEmailUnavailable.body")
              : t("login.error.oauthFailed.body")}
          </p>
          {isAppleEmailUnavailable ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button type="button" size="sm" variant="outline" onClick={onRetryApple}>
                {t("login.error.appleEmailUnavailable.retry")}
              </Button>
              <a
                href="https://support.apple.com/en-us/102571"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
              >
                {t("login.error.appleEmailUnavailable.help")}
                <ExternalLink aria-hidden="true" className="size-3" />
              </a>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();

  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [emailFocused, setEmailFocused] = useState(false);
  // Height of the social block (buttons + divider). The email form
  // slides up by this distance while the buttons fade out — the block
  // stays mounted at opacity 0, so the layout (and the logo above)
  // never shifts. Mirrors the mobile login behavior.
  const [socialBlockHeight, setSocialBlockHeight] = useState(0);
  const socialBlockRef = useRef<HTMLDivElement | null>(null);
  const [authFailure, setAuthFailure] = useState<SocialAuthFailure | null>(() => {
    const failure = parseSocialAuthFailure(location.search);
    return failure?.reason ? failure : null;
  });

  useEffect(() => {
    const failure = parseSocialAuthFailure(location.search);
    if (!failure) return;
    setAuthFailure(failure.reason ? failure : null);
    navigate(
      {
        pathname: location.pathname,
        search: removeSocialAuthFailureParams(location.search),
        hash: location.hash,
      },
      {
        replace: true,
        state: restoreSocialAuthRedirectState(location.state, failure),
      },
    );
  }, [location.hash, location.pathname, location.search, location.state, navigate]);

  const { data: authModes } = useQuery({
    queryKey: ["auth-modes"],
    queryFn: fetchAuthModes,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const modes = authModes ?? null;
  const socialProviderButtons =
    modes === null
      ? []
      : SOCIAL_PROVIDER_BUTTONS.filter(({ provider }) =>
          modes.socialProviders.includes(provider),
        );

  const showSocial = !emailFocused && !loading;

  useEffect(() => {
    const el = socialBlockRef.current;
    if (!el) return;
    const measure = () => setSocialBlockHeight(el.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [socialProviderButtons.length, modes, step]);

  function reportError(err: unknown) {
    setError(t(classifyAuthEmailError(err) ?? "login.failed"));
  }

  function finish() {
    navigate(getPostAuthDestination(location.state), { replace: true });
  }

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setAuthFailure(null);
    setLoading(true);
    // sign-in OTP: sends a code whether or not the email has an account
    // (the account is created on verify).
    const result = await emailOtp.sendVerificationOtp({
      email: email.trim(),
      type: "sign-in",
    });
    setLoading(false);
    if (result.error) return reportError(result.error);
    setCode(modes?.devVerificationCode ?? "");
    setStep("verify");
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    const result = await signIn.emailOtp({
      email: email.trim(),
      otp: code.trim(),
    });
    setLoading(false);
    if (result.error) return reportError(result.error);
    finish();
  }

  async function resendCode() {
    setError("");
    setNotice("");
    await emailOtp.sendVerificationOtp({ email: email.trim(), type: "sign-in" });
    setNotice(t("login.verify.resent"));
  }

  async function handleSocial(provider: SocialAuthProvider) {
    setError("");
    setAuthFailure(null);
    setLoading(true);
    const callbackFailure = parseSocialAuthFailure(location.search);
    const redirectState = callbackFailure
      ? restoreSocialAuthRedirectState(location.state, callbackFailure)
      : location.state;
    const redirectTo = getPostAuthDestination(redirectState);
    const callbackURL = getSocialAuthCallbackURL(
      redirectState,
      window.navigator.userAgent,
      location.search,
    );
    const errorCallbackURL = getSocialAuthErrorCallbackURL(
      window.location.origin,
      provider,
      redirectState,
      location.search,
    );
    try {
      const result = await signIn.social({ provider, callbackURL, errorCallbackURL });
      if (result.error) {
        const errorCode = readAuthErrorCode(result.error);
        const reason = normalizeAuthFailure(errorCode, provider);
        if (reason || !errorCode) {
          setAuthFailure({ provider, reason: reason ?? "oauth_failed", redirectTo });
        }
        setLoading(false);
      }
    } catch {
      setAuthFailure({ provider, reason: "oauth_failed", redirectTo });
      setLoading(false);
    }
  }

  const submitting = loading ? (
    <>
      <Loader2 className="size-4 animate-spin" />
      {t("login.signingIn")}
    </>
  ) : null;

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 pb-[10vh]">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center">
          <LogoMark label={t("login.logoAlt")} className="mb-4 size-14" />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("brand.displayName")}
          </h1>
          <p className="mt-2 text-center text-sm font-medium text-muted-foreground">
            {t("login.title")}
          </p>
        </div>

        {authFailure?.reason ? (
          <AuthFailureAlert
            failure={authFailure}
            onRetryApple={() => void handleSocial("apple")}
          />
        ) : error ? (
          <div
            role="alert"
            className="mb-4 rounded-md border border-danger-border bg-danger px-3 py-2 text-sm text-priority-urgent"
          >
            {error}
          </div>
        ) : notice ? (
          <div className="mb-4 rounded-md border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
            {notice}
          </div>
        ) : null}

        {modes === null ? (
          <div className="flex justify-center py-4 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : step === "verify" ? (
          <form onSubmit={handleVerify} className="flex flex-col gap-3">
            <div>
              <p className="text-sm font-medium text-foreground">
                {t("login.verify.title")}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("login.verify.sentTo").replace("{email}", email)}
              </p>
            </div>
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder={t("login.verify.placeholder")}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              required
              className="h-11 px-3.5"
            />
            {modes.devVerificationCode ? (
              <p className="text-xs text-muted-foreground">
                {t("login.verify.devHint").replace(
                  "{code}",
                  modes.devVerificationCode,
                )}
              </p>
            ) : null}
            <Button
              type="submit"
              disabled={loading || !code.trim()}
              className="h-11 w-full"
            >
              {submitting ?? t("login.verify.submit")}
            </Button>
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => void resendCode()}
                className="text-muted-foreground hover:text-foreground"
              >
                {t("login.verify.resend")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  setCode("");
                  setError("");
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                {t("login.verify.back")}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-3">
            {socialProviderButtons.length > 0 ? (
              <div
                ref={socialBlockRef}
                aria-hidden={!showSocial}
                className={cn(
                  "flex flex-col gap-3 transition-opacity duration-200 motion-reduce:transition-none",
                  !showSocial && "pointer-events-none opacity-0",
                )}
              >
                {socialProviderButtons.map(
                  ({ provider, labelKey, className, logoClassName }) => (
                    <Button
                      key={provider}
                      type="button"
                      variant="outline"
                      data-provider={provider}
                      disabled={loading}
                      onClick={() => handleSocial(provider)}
                      className={cn(
                        "h-11 w-full justify-center rounded-lg px-4 text-sm font-semibold shadow-sm transition-[filter,transform,box-shadow] duration-150 ease-out active:translate-y-px active:scale-[0.985] active:brightness-95 motion-reduce:transition-none motion-reduce:active:translate-y-0 motion-reduce:active:scale-100",
                        className,
                      )}
                    >
                      <span className="grid w-56 grid-cols-[1.25rem_1fr] items-center gap-3 text-left">
                        <span
                          aria-hidden="true"
                          className="flex size-5 shrink-0 items-center justify-center"
                        >
                          <SocialProviderLogo
                            provider={provider}
                            data-testid={`oauth-logo-${provider}`}
                            className={logoClassName}
                          />
                        </span>
                        <span className="min-w-0 text-left">{t(labelKey)}</span>
                      </span>
                    </Button>
                  ),
                )}

                {modes.emailAuth ? (
                  <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
                    <span className="h-px flex-1 bg-border" />
                    {t("login.or")}
                    <span className="h-px flex-1 bg-border" />
                  </div>
                ) : null}
              </div>
            ) : null}

            {modes.emailAuth ? (
              <form
                onSubmit={handleEmail}
                className="flex flex-col gap-3 transition-transform duration-200 motion-reduce:transition-none"
                style={{
                  transform: showSocial
                    ? "translateY(0)"
                    : `translateY(-${socialBlockHeight + 12}px)`,
                }}
              >
                <Input
                  type="email"
                  autoComplete="email"
                  placeholder={t("login.email.placeholder")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onFocus={() => setEmailFocused(true)}
                  onBlur={() => setEmailFocused(false)}
                  required
                  className="h-11 px-3.5"
                />
                <Button
                  type="submit"
                  disabled={loading || !email.trim()}
                  className="h-11 w-full"
                >
                  {submitting ?? t("login.continue")}
                </Button>
              </form>
            ) : null}

            {!modes.emailAuth && socialProviderButtons.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">
                {t("login.failed")}
              </p>
            ) : null}

            <div className="mt-3 flex items-center justify-center gap-4">
              <a
                href={LIAORAN_COMMUNITY_LINKS.discord}
                target="_blank"
                rel="noreferrer"
                aria-label="Discord"
                className="text-muted-foreground/70 hover:text-foreground"
              >
                <DiscordBrandIcon className="size-5" />
              </a>
              <a
                href={LIAORAN_COMMUNITY_LINKS.x}
                target="_blank"
                rel="noreferrer"
                aria-label="X"
                className="text-muted-foreground/70 hover:text-foreground"
              >
                <XBrandIcon className="size-5" />
              </a>
            </div>
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute bottom-4 right-4 text-[11px] text-muted-foreground/60 sm:bottom-6 sm:right-6">
        {APP_VERSION}
      </div>
    </div>
  );
}
