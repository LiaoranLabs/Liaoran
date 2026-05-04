import { InboxLiaoranBar } from "@/components/inbox-liaoran-bar";
import { InboxEmptyState } from "@/components/inbox-empty-state";
import { TaskListPage } from "@/components/task-list-page";

export default function InboxPage() {
  return (
    <TaskListPage
      status="inbox"
      titleKey="inbox.title"
      subtitleKey="inbox.subtitle"
      emptyKey="inbox.empty"
      showCapture
      belowCapture={<InboxLiaoranBar />}
      emptyState={<InboxEmptyState />}
    />
  );
}
