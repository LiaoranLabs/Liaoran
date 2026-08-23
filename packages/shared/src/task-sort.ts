import type { TranslationKey } from "./locales/index";

export type TaskSortKey =
  | "priority"
  | "due"
  | "status"
  | "energy"
  | "updated"
  | "created"
  | "title";

export const TASK_SORT_OPTIONS: Array<{
  key: TaskSortKey;
  labelKey: TranslationKey;
}> = [
  { key: "priority", labelKey: "task.sort.priority" },
  { key: "due", labelKey: "task.sort.due" },
  { key: "status", labelKey: "task.sort.status" },
  { key: "energy", labelKey: "task.sort.energy" },
  { key: "updated", labelKey: "task.sort.updated" },
  { key: "created", labelKey: "task.sort.created" },
  { key: "title", labelKey: "task.sort.title" },
];

// Structural (not Pick<Task,...>) so raw DB rows sort too: status/
// priority/energy widen to string (the rank lookups treat unknown
// values as unranked) and date fields accept the ISO strings
// timeValue() already parses.
type TaskSortFields = {
  id: string;
  title: string;
  status: string;
  priority?: string | null;
  energyLevel?: string | null;
  dueDate?: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

const PRIORITY_RANK: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const ENERGY_RANK: Record<string, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const STATUS_RANK: Record<string, number> = {
  inbox: 0,
  next: 1,
  in_progress: 2,
  waiting: 3,
  blocked: 4,
  someday: 5,
  reference: 6,
  done: 7,
  archived: 8,
};

function timeValue(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

function compareRank(
  a: string | null | undefined,
  b: string | null | undefined,
  rank: Record<string, number>,
): number {
  const aRank = (a ? rank[a] : undefined) ?? Number.POSITIVE_INFINITY;
  const bRank = (b ? rank[b] : undefined) ?? Number.POSITIVE_INFINITY;
  return aRank - bRank;
}

function compareDue(a: TaskSortFields, b: TaskSortFields): number {
  const aDue = timeValue(a.dueDate);
  const bDue = timeValue(b.dueDate);
  return (aDue ?? Number.POSITIVE_INFINITY) - (bDue ?? Number.POSITIVE_INFINITY);
}

function compareDescTime(
  a: Date | string | null | undefined,
  b: Date | string | null | undefined,
): number {
  return (
    (timeValue(b) ?? Number.NEGATIVE_INFINITY) -
    (timeValue(a) ?? Number.NEGATIVE_INFINITY)
  );
}

function compareTitle(a: TaskSortFields, b: TaskSortFields): number {
  return a.title.localeCompare(b.title, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function compareByKey(
  key: TaskSortKey,
  a: TaskSortFields,
  b: TaskSortFields,
): number {
  switch (key) {
    case "priority":
      return compareRank(a.priority, b.priority, PRIORITY_RANK);
    case "due":
      return compareDue(a, b);
    case "status":
      return compareRank(a.status, b.status, STATUS_RANK);
    case "energy":
      return compareRank(a.energyLevel, b.energyLevel, ENERGY_RANK);
    case "updated":
      return compareDescTime(a.updatedAt, b.updatedAt);
    case "created":
      return compareDescTime(a.createdAt, b.createdAt);
    case "title":
      return compareTitle(a, b);
  }
}

export function hasTaskSort(keys: readonly TaskSortKey[] | undefined): boolean {
  return (keys?.length ?? 0) > 0;
}

export function sortTasksByKeys<T extends TaskSortFields>(
  tasks: readonly T[],
  keys: readonly TaskSortKey[] | undefined,
): T[] {
  const activeKeys = keys ?? [];
  if (activeKeys.length === 0) return [...tasks];
  return [...tasks].sort((a, b) => {
    for (const key of activeKeys) {
      const result = compareByKey(key, a, b);
      if (result !== 0) return result;
    }
    return compareTitle(a, b) || a.id.localeCompare(b.id);
  });
}
