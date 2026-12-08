import {
  ownerFiltersForSpace,
  type TaskFilterState,
} from "@liaoran/shared";

const states = new Map<string, TaskFilterState>();
const listeners = new Map<string, Set<() => void>>();

function notify(key: string): void {
  listeners.get(key)?.forEach((fn) => fn());
}

export function getFilters(
  key: string,
  defaults: TaskFilterState,
): TaskFilterState {
  return states.get(key) ?? defaults;
}

type FiltersUpdater =
  TaskFilterState | ((prev: TaskFilterState) => TaskFilterState);

export function setFilters(
  key: string,
  defaults: TaskFilterState,
  next: FiltersUpdater,
): void {
  const prev = getFilters(key, defaults);
  const resolved = typeof next === "function" ? next(prev) : next;
  states.set(key, { ...resolved, owner: ownerFiltersForSpace(resolved.owner, true) });
  notify(key);
}

export function resetFilters(key: string): void {
  states.delete(key);
  notify(key);
}

export function subscribeFilters(key: string, fn: () => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) listeners.delete(key);
  };
}
