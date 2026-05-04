import { InboxLiaoranBar } from "@/components/inbox-liaoran-bar";
import { InboxEmptyState } from "@/components/inbox-empty-state";
import { InboxSampleBar } from "@/components/inbox-sample-bar";
import { TaskListPage } from "@/components/task-list-page";

export default function InboxPage() {
  return (
    <TaskListPage
      status="inbox"
      titleKey="inbox.title"
      subtitleKey="inbox.subtitle"
      emptyKey="inbox.empty"
      showCapture
      belowCapture={
        <div className="flex flex-col gap-2">
          <InboxLiaoranBar />
          <InboxSampleBar />
        </div>
      }
      emptyState={<InboxEmptyState />}
    />
  );
}
