import {
  deleteLocalTask,
  projectIdsToCreateProject,
  taskOrderScope,
  taskOrderScopeForFilters,
  type Task,
  type TaskStatus,
} from "@liaoran/shared";
import { getScopedLocalFirstClient } from "../lib/local-first";
import { DEFAULT_OPEN_STATUSES, type TaskFilters } from "../lib/task-filters";

export const TASK_LIST_CONTENT_STYLE = {
  paddingBottom: 96,
  flexGrow: 1,
} as const;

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
  updateStatus: (taskId: string, status: TaskStatus) => Promise<boolean>,
) {
  const localFirstClient = getScopedLocalFirstClient();
  return {
    onComplete: () => updateStatus(item.id, "done"),
    onUncomplete: () => updateStatus(item.id, "inbox"),
    onArchive: () => updateStatus(item.id, "archived"),
    onDelete: () =>
      queue(item.id, () => void deleteLocalTask(localFirstClient, item.id)),
  };
}
