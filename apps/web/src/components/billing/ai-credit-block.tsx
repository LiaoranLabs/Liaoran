import { Wallet } from "lucide-react";
import { Link } from "react-router";
import { ButtonLink } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { useUiStore } from "@/stores/ui";

export function AiCreditBlock() {
  const { t } = useI18n();
  const closeTask = useUiStore((state) => state.closeTaskDetail);
  const closeTerminal = useUiStore((state) => state.closeAgentTerminal);

  return (
    <div
      role="alert"
      className="rounded-lg border border-danger-border bg-danger p-3 text-sm text-danger-foreground"
    >
      <p className="flex items-center gap-2 font-semibold">
        <Wallet className="size-4 shrink-0" aria-hidden="true" />
        {t("billing.creditBlock.title")}
      </p>
      <p className="mt-1 leading-6">{t("billing.limit.aiCredits")}</p>
      <ButtonLink
        render={<Link to="/settings/billing" />}
        size="sm"
        className="mt-3"
        onClick={() => {
          closeTerminal();
          closeTask();
        }}
      >
        {t("billing.creditBlock.action")}
      </ButtonLink>
    </div>
  );
}
