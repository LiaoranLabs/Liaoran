import {
  FILTER_NONE_ID,
  taskOrderScope,
  taskOrderScopeForFilters,
} from "@liaoran/shared";
import { DEFAULT_OPEN_STATUSES, type TaskFilters } from "../lib/task-filters";

// Shared filter/order-scope helpers for the task-list screens (grouped
// SectionList and flat FlatList) so their filtering and — critically — the
// manual-order scope key stay identical.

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

export function singleProjectScope(filters: TaskFilters): string | null {
  const [projectId] = filters.projectIds;
  if (
    filters.projectIds.length !== 1 ||
    projectId == null ||
    projectId === FILTER_NONE_ID
  ) {
    return null;
  }
  return taskOrderScope.projectList(projectId);
}

export function taskOrderScopeForList(
  filters: TaskFilters,
  showStatusFilter: boolean,
): string {
  // Inbox surface: one status:inbox order, unless narrowed to one project.
  if (!showStatusFilter) {
    return singleProjectScope(filters) ?? taskOrderScope.status("inbox");
  }
  // Filters surface (Tasks tab): share web's project/filters order; the status
  // axis never changes the scope.
  return taskOrderScopeForFilters(filters.projectIds);
}
