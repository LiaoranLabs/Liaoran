import { useMemo, useState } from "react";
import { LabelRenamePopover } from "./label-rename-popover";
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

  const queryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      projectIds: filters.user.projectIds,
      assigneeIds: filters.user.assigneeIds,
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

  // Keep label/context chip options independent from the current
  // label/context selection so slow task-result requests do not make
  // the option rows disappear or refetch on every chip toggle.
  const facetQueryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      projectIds: filters.user.projectIds,
      assigneeIds: filters.user.assigneeIds,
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
      filters.user.assigneeIds,
      filters.user.energyLevels,
    ],
  );
  const facetQuery = useTaskQuery(facetQueryInput);

  const controller = useMemo(
    () => ({ ...filters, filtered: taskQuery.data?.tasks ?? [] }),
    [filters, taskQuery.data?.tasks],
  );

  const labels = useMemo(
    () => taskFacetLabelsToChipOptions(facetQuery.data?.facets?.labels),
    [facetQuery.data?.facets?.labels],
  );
  const contextLabels = useMemo(
    () => taskFacetLabelsToChipOptions(facetQuery.data?.facets?.contexts),
    [facetQuery.data?.facets?.contexts],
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
        totalCount={taskQuery.data?.total}
        orderScope={taskOrderScopeForFilters(filters.user.projectIds)}
      />
      {renameTarget && (
        <LabelRenamePopover
          label={renameTarget}
          anchor={renameTarget.anchor}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={(oldName, newName) => {
            if (renameTarget.kind === "label") {
              if (filters.user.labels.includes(oldName)) {
                filters.setLabels(
                  filters.user.labels.map((label) =>
                    label === oldName ? newName : label,
                  ),
                );
              }
            }
            if (renameTarget.kind === "context") {
              if (filters.user.contexts.includes(oldName)) {
                filters.setContexts(
                  filters.user.contexts.map((context) =>
                    context === oldName ? newName : context,
                  ),
                );
              }
            }
          }}
          onDeleted={(name) => {
            if (renameTarget.kind === "label") {
              const nextLabels = filters.user.labels.filter((label) => label !== name);
              if (nextLabels.length !== filters.user.labels.length) {
                filters.setLabels(nextLabels);
              }
            }
            if (renameTarget.kind === "context") {
              const nextContexts = filters.user.contexts.filter(
                (context) => context !== name,
              );
              if (nextContexts.length !== filters.user.contexts.length) {
                filters.setContexts(nextContexts);
              }
            }
          }}
        >
          <span className="sr-only" />
        </LabelRenamePopover>
      )}
    </>
  );
}
