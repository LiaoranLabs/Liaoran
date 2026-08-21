import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { taskOrderScope } from "@/lib/task-order-scopes";

export function TodayPage() {
  const { t } = useI18n();
  // includeArchived so the toolbar's Status filter can opt archived tasks in;
  // the lockedScope.dueDateBefore narrows them back to today's date range.
  const { data: tasks = [], isLoading } = useTasks({ includeArchived: true });

  return (
    <FilteredTaskListView
      pageKey="today"
      title={t("today.title")}
      tasks={tasks}
      isLoading={isLoading}
      lockedScope={{ dueDateBefore: "endOfToday" }}
      groupBy="overdueVsToday"
      orderScope={taskOrderScope.today()}
      emptyMessage={t("today.empty")}
    />
  );
}
