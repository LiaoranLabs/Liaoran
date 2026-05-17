import { useEffect, useState } from "react";
import type { ProjectFilterValue } from "../lib/task-filters";

// Global project filter — shared across Tasks / Today / Calendar so
// picking a project on one tab carries over to the others. Status,
// priority, and search still live per-tab in filter-store.ts.
let current: ProjectFilterValue = undefined;
// Identifier of whoever wrote the most recent project change. Each
// ProjectPager checks this against its own tab key to decide whether
// to drive an off-focus setPage — needed so the filter sheet (which
// presents as a formSheet over its origin tab and so leaves that tab
// unfocused) still propagates the new project to the underlying
// pager. Sibling tabs see a different setter and skip, preventing the
// cross-pager cascade that caused the original auto-cycling bug.
// Consumed (set to null) on read so a pager only fires once per
// change instead of every subsequent render.
let lastSetter: string | null = null;
const listeners = new Set<() => void>();

export function getGlobalProject(): ProjectFilterValue {
  return current;
}

export function setGlobalProject(
  value: ProjectFilterValue,
  setter: string | null = null,
): void {
  if (value === current) return;
  current = value;
  lastSetter = setter;
  listeners.forEach((fn) => fn());
}

/**
 * If the latest project change was written by `expected`, claim it
 * (returns true and clears the marker so subsequent calls don't
 * re-fire). Otherwise returns false without mutating anything.
 */
export function consumeLastSetter(expected: string): boolean {
  if (lastSetter !== expected) return false;
  lastSetter = null;
  return true;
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
