import { useEffect, useState } from "react";
import {
  DEFAULT_TASK_FILTERS,
  type TaskFilters,
} from "../lib/task-filters";

// Each tab (tasks / today / calendar) keeps its own filter slice so a
// status preset selected in one tab doesn't bleed into another. The
// filter route writes by key; the tab subscribes by key.
const state = new Map<string, TaskFilters>();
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

export function getFilters(key: string): TaskFilters {
  return state.get(key) ?? DEFAULT_TASK_FILTERS;
}

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);

export function setFilters(key: string, next: FiltersUpdater): void {
  const resolved =
    typeof next === "function" ? next(getFilters(key)) : next;
  state.set(key, resolved);
  notify(key);
}

/**
 * React hook that returns the current filter for `key` and re-renders
 * the caller whenever any writer (including a sheet route) updates it.
 * Setter accepts either a TaskFilters value or an updater function —
 * functional updaters always see the latest store value.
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
    return () => {
      bucket.delete(listener);
    };
  }, [key]);

  return [value, (next) => setFilters(key, next)];
}
