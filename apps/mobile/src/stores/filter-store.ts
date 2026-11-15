import { useEffect, useState } from "react";
import { ownerFilterForSpace } from "@liaoran/shared";
import { getSpaceSnapshot, subscribeSpace } from "./space-store";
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
type OwnerBucket = "calendar" | "lists";
const owners = new Map<string, Record<OwnerBucket, TaskFilters["owner"]>>();

function ownerScope(): string {
  const { userId, space } = getSpaceSnapshot();
  return JSON.stringify([userId, space?.kind, space?.id]);
}

function ownerPreferences(): Record<OwnerBucket, TaskFilters["owner"]> {
  const key = ownerScope();
  let preferences = owners.get(key);
  if (!preferences) {
    preferences = { calendar: "mine", lists: DEFAULT_TASK_FILTERS.owner };
    owners.set(key, preferences);
  }
  return preferences;
}

function validOwner(value: unknown, bucket: OwnerBucket): TaskFilters["owner"] {
  const owner = ownerFilterForSpace(
    value,
    getSpaceSnapshot().space?.kind === "organization",
  );
  if (owner === value) return owner;
  return bucket === "calendar" ? "mine" : DEFAULT_TASK_FILTERS.owner;
}
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

export function getFilters(key: string): TaskFilters {
  return {
    ...state,
    owner: ownerPreferences()[key === "calendar" ? "calendar" : "lists"],
    projectIds: getGlobalProjectIds(),
  };
}

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);

export function setFilters(key: string, next: FiltersUpdater): void {
  const prev = getFilters(key);
  const resolved = typeof next === "function" ? next(prev) : next;
  const { projectIds, owner, ...sharedPart } = resolved;
  state = { ...DEFAULT_SHARED_FILTERS, ...sharedPart };
  const bucket = key === "calendar" ? "calendar" : "lists";
  ownerPreferences()[bucket] = validOwner(owner, bucket);

  setGlobalProjectIds(projectIds);
  notify();
}

export function useFilters(
  key: string,
): [TaskFilters, (next: FiltersUpdater) => void] {
  const [value, setLocal] = useState<TaskFilters>(() => getFilters(key));
  const scope = ownerScope();

  useEffect(() => {
    setLocal(getFilters(key));
    const listener = () => setLocal(getFilters(key));
    listeners.add(listener);
    const unsubProject = subscribeGlobalProject(listener);
    const unsubSpace = subscribeSpace(listener);
    return () => {
      listeners.delete(listener);
      unsubProject();
      unsubSpace();
    };
  }, [key]);

  return [
    value,
    (next) => {
      if (ownerScope() === scope) setFilters(key, next);
    },
  ];
}
