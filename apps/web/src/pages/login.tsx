import {
  RegistrationAgreementField,
  RegistrationAgreementPrompt,
} from "@/components/auth/registration-agreement";
import { AuthProgress } from "@/components/auth/auth-progress";
import { LogoMark } from "@/components/logo-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SocialProviderLogo } from "@/components/auth/social-provider-logo";
import {
  AppleBrandIcon,
  GooglePlayBrandIcon,
  DiscordBrandIcon,
  XBrandIcon,
} from "@/components/community-brand-icons";
import { emailOtp, signIn } from "@/lib/auth";
import { clearAccessSession } from "@/lib/access-session";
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
import { appStoreHref, googlePlayHref } from "@/lib/app-store-link";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales";
import {
  AUTH_MODES_STALE_TIME_MS,
  LIAORAN_COMMUNITY_LINKS,
  LOGIN_SOCIAL_LABEL_KEYS,
  LOGIN_SOCIAL_PROVIDERS,
  normalizeAuthFailure,
  readAuthErrorCode,
  type AuthModes,
  type LoginSocialProvider,
} from "@liaoran/shared";
import appStoreQrUrl from "@liaoran/shared/assets/stores/app-store-qr.svg?url";
import {
  useEmailOtpLogin,
  type EmailOtpClient,
} from "@liaoran/shared/hooks/use-email-otp-login";
import { useRegistrationAgreement } from "@liaoran/shared/hooks/use-registration-agreement";
import { agreementStorage } from "@/lib/agreement-preference";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  QrCode,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

const SOCIAL_BUTTON_STYLES: Record<
  LoginSocialProvider,
  { className: string; logoClassName: string }
> = {
  google: {
    className:
      "border-oauth-google-border bg-oauth-google text-oauth-google-foreground hover:bg-oauth-google-hover hover:text-oauth-google-foreground",
    logoClassName: "size-5",
  },
  apple: {
    className:
      "border-oauth-apple-border bg-oauth-apple text-oauth-apple-foreground hover:bg-oauth-apple-hover hover:text-oauth-apple-foreground",
    logoClassName: "size-5",
  },
};

const SOCIAL_PROVIDER_BUTTONS = LOGIN_SOCIAL_PROVIDERS.map((provider) => ({
  provider,
  labelKey: LOGIN_SOCIAL_LABEL_KEYS[provider] satisfies TranslationKey,
  ...SOCIAL_BUTTON_STYLES[provider],
}));

const webEmailOtpClient = (agreementVersion?: string): EmailOtpClient => ({
  async sendOtp(email) {
    const result = await emailOtp.sendVerificationOtp({
      email,
      type: "sign-in",
    });
    if (result.error) throw result.error;
  },
  async verifyOtp(email, otp) {
    const result = await signIn.emailOtp({
      email,
      otp,
      agreementVersion,
    });
    if (result.error) throw result.error;
  },
});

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
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRetryApple}
              >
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

function useSocialAuth(agreement: AuthModes["agreement"]) {
  const navigate = useNavigate();
  const location = useLocation();

  const [socialPending, setSocialPending] = useState(false);
  useEffect(() => {
    function restoreLogin(event: PageTransitionEvent) {
      if (event.persisted) setSocialPending(false);
    }
    window.addEventListener("pageshow", restoreLogin);
    return () => window.removeEventListener("pageshow", restoreLogin);
  }, []);
  const [authFailure, setAuthFailure] = useState<SocialAuthFailure | null>(
    () => {
      const failure = parseSocialAuthFailure(location.search);
      return failure?.reason ? failure : null;
    },
  );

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
  }, [
    location.hash,
    location.pathname,
    location.search,
    location.state,
    navigate,
  ]);

  async function startSocial(provider: SocialAuthProvider) {
    setAuthFailure(null);
    setSocialPending(true);
    const callbackFailure = parseSocialAuthFailure(location.search);
    const redirectState = callbackFailure
      ? restoreSocialAuthRedirectState(location.state, callbackFailure)
      : location.state;
    const redirectTo = getPostAuthDestination(redirectState);
    const callbackURL = getSocialAuthCallbackURL(
      redirectState,
      window.innerWidth,
      location.search,
      window.location.origin,
    );
    const errorCallbackURL = getSocialAuthErrorCallbackURL(
      window.location.origin,
      provider,
      redirectState,
      location.search,
    );
    try {
      const result = await signIn.social({
        provider,
        additionalData: { agreementVersion: agreement?.version },
        callbackURL,
        errorCallbackURL,
      });
      if (result.error) {
        const errorCode = readAuthErrorCode(result.error);
        const reason = normalizeAuthFailure(errorCode, provider);
        if (reason || !errorCode) {
          setAuthFailure({
            provider,
            reason: reason ?? "oauth_failed",
            redirectTo,
          });
        }
        setSocialPending(false);
      }
    } catch {
      setAuthFailure({ provider, reason: "oauth_failed", redirectTo });
      setSocialPending(false);
    }
  }

  return {
    socialPending,
    authFailure,
    clearAuthFailure: () => setAuthFailure(null),
    startSocial,
  };
}

function LoginMessage({
  authFailure,
  error,
  notice,
  onRetryApple,
}: {
  authFailure: SocialAuthFailure | null;
  error: string;
  notice: string;
  onRetryApple: () => void;
}) {
  if (authFailure?.reason) {
    return (
      <AuthFailureAlert failure={authFailure} onRetryApple={onRetryApple} />
    );
  }
  if (error) {
    return (
      <div
        role="alert"
        className="mb-4 rounded-md border border-danger-border bg-danger px-3 py-2 text-sm text-priority-urgent"
      >
        {error}
      </div>
    );
  }
  if (notice) {
    return (
      <div className="mb-4 rounded-md border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
        {notice}
      </div>
    );
  }
  return null;
}

function SubmitLabel({ busy, label }: { busy: boolean; label: string }) {
  const { t } = useI18n();
  if (!busy) return label;
  return (
    <>
      <Loader2 className="size-4 animate-spin" />
      {t("login.signingIn")}
    </>
  );
}

function VerifyForm({
  email,
  code,
  busy,
  devVerificationCode,
  onCodeChange,
  onSubmit,
  onResend,
  onBack,
}: {
  email: string;
  code: string;
  busy: boolean;
  devVerificationCode: string | undefined;
  onCodeChange: (code: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onResend: () => void;
  onBack: () => void;
}) {
  const { t } = useI18n();

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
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
        onChange={(e) => onCodeChange(e.target.value)}
        autoFocus
        required
        className="h-11 px-3.5"
      />
      {devVerificationCode ? (
        <p className="text-xs text-muted-foreground">
          {t("login.verify.devHint").replace("{code}", devVerificationCode)}
        </p>
      ) : null}
      <Button
        type="submit"
        disabled={busy || !code.trim()}
        className="h-11 w-full"
      >
        <SubmitLabel busy={busy} label={t("login.verify.submit")} />
      </Button>
      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={onResend}
          className="text-muted-foreground hover:text-foreground"
        >
          {t("login.verify.resend")}
        </button>
        <button
          type="button"
          onClick={onBack}
          className="text-muted-foreground hover:text-foreground"
        >
          {t("login.verify.back")}
        </button>
      </div>
    </form>
  );
}

function EmailForm({
  email,
  busy,
  onEmailChange,
  onSubmit,
}: {
  email: string;
  busy: boolean;
  onEmailChange: (email: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const { t } = useI18n();

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <Input
        type="email"
        autoComplete="email"
        placeholder={t("login.email.placeholder")}
        value={email}
        onChange={(e) => onEmailChange(e.target.value)}
        required
        className="h-11 px-3.5"
      />
      <Button
        type="submit"
        disabled={busy || !email.trim()}
        className="h-11 w-full"
      >
        <SubmitLabel busy={busy} label={t("login.continue")} />
      </Button>
    </form>
  );
}

function SocialButtons({
  buttons,
  showDivider,
  busy,
  onSocial,
}: {
  buttons: typeof SOCIAL_PROVIDER_BUTTONS;
  showDivider: boolean;
  busy: boolean;
  onSocial: (provider: SocialAuthProvider) => void;
}) {
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-3">
      {showDivider ? (
        <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          {t("login.or")}
          <span className="h-px flex-1 bg-border" />
        </div>
      ) : null}
      {buttons.map(({ provider, labelKey, className, logoClassName }) => (
        <Button
          key={provider}
          type="button"
          variant="outline"
          data-provider={provider}
          disabled={busy}
          onClick={() => onSocial(provider)}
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
      ))}
    </div>
  );
}

const appStoreSegmentClassName =
  "inline-flex items-center transition-colors first:rounded-l-full last:rounded-r-full hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-expanded:bg-muted aria-expanded:text-foreground";

const LOGIN_COMMUNITY_LINKS = [
  {
    label: "Discord",
    href: LIAORAN_COMMUNITY_LINKS.discord,
    Icon: DiscordBrandIcon,
  },
  { label: "X", href: LIAORAN_COMMUNITY_LINKS.x, Icon: XBrandIcon },
];

function LoginLinks({ showCommunity }: { showCommunity: boolean }) {
  const { t } = useI18n();
  const qrCaption = t("landing.download.qrCaption");

  return (
    <div className="mt-8 flex flex-col items-center gap-4">
      <div className="inline-flex h-9 items-stretch rounded-full border border-border text-xs font-medium text-muted-foreground">
        <a
          href={appStoreHref}
          target="_blank"
          rel="noreferrer"
          className={cn(
            appStoreSegmentClassName,
            "gap-2 pl-4 pr-3",
          )}
        >
          <AppleBrandIcon className="size-3.5" />
          {t("landing.nav.appStore")}
        </a>
        <Popover>
          <PopoverTrigger
            aria-label={qrCaption}
            title={qrCaption}
            className={cn(
              appStoreSegmentClassName,
              "hidden border-l border-border pl-2.5 pr-3 sm:inline-flex",
            )}
          >
            <QrCode aria-hidden="true" className="size-3.5" />
          </PopoverTrigger>
          <PopoverContent
            side="top"
            sideOffset={8}
            className="w-44 items-center gap-2 p-3 text-center"
          >
            <img
              src={appStoreQrUrl}
              width={144}
              height={144}
              alt=""
              className="size-36 rounded-md bg-white p-2"
            />
            <PopoverTitle className="text-xs font-normal text-muted-foreground">
              {qrCaption}
            </PopoverTitle>
          </PopoverContent>
        </Popover>
        <a
          href={googlePlayHref}
          target="_blank"
          rel="noreferrer"
          className={cn(
            appStoreSegmentClassName,
            "gap-2 border-l border-border pl-3 pr-4",
          )}
        >
          <GooglePlayBrandIcon className="size-3.5" />
          {t("landing.nav.googlePlay")}
        </a>
      </div>
      {showCommunity ? (
        <div className="flex items-center gap-4">
          {LOGIN_COMMUNITY_LINKS.map(({ label, href, Icon }) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-label={label}
              className="text-muted-foreground/70 hover:text-foreground"
            >
              <Icon className="size-5" />
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function LoginOptions({
  modes,
  agreement,
  email,
  busy,
  onEmailChange,
  onEmailSubmit,
  onSocial,
}: {
  modes: AuthModes;
  agreement: ReturnType<typeof useRegistrationAgreement>;
  email: string;
  busy: boolean;
  onEmailChange: (email: string) => void;
  onEmailSubmit: (e: React.FormEvent) => void;
  onSocial: (provider: SocialAuthProvider) => void;
}) {
  const { t } = useI18n();
  const socialProviderButtons = SOCIAL_PROVIDER_BUTTONS.filter(({ provider }) =>
    modes.socialProviders.includes(provider),
  );
  const hasSocial = socialProviderButtons.length > 0;

  return (
    <div className="flex flex-col gap-3">
      {modes.emailAuth ? (
        <EmailForm
          email={email}
          busy={busy}
          onEmailChange={onEmailChange}
          onSubmit={onEmailSubmit}
        />
      ) : null}

      {hasSocial ? (
        <SocialButtons
          buttons={socialProviderButtons}
          showDivider={modes.emailAuth}
          busy={busy}
          onSocial={onSocial}
        />
      ) : null}

      {modes.emailAuth || hasSocial ? (
        <div className="pt-1">
          <RegistrationAgreementField gate={agreement} />
        </div>
      ) : (
        <p className="text-center text-sm text-muted-foreground">
          {t("login.failed")}
        </p>
      )}
    </div>
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();

  const { data: authModes } = useQuery({
    queryKey: ["auth-modes"],
    queryFn: fetchAuthModes,
    retry: false,
    staleTime: AUTH_MODES_STALE_TIME_MS,
  });
  const modes = authModes ?? null;
  const agreement = useRegistrationAgreement(
    modes?.agreement,
    agreementStorage,
  );
  const { socialPending, authFailure, clearAuthFailure, startSocial } =
    useSocialAuth(modes?.agreement);

  const {
    step,
    email,
    code,
    busy,
    errorKey,
    noticeKey,
    setEmail,
    setCode,
    submitEmail,
    submitVerify,
    resendCode,
    backToEmail,
    clearMessages,
  } = useEmailOtpLogin({
    client: webEmailOtpClient(modes?.agreement?.version),
    devVerificationCode: modes?.devVerificationCode,
    onSignedIn: () => finish(),
  });

  function finish() {
    clearAccessSession();
    navigate(getPostAuthDestination(location.state), { replace: true });
  }

  function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    agreement.run(() => {
      clearAuthFailure();
      submitEmail();
    });
  }

  function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    agreement.run(submitVerify);
  }

  function handleSocial(provider: SocialAuthProvider) {
    agreement.run(() => {
      clearMessages();
      return startSocial(provider);
    });
  }

  function renderBody() {
    if (modes === null) {
      return (
        <div className="flex justify-center py-4 text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
        </div>
      );
    }
    if (step === "verify") {
      return (
        <VerifyForm
          email={email}
          code={code}
          busy={busy}
          devVerificationCode={modes.devVerificationCode}
          onCodeChange={setCode}
          onSubmit={handleVerify}
          onResend={resendCode}
          onBack={backToEmail}
        />
      );
    }
    return (
      <LoginOptions
        modes={modes}
        agreement={agreement}
        email={email}
        busy={busy}
        onEmailChange={setEmail}
        onEmailSubmit={handleEmail}
        onSocial={handleSocial}
      />
    );
  }

  if (socialPending) return <AuthProgress />;

  return (
    <div className="relative flex min-h-svh justify-center bg-background px-4">
      <div className="w-full max-w-sm pb-8 pt-8 sm:self-center sm:pb-[10vh] sm:pt-0">
        <div className="mb-5 flex flex-col items-center sm:mb-8">
          <LogoMark
            label={t("login.logoAlt")}
            className="mb-3 size-14 sm:mb-4"
          />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("brand.displayName")}
          </h1>
          <p className="mt-1 text-center text-sm font-medium text-muted-foreground sm:mt-2">
            {t("login.title")}
          </p>
        </div>

        <LoginMessage
          authFailure={authFailure}
          error={errorKey ? t(errorKey) : ""}
          notice={noticeKey ? t(noticeKey) : ""}
          onRetryApple={() => handleSocial("apple")}
        />

        {renderBody()}
        <LoginLinks showCommunity={modes !== null && step !== "verify"} />
      </div>
      <RegistrationAgreementPrompt gate={agreement} />
      <div className="pointer-events-none absolute bottom-4 right-4 text-[11px] text-muted-foreground/60 sm:bottom-6 sm:right-6">
        {APP_VERSION}
      </div>
    </div>
  );
}
