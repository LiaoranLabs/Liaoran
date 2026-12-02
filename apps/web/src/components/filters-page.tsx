import { TaskStatus } from "@liaoran/shared";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { FilterChipRenamePopover } from "./filters/filter-chip-rename-popover";
import { FilteredTaskListShell } from "./filters/filtered-task-list-view";
import {
  taskFacetLabelsToChipOptions,
  useTaskFilterChipRows,
  type FilterChipEditTarget,
} from "./filters/task-filter-chip-rows";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useTaskQuery } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { taskOrderScopeForFilters } from "@/lib/task-order-scopes";

export function FiltersPage() {
  const { t } = useI18n();

  const filters = useTaskFilters({ pageKey: "filters", tasks: [] });
  const { showOnlyStatus } = filters;
  const [params, setParams] = useSearchParams();
  const statusParam = params.get("status");
  useEffect(() => {
    if (statusParam === null) return;
    const status = TaskStatus.safeParse(statusParam);
    if (status.success) showOnlyStatus(status.data);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("status");
        return next;
      },
      { replace: true },
    );
  }, [statusParam, showOnlyStatus, setParams]);

  const queryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      projectIds: filters.user.projectIds,
      owner: filters.user.owner,
      energyLevels: filters.user.energyLevels,
      labels: filters.user.labels,
      contexts: filters.user.contexts,
      includeArchived: true,
      includeFacets: false,
      sort: "due-desc" as const,
    }),
    [filters.user],
  );
  const taskQuery = useTaskQuery(queryInput);

  const facetQueryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      projectIds: filters.user.projectIds,
      owner: filters.user.owner,
      energyLevels: filters.user.energyLevels,
      includeArchived: true,
      includeFacets: true,
      sort: "due-desc" as const,
      limit: 0,
    }),
    [
      filters.user.search,
      filters.user.statuses,
      filters.user.priorities,
      filters.user.projectIds,
      filters.user.owner,
      filters.user.energyLevels,
    ],
  );
  const facetQuery = useTaskQuery(facetQueryInput);

  const controller = useMemo(
    () => ({ ...filters, filtered: taskQuery.data.tasks }),
    [filters, taskQuery.data.tasks],
  );

  const labels = useMemo(
    () => taskFacetLabelsToChipOptions(facetQuery.data.facets?.labels),
    [facetQuery.data.facets?.labels],
  );
  const contextLabels = useMemo(
    () => taskFacetLabelsToChipOptions(facetQuery.data.facets?.contexts),
    [facetQuery.data.facets?.contexts],
  );
  const [renameTarget, setRenameTarget] = useState<
    (FilterChipEditTarget & { anchor: HTMLElement }) | null
  >(null);

  const chipRows = useTaskFilterChipRows({
    filters,
    labels,
    contextLabels,
    onEdit: setRenameTarget,
  });

  return (
    <>
      <FilteredTaskListShell
        title={t("filters.title")}
        filters={controller}
        isLoading={taskQuery.isLoading}
        hiddenAxes={["label", "context"]}
        chipRows={chipRows}
        totalCount={taskQuery.data.total}
        orderScope={taskOrderScopeForFilters(filters.user.projectIds)}
      />
      {renameTarget && (
        <FilterChipRenamePopover
          target={renameTarget}
          filters={filters}
          onClose={() => setRenameTarget(null)}
        />
      )}
    </>
  );
}
