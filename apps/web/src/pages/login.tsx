import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signIn, signUp } from "@/lib/auth";
import { getPostAuthDestination } from "@/lib/auth-redirect";
import { useI18n } from "@/lib/i18n";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

const LOCAL_DOMAIN = "local.liaoran.com";
const LOCAL_PASSWORD = "liaoran-local-auth";

interface AuthModes {
  emailAndPassword: boolean;
  socialProviders: string[];
}

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Which social provider's button the user clicked. Set the moment
  // the OAuth redirect kicks off so we can hide the other button
  // immediately — without this, both pills stay rendered while the
  // browser navigates away and one looks dead-but-still-clickable.
  const [activeSocial, setActiveSocial] = useState<
    "github" | "google" | null
  >(null);
  // Server-reported auth surface. The dev display-name form requires
  // emailAndPassword; the GitHub button requires "github" in
  // socialProviders. Both are gated server-side (auth-server.ts) so this
  // mirrors what the API will actually accept — works correctly even when
  // wrangler dev serves a prod-built apps/web bundle.
  const [modes, setModes] = useState<AuthModes | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth-modes", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AuthModes | null) => {
        if (!cancelled) setModes(data);
      })
      .catch(() => {
        if (!cancelled) setModes({ emailAndPassword: false, socialProviders: [] });
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  async function handleSocial(provider: "github" | "google") {
    setError("");
    setLoading(true);
    setActiveSocial(provider);
    const callbackURL = getPostAuthDestination(location.state);
    const result = await signIn.social({ provider, callbackURL });
    if (result.error) {
      setError(result.error.message ?? t("login.failed"));
      setLoading(false);
      setActiveSocial(null);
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
            className="mb-4 h-12 w-12"
          />
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("login.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("login.subtitle")}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400"
          >
            {error}
          </div>
        )}

        {modes === null ? (
          <div className="flex justify-center py-4 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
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
                  <Loader2 className="h-4 w-4 animate-spin" />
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
        ) : modes.socialProviders.length > 0 ? (
          <div className="flex flex-col gap-2">
            {modes.socialProviders.includes("github") &&
              (activeSocial === null || activeSocial === "github") && (
                <Button
                  type="button"
                  onClick={() => handleSocial("github")}
                  disabled={loading}
                  className="w-full gap-2"
                >
                  {activeSocial === "github" && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {t("login.continueWithGithub")}
                </Button>
              )}
            {modes.socialProviders.includes("google") &&
              (activeSocial === null || activeSocial === "google") && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleSocial("google")}
                  disabled={loading}
                  className="w-full gap-2"
                >
                  {activeSocial === "google" && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {t("login.continueWithGoogle")}
                </Button>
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
