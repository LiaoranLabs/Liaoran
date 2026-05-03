import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

export function TodayPage() {
  const { t } = useI18n();
  const { data: tasks = [], isLoading } = useTasks();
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
