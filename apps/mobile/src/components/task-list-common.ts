import {
  deleteLocalTask,
  projectIdsToCreateProject,
  taskOrderScope,
  taskOrderScopeForFilters,
  updateLocalTask,
  type Task,
} from "@liaoran/shared";
import { getScopedLocalFirstClient } from "../lib/local-first";
import { DEFAULT_OPEN_STATUSES, type TaskFilters } from "../lib/task-filters";

export function filtersForDefaultCheck(
  filters: TaskFilters,
  showStatusFilter: boolean,
): TaskFilters {
  return showStatusFilter
    ? filters
    : { ...filters, statuses: DEFAULT_OPEN_STATUSES };
}

export function filtersForMatching(
  filters: TaskFilters,
  showStatusFilter: boolean,
): TaskFilters {
  return showStatusFilter ? filters : { ...filters, statuses: [] };
}

export function taskOrderScopeForList(
  filters: TaskFilters,
  showStatusFilter: boolean,
): string {
  if (!showStatusFilter) {
    const projectId = projectIdsToCreateProject(filters.projectIds);
    return projectId
      ? taskOrderScope.projectList(projectId)
      : taskOrderScope.status("inbox");
  }

  return taskOrderScopeForFilters(filters.projectIds, filters.sectionIds);
}

export function taskSwipeHandlers(
  item: Task,
  queue: (id: string, run: () => void) => void,
) {
  const localFirstClient = getScopedLocalFirstClient();
  return {
    onComplete: () =>
      void updateLocalTask(localFirstClient, item.id, { status: "done" }),
    onUncomplete: () =>
      void updateLocalTask(localFirstClient, item.id, { status: "inbox" }),
    onArchive: () =>
      void updateLocalTask(localFirstClient, item.id, { status: "archived" }),
    onDelete: () =>
      queue(item.id, () => void deleteLocalTask(localFirstClient, item.id)),
  };
}
