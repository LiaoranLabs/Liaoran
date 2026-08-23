import { Inbox } from "lucide-react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useI18n } from "@/lib/i18n";

export function InboxEmptyState() {
  const { t } = useI18n();

  return (
    <Empty className="border border-border bg-card/30 py-10">
      <EmptyHeader>
        <EmptyMedia
          variant="icon"
          className="h-11 w-11 rounded-full bg-primary/10 text-primary"
        >
          <Inbox className="h-5 w-5" />
        </EmptyMedia>
        <EmptyTitle>{t("inbox.empty.title")}</EmptyTitle>
        <EmptyDescription>{t("inbox.empty.description")}</EmptyDescription>
        <EmptyDescription className="text-xs">
          {t("inbox.empty.hint")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
