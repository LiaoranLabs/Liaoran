import type { Task } from "@liaoran/shared";
import type { TranslationKey } from "@/locales/schema";

export type FilterKey =
  | "high-priority"
  | "in-progress"
  | "blocked"
  | "no-date"
  | "to-review";

export interface FilterDef {
  key: FilterKey;
  labelKey: TranslationKey;
  match: (task: Task) => boolean;
}

function isOpen(task: Pick<Task, "status">): boolean {
  return task.status !== "done" && task.status !== "archived";
}

export function isAwaitingReviewTask(
  task: Pick<Task, "liaoranLastRunId" | "liaoranLastTouchedAt" | "liaoranReviewedAt">,
): boolean {
  if (!task.liaoranLastRunId) return false;
  if (!task.liaoranReviewedAt) return true;
  if (!task.liaoranLastTouchedAt) return false;
  return new Date(task.liaoranLastTouchedAt) > new Date(task.liaoranReviewedAt);
}

export const FILTERS: readonly FilterDef[] = [
  {
    key: "high-priority",
    labelKey: "filters.highPriority",
    match: (task) =>
      isOpen(task) && (task.priority === "urgent" || task.priority === "high"),
  },
  {
    key: "in-progress",
    labelKey: "filters.inProgress",
    match: (task) => task.status === "in_progress",
  },
  {
    key: "blocked",
    labelKey: "filters.blocked",
    match: (task) => task.status === "blocked",
  },
  {
    key: "no-date",
    labelKey: "filters.noDate",
    match: (task) => isOpen(task) && !task.dueDate,
  },
  {
    key: "to-review",
    labelKey: "filters.toReview",
    match: isAwaitingReviewTask,
  },
];

export const FILTERS_BY_KEY: Record<FilterKey, FilterDef> = Object.fromEntries(
  FILTERS.map((filter) => [filter.key, filter]),
) as Record<FilterKey, FilterDef>;

const KNOWN_FILTER_KEYS = new Set<FilterKey>(
  FILTERS.map((filter) => filter.key),
);

export function isKnownFilterKey(key: string): key is FilterKey {
  return KNOWN_FILTER_KEYS.has(key as FilterKey);
}
