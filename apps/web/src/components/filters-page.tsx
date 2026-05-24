import { useMemo, useState } from "react";
import { LabelRenamePopover } from "./label-rename-popover";
import { FilteredTaskListShell } from "./filters/filtered-task-list-view";
import {
  taskFacetBuiltInCounts,
  taskFacetLabelsToChipOptions,
  useTaskFilterChipRows,
} from "./filters/task-filter-chip-rows";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useProjects } from "@/hooks/use-projects";
import { useTaskQuery } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { taskOrderScope } from "@/lib/task-order-scopes";

export function FiltersPage() {
  const { t } = useI18n();
  const { data: projects = [] } = useProjects();

  const filters = useTaskFilters({
    tasks: [],
    projects,
  });

  const queryInput = useMemo(
    () => ({
      search: filters.user.search || undefined,
      statuses: filters.user.statuses,
      priorities: filters.user.priorities,
      projectIds: filters.user.projectIds,
      builtInFilterKey: filters.user.builtInFilterKey,
      labelName: filters.user.labelName,
      contextName: filters.user.contextName,
      labels: filters.user.labels,
      contexts: filters.user.contexts,
      includeArchived: true,
      includeFacets: true,
      sort: "due-desc" as const,
    }),
    [filters.user],
  );
  const taskQuery = useTaskQuery(queryInput);

  const controller = useMemo(
    () => ({ ...filters, filtered: taskQuery.data?.tasks ?? [] }),
    [filters, taskQuery.data?.tasks],
  );

  const labels = useMemo(
    () => taskFacetLabelsToChipOptions(taskQuery.data?.facets?.labels),
    [taskQuery.data?.facets?.labels],
  );
  const contextLabels = useMemo(
    () => taskFacetLabelsToChipOptions(taskQuery.data?.facets?.contexts),
    [taskQuery.data?.facets?.contexts],
  );
  const builtInCounts = useMemo(
    () => taskFacetBuiltInCounts(taskQuery.data?.facets),
    [taskQuery.data?.facets],
  );

  const [renameTarget, setRenameTarget] = useState<{
    name: string;
    kind: "label" | "context";
  } | null>(null);

  const chipRows = useTaskFilterChipRows({
    filters,
    labels,
    contextLabels,
    builtInCounts,
    onEdit: setRenameTarget,
  });

  return (
    <>
      <FilteredTaskListShell
        title={t("filters.title")}
        filters={controller}
        isLoading={taskQuery.isLoading}
        projects={projects}
        hiddenAxes={["label", "context"]}
        chipRows={chipRows}
        totalCount={taskQuery.data?.total}
        orderScope={taskOrderScope.filterState(filters.user)}
      />
      {renameTarget && (
        <LabelRenamePopover
          label={renameTarget}
          open={true}
          onOpenChange={(open) => {
            if (!open) setRenameTarget(null);
          }}
          onRenamed={(oldName, newName) => {
            if (renameTarget.kind === "label" && filters.user.labelName === oldName) {
              filters.setLabelName(newName);
            }
            if (renameTarget.kind === "context" && filters.user.contextName === oldName) {
              filters.setContextName(newName);
            }
          }}
          onDeleted={(name) => {
            if (renameTarget.kind === "label" && filters.user.labelName === name) {
              filters.setLabelName(null);
            }
            if (renameTarget.kind === "context" && filters.user.contextName === name) {
              filters.setContextName(null);
            }
          }}
        >
          <span className="sr-only" />
        </LabelRenamePopover>
      )}
    </>
  );
}
