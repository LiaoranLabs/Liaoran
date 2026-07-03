import {
  projectIdsToCreateProject,
  taskOrderScope,
  taskOrderScopeForFilters,
} from "@liaoran/shared";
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
