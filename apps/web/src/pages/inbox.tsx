import { TaskListPage } from "@/components/task-list-page";

export default function InboxPage() {
  return <TaskListPage status="inbox" titleKey="inbox.title" emptyKey="inbox.empty" showCapture />;
}
