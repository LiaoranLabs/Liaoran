import { useCallback } from "react";
import type { ProjectFilterValue } from "./task-filters";
import { setFilters } from "../stores/filter-store";

/**
 * Returns a stable setter the FilterableListHeader's project carousel
 * calls when a swipe settles on a different snap page. Lives in the
 * filter store so the change persists across tab navigations and is
 * picked up by the list's filter pipeline immediately.
 */
export function useProjectCycle(filterKey: string) {
  return useCallback(
    (value: ProjectFilterValue) => {
      setFilters(filterKey, (prev) => {
        if (prev.project === value) return prev;
        return { ...prev, project: value };
      });
    },
    [filterKey],
  );
}
