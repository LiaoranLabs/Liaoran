import type { Task } from "@liaoran/shared";
import { useMemo, useState } from "react";
import { LabelRenamePopover } from "./label-rename-popover";
import { FilteredTaskListShell } from "./filters/filtered-task-list-view";
import { useTaskFilterChipRows } from "./filters/task-filter-chip-rows";
import { useTaskFilters } from "@/hooks/use-task-filters";
import { useLabelTasks, useLabelsWithCounts } from "@/hooks/use-labels";
import { useProjects } from "@/hooks/use-projects";
import { useTasks } from "@/hooks/use-tasks";
import { useI18n } from "@/lib/i18n";
import { applyFilters } from "@/lib/task-filters";

export function FiltersPage() {
  const { t } = useI18n();

  // Server hides archived by default; fetch with includeArchived so the user's
  // status toolbar can opt them in client-side.
  const { data: allTasks = [], isLoading: tasksLoading } = useTasks({
    includeArchived: true,
  });
  const { data: labels = [] } = useLabelsWithCounts(undefined);
  const { data: contextLabels = [] } = useLabelsWithCounts(undefined, "context");
  const { data: projects = [] } = useProjects();

  const filters = useTaskFilters({
    tasks: allTasks,
    projects,
  });

  // Label/context chip selection swaps the task source. The hook's `filtered`
  // is computed against `allTasks`, so we re-apply user filters against the
  // chip-selected source and override `filtered` in the controller below.
  const { data: labelTasks = [] } = useLabelTasks(filters.user.labelName ?? null);
  const { data: contextTasks = [] } = useLabelTasks(filters.user.contextName ?? null);

  const [renameTarget, setRenameTarget] = useState<{
    name: string;
    kind: "label" | "context";
  } | null>(null);


  const projectsById = useMemo(() => {
    const m = new Map<string, { id: string; name: string }>();
    for (const p of projects) m.set(p.id, { id: p.id, name: p.name });
    return m;
  }, [projects]);

  const tasksForList: Task[] = filters.user.labelName
    ? labelTasks
    : filters.user.contextName
      ? contextTasks
      : allTasks;

  const filteredForList = useMemo(
    () => applyFilters(tasksForList, {}, filters.user, new Date(), { projectsById }),
    [tasksForList, filters.user, projectsById],
  );

  const controller = useMemo(
    () => ({ ...filters, filtered: filteredForList }),
    [filters, filteredForList],
  );

  const chipRows = useTaskFilterChipRows({
    tasks: allTasks,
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
        isLoading={tasksLoading}
        projects={projects}
        hiddenAxes={["label", "context"]}
        chipRows={chipRows}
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
