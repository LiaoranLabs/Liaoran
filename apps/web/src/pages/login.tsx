import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signIn, signUp } from "@/lib/auth";
import { getPostAuthDestination } from "@/lib/auth-redirect";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { ComponentProps } from "react";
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
  variant?: ComponentProps<typeof Button>["variant"];
}> = [
  { provider: "github", labelKey: "login.continueWithGithub" },
  {
    provider: "google",
    labelKey: "login.continueWithGoogle",
    variant: "outline",
  },
  {
    provider: "apple",
    labelKey: "login.continueWithApple",
    variant: "outline",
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

  // Server-reported auth surface. The dev display-name form requires
  // emailAndPassword; the GitHub button requires "github" in
  // socialProviders. Both are gated server-side (auth-server.ts) so this
  // mirrors what the API will actually accept — works correctly even when
  // wrangler dev serves a prod-built apps/web bundle.
  const authModes = useQuery({
    queryKey: ["auth-modes"],
    queryFn: fetchAuthModes,
    retry: false,
    staleTime: 5 * 60 * 1000,
    enabled: !redirectingToMobileLogin,
  });
  const modes = authModes.data ?? null;

  if (redirectingToMobileLogin) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = username.trim();
    if (!name) return;

    setError("");
    setLoading(true);

    const slug = name.toLowerCase().replace(/[@\s]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/^-|-$/g, "") || "user";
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
        {/* Logo */}
        <div className="mb-8 flex flex-col items-center">
          <img
            src="/logo.svg"
            alt={t("login.logoAlt")}
            className="mb-4 size-12"
          />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("login.title")}
          </h1>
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
        ) : modes.emailAndPassword ? (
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
        ) : modes.socialProviders.length > 0 ? loading ? (
          <output
            data-testid="login-submit-loading"
            aria-live="polite"
            className="flex items-center justify-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" />
            {t("login.signingIn")}
          </output>
        ) : (
          <div className="flex flex-col gap-2">
            {SOCIAL_PROVIDER_BUTTONS.map(({ provider, labelKey, variant }) =>
              modes.socialProviders.includes(provider) ? (
                <Button
                  key={provider}
                  type="button"
                  variant={variant}
                  onClick={() => handleSocial(provider)}
                  className="w-full gap-2"
                >
                  {t(labelKey)}
                </Button>
              ) : null,
            )}
          </div>
        ) : (
          <p className="text-center text-sm text-muted-foreground">
            {t("login.failed")}
          </p>
        )}
      </div>
    </div>
  );
}
