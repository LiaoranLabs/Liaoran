import { Hourglass } from "lucide-react";
import { useMemo } from "react";
import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { isStuckWaiting } from "@/lib/diagnostics";
import { useI18n } from "@/lib/i18n";
import { taskOrderScope } from "@/lib/task-order-scopes";

export function TodayPage() {
  const { t } = useI18n();
  // includeArchived so the toolbar's Status filter can opt archived tasks in;
  // the lockedScope.dueDateBefore narrows them back to today's date range.
  const { data: tasks = [], isLoading } = useTasks({ includeArchived: true });
  const { data: projects = [] } = useProjects();

  const now = useMemo(() => new Date(), []);
  const stuckCount = useMemo(
    () => tasks.filter((task) => isStuckWaiting(task, now)).length,
    [tasks, now],
  );
  const stuckStrip =
    stuckCount > 0 ? (
      <div className="mb-3 flex items-center gap-2 rounded-md border border-warning-border bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
        <Hourglass className="h-3.5 w-3.5 shrink-0" />
        <span>
          {t("today.attention.stuckWaiting").replace(
            "{count}",
            String(stuckCount),
          )}
        </span>
      </div>
    ) : null;

  return (
    <FilteredTaskListView
      title={t("today.title")}
      tasks={tasks}
      isLoading={isLoading}
      projects={projects}
      lockedScope={{ dueDateBefore: "endOfToday" }}
      groupBy="overdueVsToday"
      orderScope={taskOrderScope.today()}
      emptyMessage={t("today.empty")}
      beforeList={stuckStrip}
    />
  );
}
