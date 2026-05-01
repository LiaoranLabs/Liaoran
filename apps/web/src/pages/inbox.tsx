import { InboxCoachBar } from "@/components/inbox-coach-bar";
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
      belowCapture={<InboxCoachBar />}
      emptyState={<InboxEmptyState />}
    />
  );
}
