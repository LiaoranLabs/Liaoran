import { useMemo } from "react";
import { InboxClarifyBar } from "@/components/inbox-clarify-bar";
import { InboxEmptyState } from "@/components/inbox-empty-state";
import { InboxSampleBar } from "@/components/inbox-sample-bar";
import { TaskListPage } from "@/components/task-list-page";
import { useTasks } from "@/hooks/use-tasks";
import { isStaleCapture } from "@/lib/diagnostics";
import { useI18n } from "@/lib/i18n";

function StaleCapturesChip() {
  const { t } = useI18n();
  // Both this chip and TaskListPage subscribe to the same tasksCollection
  // singleton, so this does NOT trigger an extra network fetch — it just
  // runs the filter chain a second time over the same in-memory rows.
  const { data: tasks = [] } = useTasks({ status: "inbox" });
  const now = useMemo(() => new Date(), []);
  const count = tasks.filter((t) => isStaleCapture(t, now)).length;
  if (count === 0) return null;
  return (
    <span
      className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300"
    >
      {t("inbox.attention.staleCaptures").replace("{count}", String(count))}
    </span>
  );
}

export default function InboxPage() {
  return (
    <TaskListPage
      status="inbox"
      titleKey="inbox.title"
      subtitleKey="inbox.subtitle"
      emptyKey="inbox.empty"
      showCapture
      headerExtras={<StaleCapturesChip />}
      belowCapture={
        <div className="flex flex-col gap-2">
          <InboxClarifyBar />
          <InboxSampleBar />
        </div>
      }
      emptyState={<InboxEmptyState />}
    />
  );
}
