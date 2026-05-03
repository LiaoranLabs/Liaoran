import { Navigate, useParams } from "react-router";
import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { FILTERS_BY_KEY, type FilterKey } from "@/components/filters";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";

function isKnownFilter(key: string): key is FilterKey {
  return key in FILTERS_BY_KEY;
}

export function FilterDetailPage() {
  const { t } = useI18n();
  const { filterKey } = useParams<{ filterKey: string }>();
  const def =
    filterKey && isKnownFilter(filterKey) ? FILTERS_BY_KEY[filterKey] : null;
  // coach-review needs all statuses (so done/archived tasks the coach touched
  // are visible). Other built-in filters use the default open-status set.
  const includeArchived = def?.key === "coach-review";
  const { data: tasks = [], isLoading } = useTasks({ includeArchived });
  const { data: projects = [] } = useProjects();

  if (!def) {
    return <Navigate to="/filters" replace />;
  }

  return (
    <FilteredTaskListView
      title={t(def.labelKey)}
      backTo="/filters"
      tasks={tasks}
      isLoading={isLoading}
      projects={projects}
      lockedScope={{ builtInFilterKey: def.key }}
      defaults={def.key === "coach-review" ? { statuses: [] } : undefined}
    />
  );
}
