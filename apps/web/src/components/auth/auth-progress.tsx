import { LogoMark } from "@/components/logo-mark";
import { useI18n } from "@/lib/i18n";
import { Loader2 } from "lucide-react";

export function AuthProgress() {
  const { t } = useI18n();

  return (
    <div className="flex min-h-svh items-center justify-center bg-background px-6 py-12">
      <div
        role="status"
        aria-live="polite"
        className="flex w-full max-w-sm flex-col items-center text-center"
      >
        <LogoMark label={t("login.logoAlt")} className="mb-6 size-14" />
        <Loader2
          aria-hidden="true"
          className="mb-4 size-6 animate-spin text-primary motion-reduce:animate-none"
        />
        <h1 className="text-xl font-semibold text-foreground">
          {t("login.signingIn")}
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {t("login.redirectingToProvider")}
        </p>
      </div>
    </div>
  );
}
