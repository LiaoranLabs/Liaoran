import { LogoMark } from "@/components/logo-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SocialProviderLogo } from "@/components/auth/social-provider-logo";
import { signIn, signUp } from "@/lib/auth";
import { getPostAuthDestination } from "@/lib/auth-redirect";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/locales";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

const APEX_HOST = "liaoran.com";
const LOCAL_DOMAIN = "local.liaoran.com";
const LOCAL_PASSWORD = "liaoran-local-auth";
const MOBILE_WEB_LOGIN_URL = "https://m.liaoran.com/";
const WEB_LOGIN_PATH = "/login";
const MOBILE_USER_AGENT =
  /Android.*Mobile|BlackBerry|iPhone|iPod|IEMobile|Mobile|Opera Mini|Windows Phone/i;

type SocialProvider = "github" | "google" | "apple";

interface AuthModes {
  emailAndPassword: boolean;
  socialProviders: string[];
}

const SOCIAL_PROVIDER_BUTTONS: Array<{
  provider: SocialProvider;
  labelKey: TranslationKey;
  className: string;
  logoClassName: string;
}> = [
  {
    provider: "github",
    labelKey: "login.continueWithGithub",
    className:
      "border-oauth-github-border bg-oauth-github text-oauth-github-foreground hover:bg-oauth-github-hover hover:text-oauth-github-foreground",
    logoClassName: "size-5",
  },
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
    return { emailAndPassword: false, socialProviders: [] };
  }
}

function shouldRedirectWebLoginToMobile(
  location: Pick<Location, "hostname" | "pathname">,
  userAgent: string,
): boolean {
  return (
    location.hostname === APEX_HOST &&
    location.pathname === WEB_LOGIN_PATH &&
    MOBILE_USER_AGENT.test(userAgent)
  );
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const redirectingToMobileLogin = shouldRedirectWebLoginToMobile(
    window.location,
    window.navigator.userAgent,
  );
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (redirectingToMobileLogin) {
      window.location.assign(MOBILE_WEB_LOGIN_URL);
    }
  }, [redirectingToMobileLogin]);

  // Server-reported auth surface. emailAndPassword controls the dev
  // display-name form; socialProviders controls which OAuth buttons are
  // actually supported by the server. They can be shown together in dev.
  const { data: authModes } = useQuery({
    queryKey: ["auth-modes"],
    queryFn: fetchAuthModes,
    retry: false,
    staleTime: 5 * 60 * 1000,
    enabled: !redirectingToMobileLogin,
  });
  const modes = authModes ?? null;
  const socialProviderButtons =
    modes === null
      ? []
      : SOCIAL_PROVIDER_BUTTONS.filter(({ provider }) =>
          modes.socialProviders.includes(provider),
        );

  if (redirectingToMobileLogin) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = username.trim();
    if (!name) return;

    setError("");
    setLoading(true);

    const slug =
      name
        .toLowerCase()
        .replace(/[@\s]+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .replace(/^-|-$/g, "") || "user";
    const email = `${slug}@${LOCAL_DOMAIN}`;

    // Try sign in first
    const result = await signIn.email({ email, password: LOCAL_PASSWORD });

    if (result.error) {
      // User doesn't exist — create and sign in
      const signUpResult = await signUp.email({
        name,
        email,
        password: LOCAL_PASSWORD,
      });

      if (signUpResult.error) {
        setError(signUpResult.error.message ?? t("login.failed"));
        setLoading(false);
        return;
      }
    }

    navigate(getPostAuthDestination(location.state), { replace: true });
  }

  async function handleSocial(provider: SocialProvider) {
    setError("");
    setLoading(true);
    const callbackURL = getPostAuthDestination(location.state);
    const result = await signIn.social({ provider, callbackURL });
    if (result.error) {
      setError(result.error.message ?? t("login.failed"));
      setLoading(false);
    }
    // On success the browser navigates to the provider — no further state.
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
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

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-danger-border bg-danger px-3 py-2 text-sm text-priority-urgent"
          >
            {error}
          </div>
        )}

        {modes === null ? (
          <div className="flex justify-center py-4 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {modes.emailAndPassword && (
              <form onSubmit={handleSubmit} className="flex flex-col gap-3">
                <Input
                  id="username"
                  type="text"
                  placeholder={t("login.namePlaceholder")}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="name"
                  autoFocus
                  required
                />
                <Button
                  type="submit"
                  disabled={loading || !username.trim()}
                  className="w-full"
                >
                  {loading ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      {t("login.signingIn")}
                    </>
                  ) : (
                    t("login.continue")
                  )}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  {t("login.devModeHint")}
                </p>
              </form>
            )}

            {loading && !modes.emailAndPassword ? (
              <output
                data-testid="login-submit-loading"
                aria-live="polite"
                className="flex items-center justify-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                {t("login.signingIn")}
              </output>
            ) : null}

            {!loading && socialProviderButtons.length > 0 ? (
              <div
                className={cn(
                  "flex flex-col gap-2",
                  modes.emailAndPassword && "pt-1",
                )}
              >
                {socialProviderButtons.map(
                  ({ provider, labelKey, className, logoClassName }) => (
                    <Button
                      key={provider}
                      type="button"
                      variant="outline"
                      data-provider={provider}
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
                        <span className="min-w-0 text-left">
                          {t(labelKey)}
                        </span>
                      </span>
                    </Button>
                  ),
                )}
              </div>
            ) : null}

            {!modes.emailAndPassword &&
            !loading &&
            socialProviderButtons.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">
                {t("login.failed")}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
