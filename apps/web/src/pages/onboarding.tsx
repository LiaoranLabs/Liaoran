import { ArrowRight, Inbox, SlidersHorizontal } from "lucide-react";
import { Link } from "react-router";
import { OnboardingFlow } from "@/components/onboarding-flow";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";

export default function OnboardingPage() {
  const { t } = useI18n();

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b border-border px-6 py-5">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-primary">
          {t("onboarding.kicker")}
        </p>
        <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em]">
              {t("onboarding.title")}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              {t("onboarding.subtitle")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/inbox">
                <Inbox className="h-4 w-4" />
                {t("onboarding.primaryCta")}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/filters">
                <SlidersHorizontal className="h-4 w-4" />
                {t("onboarding.secondaryCta")}
              </Link>
            </Button>
          </div>
        </div>
      </div>
      <div className="flex-1 px-6 py-5">
        <OnboardingFlow />
        <div className="mt-4 rounded-xl border border-border bg-background/70 p-4">
          <h2 className="text-sm font-medium">{t("onboarding.next.title")}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            {t("onboarding.next.description")}
          </p>
        </div>
      </div>
    </div>
  );
}
