import { useEffect, useState } from "react";
import type { ProjectFilterSelection } from "../lib/task-filters";

// Global project filter — shared across Tasks / Today / Calendar so
// picking projects on one tab carries over to the others. The rest of
// the task filters are shared in filter-store.ts.
let current: ProjectFilterSelection = [];
const listeners = new Set<() => void>();

function sameProjects(
  a: ProjectFilterSelection,
  b: ProjectFilterSelection,
): boolean {
  if (a.length !== b.length) return false;
  return a.every((id) => b.includes(id));
}

export function getGlobalProjectIds(): ProjectFilterSelection {
  return current;
}

export function setGlobalProjectIds(value: ProjectFilterSelection): void {
  if (sameProjects(value, current)) return;
  current = value;
  listeners.forEach((fn) => fn());
}

/**
 * Subscribe to global project changes. Returns an unsubscribe.
 * filter-store.ts's `useFilters` calls this internally so any
 * subscriber to a tab's filters also re-renders when global project
 * selections change.
 */
export function subscribeGlobalProject(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useGlobalProjectIds(): ProjectFilterSelection {
  const [v, setV] = useState(current);
  useEffect(() => {
    return subscribeGlobalProject(() => setV(current));
  }, []);
  return v;
}
