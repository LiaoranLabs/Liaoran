import type { Task } from "@liaoran/shared";
import { Inbox } from "lucide-react-native";
import { TaskProjectListScreen } from "../../src/components/task-project-list-screen";
import { useI18n } from "../../src/lib/i18n";

const FILTER_KEY = "inbox";

function isInboxTask(task: Task): boolean {
  return task.status === "inbox";
}

export default function InboxTab() {
  const { t } = useI18n();

  return (
    <TaskProjectListScreen
      filterKey={FILTER_KEY}
      title={t("sidebar.inbox")}
      icon={Inbox}
      emptyTitle={t("inbox.empty.title")}
      emptyDescription={t("inbox.empty.description")}
      filteredEmptyTitle={t("mobile.filters.noMatches")}
      filteredEmptyDescription={t("mobile.filters.noMatchesDescription")}
      includeTask={isInboxTask}
      showStatusFilter={false}
    />
  );
}
