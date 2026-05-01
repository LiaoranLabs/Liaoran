import { Inbox } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function InboxEmptyState() {
  const { t } = useI18n();

  return (
    <div className="rounded-xl border border-dashed border-border bg-card/30 px-6 py-10 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Inbox className="h-5 w-5" />
      </div>
      <h2 className="mt-4 text-base font-semibold">{t("inbox.empty.title")}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
        {t("inbox.empty.description")}
      </p>
      <p className="mt-3 text-xs text-muted-foreground">{t("inbox.empty.hint")}</p>
    </div>
  );
}
