import {
  OPEN_TASK_STATUSES,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@liaoran/shared";
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import type { TranslationKey } from "../locales";
import { normalizeTaskContexts } from "./normalize-task-contexts";

// Tri-state project filter:
//   undefined → all projects (no filter)
//   null      → tasks with no project (inbox-style)
//   string    → specific project id
export type ProjectFilterValue = string | null | undefined;
export type EnergyLevel = NonNullable<Task["energyLevel"]>;
export type TaskSortKey =
  | "default"
  | "dueDate"
  | "priority"
  | "energy"
  | "createdAt"
  | "title";

export interface TaskFilters {
  statuses: TaskStatus[];
  project: ProjectFilterValue;
  priorities: TaskPriority[];
  energyLevels: EnergyLevel[];
  contexts: string[];
  labels: string[];
  search: string;
  sort: TaskSortKey;
}

// Default filter explicitly lists the "open" statuses; an empty
// array means "no status filter at all" (matches everything including
// Done/Archived). Canonical list lives in @liaoran/shared so web and
// mobile can't drift.
export const DEFAULT_OPEN_STATUSES = OPEN_TASK_STATUSES;

export const DEFAULT_TASK_FILTERS: TaskFilters = {
  statuses: DEFAULT_OPEN_STATUSES,
  project: undefined,
  priorities: [],
  energyLevels: [],
  contexts: [],
  labels: [],
  search: "",
  sort: "default",
};

// GTD-flavored preset combinations. Each preset replaces the current
// status selection wholesale — one tap, no per-status fiddling.
export interface StatusPreset {
  id: string;
  label: string;
  labelKey: TranslationKey;
  statuses: TaskStatus[];
}

export const STATUS_PRESETS: StatusPreset[] = [
  {
    id: "current",
    label: "Open, Blocked, Reference",
    labelKey: "mobile.status.openBlockedReference",
    statuses: DEFAULT_OPEN_STATUSES,
  },
  {
    id: "open",
    label: "Open",
    labelKey: "mobile.status.open",
    statuses: ["inbox", "next", "in_progress", "someday"],
  },
  {
    id: "blocked",
    label: "Blocked",
    labelKey: "task.status.blocked",
    statuses: ["waiting", "blocked"],
  },
  {
    id: "reference",
    label: "Reference",
    labelKey: "task.status.reference",
    statuses: ["reference"],
  },
  {
    id: "done",
    label: "Done",
    labelKey: "task.status.done",
    statuses: ["done"],
  },
  {
    id: "archived",
    label: "Archived",
    labelKey: "task.status.archived",
    statuses: ["archived"],
  },
];

export interface PriorityOption {
  value: TaskPriority;
  label: string;
  labelKey: TranslationKey;
}

export const PRIORITY_OPTIONS: PriorityOption[] = [
  { value: "low", label: "Low", labelKey: "task.priority.low" },
  { value: "medium", label: "Medium", labelKey: "task.priority.medium" },
  { value: "high", label: "High", labelKey: "task.priority.high" },
  { value: "urgent", label: "Urgent", labelKey: "task.priority.urgent" },
];

export interface EnergyOption {
  value: EnergyLevel;
  label: string;
  labelKey: TranslationKey;
}

export const ENERGY_OPTIONS: EnergyOption[] = [
  { value: "low", label: "Low", labelKey: "task.energy.low" },
  { value: "medium", label: "Medium", labelKey: "task.energy.medium" },
  { value: "high", label: "High", labelKey: "task.energy.high" },
];

export interface SortOption {
  value: TaskSortKey;
  label: string;
  labelKey: TranslationKey;
}

export const SORT_OPTIONS: SortOption[] = [
  { value: "default", label: "Default", labelKey: "filters.statusDefault" },
  { value: "dueDate", label: "Due date", labelKey: "task.sort.due" },
  { value: "priority", label: "Priority", labelKey: "task.sort.priority" },
  { value: "energy", label: "Energy", labelKey: "task.sort.energy" },
  { value: "createdAt", label: "Created", labelKey: "task.sort.created" },
  { value: "title", label: "Title", labelKey: "task.sort.title" },
];

export function sameStatuses(a: TaskStatus[], b: TaskStatus[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((s) => setB.has(s));
}

export function findStatusPreset(
  statuses: TaskStatus[],
): StatusPreset | undefined {
  return STATUS_PRESETS.find((p) => sameStatuses(p.statuses, statuses));
}

export function matchesStatus(task: Task, statuses: TaskStatus[]): boolean {
  // Empty array = no status filter at all (matches every task,
  // including Done/Archived). Matches web's applyFilters convention.
  if (statuses.length === 0) return true;
  return statuses.includes(task.status);
}

export function matchesProject(
  task: Task,
  value: ProjectFilterValue,
): boolean {
  if (value === undefined) return true;
  if (value === null) return task.projectId == null;
  return task.projectId === value;
}

export function matchesPriority(
  task: Task,
  priorities: TaskPriority[],
): boolean {
  if (priorities.length === 0) return true;
  return task.priority != null && priorities.includes(task.priority);
}

export function matchesEnergy(
  task: Task,
  energyLevels: EnergyLevel[],
): boolean {
  if (energyLevels.length === 0) return true;
  return task.energyLevel != null && energyLevels.includes(task.energyLevel);
}

export function matchesContexts(task: Task, contexts: string[]): boolean {
  if (contexts.length === 0) return true;
  const taskContexts = new Set(
    normalizeTaskContexts(task.contexts).map((name) => name.toLowerCase()),
  );
  return contexts.some((name) => taskContexts.has(name.toLowerCase()));
}

export function matchesLabels(task: Task, labels: string[]): boolean {
  if (labels.length === 0) return true;
  const taskLabels = new Set(
    filterLabelsByKind(task.labels, "label").map((label) =>
      label.name.toLowerCase(),
    ),
  );
  return labels.some((name) => taskLabels.has(name.toLowerCase()));
}

export function matchesSearch(task: Task, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  if (task.title.toLowerCase().includes(needle)) return true;
  if (task.description?.toLowerCase().includes(needle)) return true;
  return false;
}

export function matchesAllFilters(task: Task, f: TaskFilters): boolean {
  return (
    matchesStatus(task, f.statuses) &&
    matchesProject(task, f.project) &&
    matchesPriority(task, f.priorities) &&
    matchesEnergy(task, f.energyLevels) &&
    matchesContexts(task, f.contexts) &&
    matchesLabels(task, f.labels) &&
    matchesSearch(task, f.search)
  );
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const ENERGY_RANK: Record<EnergyLevel, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function dateRank(value: Date | string | null | undefined): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
}

function compareNullableRank(a: number | undefined, b: number | undefined) {
  return (a ?? Number.POSITIVE_INFINITY) - (b ?? Number.POSITIVE_INFINITY);
}

export function sortTasks(tasks: readonly Task[], sort: TaskSortKey): Task[] {
  if (sort === "default") return [...tasks];
  return [...tasks].sort((a, b) => {
    switch (sort) {
      case "dueDate":
        return dateRank(a.dueDate) - dateRank(b.dueDate);
      case "priority":
        return compareNullableRank(
          a.priority ? PRIORITY_RANK[a.priority] : undefined,
          b.priority ? PRIORITY_RANK[b.priority] : undefined,
        );
      case "energy":
        return compareNullableRank(
          a.energyLevel ? ENERGY_RANK[a.energyLevel] : undefined,
          b.energyLevel ? ENERGY_RANK[b.energyLevel] : undefined,
        );
      case "createdAt":
        return dateRank(b.createdAt) - dateRank(a.createdAt);
      case "title":
        return a.title.localeCompare(b.title);
    }
  });
}

export function isDefaultFilters(f: TaskFilters): boolean {
  return (
    sameStatuses(f.statuses, DEFAULT_OPEN_STATUSES) &&
    f.project === undefined &&
    f.priorities.length === 0 &&
    f.energyLevels.length === 0 &&
    f.contexts.length === 0 &&
    f.labels.length === 0 &&
    f.search.length === 0 &&
    f.sort === "default"
  );
}
