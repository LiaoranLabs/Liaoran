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
    <Empty className="min-h-[clamp(290px,42vh,480px)] rounded-[20px] border border-solid border-hairline bg-card py-10 shadow-xs">
      <EmptyHeader className="max-w-lg gap-2.5">
        <EmptyMedia
          variant="icon"
          className="mb-3 size-17 rounded-full bg-warning text-accent-foreground"
        >
          <Inbox className="size-8" strokeWidth={1.7} />
        </EmptyMedia>
        <EmptyTitle className="text-[21px] leading-7 font-semibold tracking-normal">
          {t("inbox.empty.title")}
        </EmptyTitle>
        <EmptyDescription className="max-w-md text-[15px] leading-6.5">
          {t("inbox.empty.description")}
        </EmptyDescription>
        <EmptyDescription className="mt-1 text-[13px]">
          {t("inbox.empty.hint")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
