import { ArrowRight, Sparkles } from "lucide-react";
import { Link, Navigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { FILTERS_BY_KEY, isKnownFilterKey } from "@/lib/task-filter-defs";

export function FilterDetailPage() {
  const { t } = useI18n();
  const { filterKey } = useParams<{ filterKey: string }>();
  const def =
    filterKey && isKnownFilterKey(filterKey) ? FILTERS_BY_KEY[filterKey] : null;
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
      emptyMessage={
        def.key === "coach-review" ? <CoachReviewEmptyState /> : undefined
      }
      taskSurface={def.key === "coach-review" ? "coach-review" : undefined}
    />
  );
}

/**
 * Calm empty state for the coach-review filter. Shown when the user
 * has reviewed everything the Coach touched. Per /plan-design-review:
 * a one-line acknowledgement plus a primary CTA back to inbox so the
 * surface never reads as a dead page.
 */
export function CoachReviewEmptyState() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <Sparkles className="h-4 w-4 text-emerald-400" />
        <span>{t("filters.coachReview.empty.title")}</span>
      </div>
      <Button asChild size="sm" variant="outline">
        <Link to="/inbox">
          {t("filters.coachReview.empty.cta")}
          <ArrowRight className="ml-1 h-3 w-3" />
        </Link>
      </Button>
    </div>
  );
}
