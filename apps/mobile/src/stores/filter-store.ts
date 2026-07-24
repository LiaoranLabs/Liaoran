import { useEffect, useState } from "react";
import {
  DEFAULT_TASK_FILTERS,
  type TaskFilters,
} from "../lib/task-filters";
import {
  getGlobalProjectIds,
  setGlobalProjectIds,
  subscribeGlobalProject,
} from "./project-store";

// Shared slice for Tasks / Today / Calendar. `projectIds` still
// mirrors through project-store.ts so the tab FAB can infer a create
// prefill when exactly one project is selected.
type SharedFilters = Omit<TaskFilters, "projectIds">;

const DEFAULT_SHARED_FILTERS: SharedFilters = {
  statuses: DEFAULT_TASK_FILTERS.statuses,
  sectionIds: DEFAULT_TASK_FILTERS.sectionIds,
  priorities: DEFAULT_TASK_FILTERS.priorities,
  assigneeIds: DEFAULT_TASK_FILTERS.assigneeIds,
  energyLevels: DEFAULT_TASK_FILTERS.energyLevels,
  contexts: DEFAULT_TASK_FILTERS.contexts,
  labels: DEFAULT_TASK_FILTERS.labels,
  search: DEFAULT_TASK_FILTERS.search,
  sortKeys: DEFAULT_TASK_FILTERS.sortKeys,
};

let state: SharedFilters = DEFAULT_SHARED_FILTERS;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

// Reads merge the shared slice with the global project so callers see
// a normal TaskFilters shape and don't need to know the field is
// stored separately.
export function getFilters(_key: string): TaskFilters {
  return {
    ...DEFAULT_SHARED_FILTERS,
    ...state,
    projectIds: getGlobalProjectIds(),
  };
}

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);

export function setFilters(key: string, next: FiltersUpdater): void {
  const prev = getFilters(key);
  const resolved = typeof next === "function" ? next(prev) : next;
  const { projectIds, ...sharedPart } = resolved;
  state = { ...DEFAULT_SHARED_FILTERS, ...sharedPart };
  // Writes to projectIds flow into the global store so the same
  // project selections are shared across Tasks / Today / Calendar.
  setGlobalProjectIds(projectIds);
  notify();
}

/**
 * React hook that returns the shared task-tab filters and re-renders
 * the caller whenever any writer updates them. `key` is kept only for
 * route/backward compatibility; filters intentionally cross pages.
 * Setter accepts either a TaskFilters value or an updater function —
 * functional updaters always see the latest store value.
 */
export function useFilters(
  key: string,
): [TaskFilters, (next: FiltersUpdater) => void] {
  const [value, setLocal] = useState<TaskFilters>(() => getFilters(key));

  useEffect(() => {
    setLocal(getFilters(key));
    const listener = () => setLocal(getFilters(key));
    listeners.add(listener);
    const unsubProject = subscribeGlobalProject(listener);
    return () => {
      listeners.delete(listener);
      unsubProject();
    };
  }, [key]);

  return [value, (next) => setFilters(key, next)];
}
