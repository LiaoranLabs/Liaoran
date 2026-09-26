import { useEffect, useState } from "react";
import { DEFAULT_TASK_FILTERS, type TaskFilters } from "../lib/task-filters";
import {
  getGlobalProjectIds,
  setGlobalProjectIds,
  subscribeGlobalProject,
} from "./project-store";

type SharedFilters = Omit<TaskFilters, "projectIds" | "owner">;

const DEFAULT_SHARED_FILTERS: SharedFilters = {
  statuses: DEFAULT_TASK_FILTERS.statuses,
  sectionIds: DEFAULT_TASK_FILTERS.sectionIds,
  priorities: DEFAULT_TASK_FILTERS.priorities,
  energyLevels: DEFAULT_TASK_FILTERS.energyLevels,
  contexts: DEFAULT_TASK_FILTERS.contexts,
  labels: DEFAULT_TASK_FILTERS.labels,
  search: DEFAULT_TASK_FILTERS.search,
  sortKeys: DEFAULT_TASK_FILTERS.sortKeys,
};

let state: SharedFilters = DEFAULT_SHARED_FILTERS;
// Calendar starts with Me and keeps its owner selection separate from other lists.
const owners: Record<"calendar" | "lists", TaskFilters["owner"]> = {
  calendar: "mine",
  lists: DEFAULT_TASK_FILTERS.owner,
};
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

export function getFilters(key: string): TaskFilters {
  return {
    ...DEFAULT_SHARED_FILTERS,
    ...state,
    owner: owners[key === "calendar" ? "calendar" : "lists"],
    projectIds: getGlobalProjectIds(),
  };
}

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);

export function setFilters(key: string, next: FiltersUpdater): void {
  const prev = getFilters(key);
  const resolved = typeof next === "function" ? next(prev) : next;
  const { projectIds, owner, ...sharedPart } = resolved;
  state = { ...DEFAULT_SHARED_FILTERS, ...sharedPart };
  owners[key === "calendar" ? "calendar" : "lists"] = owner;

  setGlobalProjectIds(projectIds);
  notify();
}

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
