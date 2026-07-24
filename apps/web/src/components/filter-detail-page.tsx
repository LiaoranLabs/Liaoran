import { ArrowRight, Sparkles } from "lucide-react";
import { Link, Navigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { FilteredTaskListView } from "@/components/filters/filtered-task-list-view";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { taskOrderScope } from "@/lib/task-order-scopes";
import { FILTERS_BY_KEY, isKnownFilterKey } from "@/lib/task-filter-defs";

// to-review shows every status by default (done/archived tasks Liaoran
// touched must stay visible).
const ALL_STATUS_DEFAULTS = { statuses: [] };

export function FilterDetailPage() {
  const { t } = useI18n();
  const { filterKey } = useParams<{ filterKey: string }>();
  const def =
    filterKey && isKnownFilterKey(filterKey) ? FILTERS_BY_KEY[filterKey] : null;
  // to-review needs all statuses (so done/archived tasks Liaoran touched
  // are visible). Other built-in filters use the default open-status set.
  const includeArchived = def?.key === "to-review";
  const { data: tasks = [], isLoading } = useTasks({ includeArchived });

  if (!def) {
    return <Navigate to="/filters" replace />;
  }

  return (
    <FilteredTaskListView
      pageKey={`filter:${def.key}`}
      title={t(def.labelKey)}
      backTo="/filters"
      tasks={tasks}
      isLoading={isLoading}
      lockedScope={{ builtInFilterKey: def.key }}
      defaults={def.key === "to-review" ? ALL_STATUS_DEFAULTS : undefined}
      emptyMessage={
        def.key === "to-review" ? <AwaitingReviewEmptyState /> : undefined
      }
      taskSurface={def.key === "to-review" ? "to-review" : undefined}
      orderScope={taskOrderScope.filter(def.key)}
    />
  );
}

/**
 * Calm empty state for the to-review filter. Shown when the user
 * has reviewed everything Liaoran touched. Per /plan-design-review:
 * a one-line acknowledgement plus a primary CTA back to inbox so the
 * surface never reads as a dead page.
 */
export function AwaitingReviewEmptyState() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <Sparkles className="h-4 w-4 text-success-foreground" />
        <span>{t("filters.toReview.empty.title")}</span>
      </div>
      <Button render={<Link to="/inbox" />} size="sm" variant="outline">
        {t("filters.toReview.empty.cta")}
        <ArrowRight className="ml-1 h-3 w-3" />
      </Button>
    </div>
  );
}
