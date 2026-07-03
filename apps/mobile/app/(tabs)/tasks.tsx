import { taskOrderScope } from "@liaoran/shared";
import { ListTodo } from "lucide-react-native";
import { TaskFlatList } from "../../src/components/task-flat-list";
import { useI18n } from "../../src/lib/i18n";

const FILTER_KEY = "tasks";

export default function Tasks() {
  const { t } = useI18n();

  return (
    <TaskFlatList
      filterKey={FILTER_KEY}
      title={t("filters.section.tasks")}
      icon={ListTodo}
      emptyTitle={t("mobile.filters.noTasks")}
      emptyDescription={t("mobile.filters.noTasksDescription")}
      filteredEmptyTitle={t("mobile.filters.noMatches")}
      filteredEmptyDescription={t("mobile.filters.noMatchesDescription")}
      orderScope={taskOrderScope.filterState()}
    />
  );
}
