import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

export function TodayPage() {
  const { t } = useI18n();
  // includeArchived so the toolbar's Status filter can opt archived tasks in;
  // the lockedScope.dueDateBefore narrows them back to today's date range.
  const { data: tasks = [], isLoading } = useTasks({ includeArchived: true });
  const { data: projects = [] } = useProjects();

  return (
    <FilteredTaskListView
      title={t("today.title")}
      tasks={tasks}
      isLoading={isLoading}
      projects={projects}
      lockedScope={{ dueDateBefore: "endOfToday" }}
      groupBy="overdueVsToday"
      emptyMessage={t("today.empty")}
    />
  );
}
