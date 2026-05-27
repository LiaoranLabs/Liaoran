import {
  OPEN_TASK_STATUSES,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@liaoran/shared";
import type { TranslationKey } from "../locales";

// Tri-state project filter:
//   undefined → all projects (no filter)
//   null      → tasks with no project (inbox-style)
//   string    → specific project id
export type ProjectFilterValue = string | null | undefined;

export interface TaskFilters {
  statuses: TaskStatus[];
  project: ProjectFilterValue;
  priorities: TaskPriority[];
  search: string;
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
  search: "",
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
    matchesSearch(task, f.search)
  );
}

export function isDefaultFilters(f: TaskFilters): boolean {
  return (
    sameStatuses(f.statuses, DEFAULT_OPEN_STATUSES) &&
    f.project === undefined &&
    f.priorities.length === 0 &&
    f.search.length === 0
  );
}
