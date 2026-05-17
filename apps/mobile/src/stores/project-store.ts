import { useEffect, useState } from "react";
import type { ProjectFilterValue } from "../lib/task-filters";

// Global project filter — shared across Tasks / Today / Calendar so
// picking a project on one tab carries over to the others. Status,
// priority, and search still live per-tab in filter-store.ts.
let current: ProjectFilterValue = undefined;
const listeners = new Set<() => void>();

export function getGlobalProject(): ProjectFilterValue {
  return current;
}

export function setGlobalProject(value: ProjectFilterValue): void {
  if (value === current) return;
  current = value;
  listeners.forEach((fn) => fn());
}

/**
 * Subscribe to global project changes. Returns an unsubscribe.
 * filter-store.ts's `useFilters` calls this internally so any
 * subscriber to a tab's filters also re-renders when the global
 * project changes.
 */
export function subscribeGlobalProject(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useGlobalProject(): ProjectFilterValue {
  const [v, setV] = useState(current);
  useEffect(() => {
    return subscribeGlobalProject(() => setV(current));
  }, []);
  return v;
}
