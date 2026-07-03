import {
  FILTER_NONE_ID,
  taskOrderScope,
  type UserTaskFilterState,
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

export function userOrderFilters(filters: TaskFilters): UserTaskFilterState {
  return {
    search: filters.search,
    statuses: filters.statuses,
    priorities: filters.priorities,
    projectIds: filters.projectIds,
    builtInFilterKey: null,
    labelName: null,
    contextName: null,
    labels: filters.labels,
    contexts: filters.contexts,
  };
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
  const projectScope = singleProjectScope(filters);
  if (projectScope) return projectScope;
  if (!showStatusFilter) return taskOrderScope.status("inbox");
  const [status] = filters.statuses;
  if (filters.statuses.length === 1 && status) {
    return taskOrderScope.status(status);
  }
  return taskOrderScope.filterState(userOrderFilters(filters));
}
