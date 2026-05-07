import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signIn, signUp } from "@/lib/auth";
import { getPostAuthDestination } from "@/lib/auth-redirect";
import { useI18n } from "@/lib/i18n";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";

const LOCAL_DOMAIN = "local.liaoran.com";
const LOCAL_PASSWORD = "liaoran-local-auth";
// Vite injects DEV at build time (true under `vite dev`, false under
// `vite build`). Email+password sign-up is also gated server-side
// (auth-server.ts checks env.IS_DEV) — this just hides the form from
// the prod UI so users see GitHub as the only option instead of a
// control that always errors. Inline cast because tsconfig.app.json
// doesn't include vite/client in its types array.
const SHOW_DEV_LOGIN =
  (import.meta as { env?: { DEV?: boolean } }).env?.DEV ?? false;

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);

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

  async function handleGithub() {
    setError("");
    setOauthLoading(true);
    const callbackURL = getPostAuthDestination(location.state);
    const result = await signIn.social({ provider: "github", callbackURL });
    if (result.error) {
      setError(result.error.message ?? t("login.failed"));
      setOauthLoading(false);
    }
    // On success the browser navigates to GitHub — no further state.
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
            className="mb-4 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400"
          >
            {error}
          </div>
        )}

        <Button
          type="button"
          onClick={handleGithub}
          disabled={oauthLoading || loading}
          className="w-full gap-2"
        >
          {oauthLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("login.continueWithGithub")}
        </Button>

        {SHOW_DEV_LOGIN && (
          <>
            <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-wider text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              <span>{t("login.devModeHeader")}</span>
              <div className="h-px flex-1 bg-border" />
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
              <Input
                id="username"
                type="text"
                placeholder={t("login.namePlaceholder")}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="name"
                required
              />
              <Button
                type="submit"
                variant="outline"
                disabled={loading || oauthLoading || !username.trim()}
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
          </>
        )}
      </div>
    </div>
  );
}
