import { LIAORAN_APP_LINKS } from "@liaoran/shared";
import { useEffect } from "react";
import { AppleBrandIcon } from "@/components/community-brand-icons";
import { ButtonLink } from "@/components/ui/button";
import { inWeChat } from "@/lib/app-store-link";
import { useI18n } from "@/lib/i18n";

export default function DownloadPage() {
  const { t } = useI18n();

  useEffect(() => {
    if (!inWeChat) window.location.replace(LIAORAN_APP_LINKS.appStore);
  }, []);

  return (
    <main className="h-dvh overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center gap-6 px-6 py-6 text-center">
        <h1 className="text-balance text-2xl font-semibold text-foreground">
          {t("download.browser.title")}
        </h1>
        <p className="text-pretty text-base leading-7 text-muted-foreground">
          {t("download.browser.body")}
        </p>
        <ButtonLink
          href={LIAORAN_APP_LINKS.appStore}
          size="lg"
          className="h-auto min-h-9 max-w-full whitespace-normal py-2"
        >
          <AppleBrandIcon className="size-4" />
          {t("landing.hero.appStoreCta")}
        </ButtonLink>
      </div>
    </main>
  );
}
