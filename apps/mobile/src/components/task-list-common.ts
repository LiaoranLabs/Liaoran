import {
  deleteLocalTask,
  projectIdsToCreateProject,
  taskOrderScope,
  taskOrderScopeForFilters,
  updateLocalTask,
  type Task,
} from "@liaoran/shared";
import { localFirstClient } from "../lib/local-first";
import { DEFAULT_OPEN_STATUSES, type TaskFilters } from "../lib/task-filters";

// Shared filter/order-scope helpers for the flat task-list screens (Inbox and
// Tasks) so their filtering and — critically — the manual-order scope key stay
// identical (and match web).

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
  // Inbox surface: one status:inbox order, unless narrowed to one project.
  if (!showStatusFilter) {
    const projectId = projectIdsToCreateProject(filters.projectIds);
    return projectId
      ? taskOrderScope.projectList(projectId)
      : taskOrderScope.status("inbox");
  }
  // Filters surface (Tasks tab): share web's project/section/filters order; the
  // status axis never changes the scope.
  return taskOrderScopeForFilters(filters.projectIds, filters.sectionIds);
}

// The status-transition swipe callbacks shared by every task-list surface
// (Inbox/Tasks, Today, Calendar). Spread into <TaskRow>; the per-surface
// exit-animation flags stay inline since they differ by screen.
export function taskSwipeHandlers(
  item: Task,
  queue: (id: string, run: () => void) => void,
) {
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
