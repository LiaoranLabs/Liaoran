import { TaskListPage } from "@/components/task-list-page";

export default function WaitingPage() {
  return <TaskListPage status="waiting" titleKey="waiting.title" emptyKey="waiting.empty" />;
}
