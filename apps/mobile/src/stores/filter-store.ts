import { useEffect, useState } from "react";
import {
  DEFAULT_TASK_FILTERS,
  type TaskFilters,
} from "../lib/task-filters";
import {
  getGlobalProject,
  setGlobalProject,
  subscribeGlobalProject,
} from "./project-store";

// Per-tab slice — everything except `project`, which lives globally
// in project-store.ts so it's shared across Tasks / Today / Calendar.
type TabFilters = Omit<TaskFilters, "project">;

const DEFAULT_TAB_FILTERS: TabFilters = {
  statuses: DEFAULT_TASK_FILTERS.statuses,
  priorities: DEFAULT_TASK_FILTERS.priorities,
  energyLevels: DEFAULT_TASK_FILTERS.energyLevels,
  contexts: DEFAULT_TASK_FILTERS.contexts,
  labels: DEFAULT_TASK_FILTERS.labels,
  search: DEFAULT_TASK_FILTERS.search,
  sort: DEFAULT_TASK_FILTERS.sort,
};

const state = new Map<string, TabFilters>();
const listeners = new Map<string, Set<() => void>>();

function notify(key: string) {
  listeners.get(key)?.forEach((fn) => fn());
}

function ensureBucket(key: string): Set<() => void> {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  return set;
}

// Reads merge the per-tab slice with the global project so callers see
// a normal TaskFilters shape and don't need to know the field is
// stored separately.
export function getFilters(key: string): TaskFilters {
  const tab = { ...DEFAULT_TAB_FILTERS, ...(state.get(key) ?? {}) };
  return { ...tab, project: getGlobalProject() };
}

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);

export function setFilters(key: string, next: FiltersUpdater): void {
  const prev = getFilters(key);
  const resolved = typeof next === "function" ? next(prev) : next;
  const { project, ...tabPart } = resolved;
  state.set(key, tabPart);
  // Writes to project flow into the global store so the same project
  // select is shared across Tasks / Today / Calendar.
  setGlobalProject(project);
  notify(key);
}

/**
 * React hook that returns the current filter for `key` and re-renders
 * the caller whenever any writer (including a sheet route) updates it.
 * Setter accepts either a TaskFilters value or an updater function —
 * functional updaters always see the latest store value.
 *
 * Also re-renders on global project changes so picking a project on
 * Tasks immediately reflects on Today/Calendar's headers and lists.
 */
export function useFilters(
  key: string,
): [TaskFilters, (next: FiltersUpdater) => void] {
  const [value, setLocal] = useState<TaskFilters>(() => getFilters(key));

  useEffect(() => {
    setLocal(getFilters(key));
    const bucket = ensureBucket(key);
    const listener = () => setLocal(getFilters(key));
    bucket.add(listener);
    const unsubProject = subscribeGlobalProject(listener);
    return () => {
      bucket.delete(listener);
      unsubProject();
    };
  }, [key]);

  return [value, (next) => setFilters(key, next)];
}
