import type { TaskFilterState } from "@liaoran/shared";

// Mirrors apps/mobile/src/stores/filter-store.ts — same state shape,
// same get/set/subscribe surface — with one deliberate difference per
// product decision: web pages filter independently, so state is keyed
// per page instead of shared globally. In-memory only (no URL, no
// persistence), matching mobile.

const states = new Map<string, TaskFilterState>();
const listeners = new Map<string, Set<() => void>>();

function notify(key: string): void {
  listeners.get(key)?.forEach((fn) => fn());
}

/** Returns the page's state, or the caller's defaults object (by
 * reference — callers must pass a stable object so snapshots stay
 * referentially equal while the page is untouched). */
export function getFilters(
  key: string,
  defaults: TaskFilterState,
): TaskFilterState {
  return states.get(key) ?? defaults;
}

type FiltersUpdater =
  | TaskFilterState
  | ((prev: TaskFilterState) => TaskFilterState);

export function setFilters(
  key: string,
  defaults: TaskFilterState,
  next: FiltersUpdater,
): void {
  const prev = getFilters(key, defaults);
  const resolved = typeof next === "function" ? next(prev) : next;
  states.set(key, resolved);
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
