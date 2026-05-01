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

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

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

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#08090a] px-4">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="mb-8 flex flex-col items-center">
          <img
            src="/logo.svg"
            alt={t("login.logoAlt")}
            className="mb-4 h-12 w-12"
          />
          <h1 className="text-[24px] font-[510] tracking-[-0.29px] text-[#f7f8f8]">
            {t("login.title")}
          </h1>
          <p className="mt-1 text-[15px] text-[#8a8f98]">
            {t("login.subtitle")}
          </p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {error && (
            <div
              role="alert"
              className="rounded-[6px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-[13px] text-red-400"
            >
              {error}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Input
              id="username"
              type="text"
              placeholder={t("login.namePlaceholder")}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="name"
              autoFocus
              required
              className="rounded-[6px] border-[#1c1d1f] bg-[#141516] text-[#f7f8f8] placeholder:text-[#62666d] focus:border-[#7170ff]/50 focus:ring-[#7170ff]/20"
            />
          </div>
          <Button type="submit" disabled={loading || !username.trim()} className="mt-1 w-full">
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("login.signingIn")}
              </>
            ) : (
              t("login.continue")
            )}
          </Button>
        </form>
      </div>
    </div>
  );
}
