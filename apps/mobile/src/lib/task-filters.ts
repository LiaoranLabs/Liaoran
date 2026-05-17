import type { Task, TaskPriority, TaskStatus } from "@liaoran/shared";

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

export const DEFAULT_TASK_FILTERS: TaskFilters = {
  statuses: [],
  project: undefined,
  priorities: [],
  search: "",
};

// GTD-flavored preset combinations. Each preset replaces the current
// status selection wholesale — one tap, no per-status fiddling.
// "All open" is the empty array, matching matchesStatus()'s convention
// (empty = exclude Done & Archived).
export interface StatusPreset {
  id: string;
  label: string;
  statuses: TaskStatus[];
}

export const STATUS_PRESETS: StatusPreset[] = [
  { id: "all-open", label: "All open", statuses: [] },
  { id: "inbox", label: "Inbox", statuses: ["inbox"] },
  { id: "actionable", label: "Actionable", statuses: ["next", "in_progress"] },
  { id: "waiting", label: "Waiting", statuses: ["waiting", "blocked"] },
  { id: "someday", label: "Someday", statuses: ["someday", "reference"] },
  { id: "done", label: "Done", statuses: ["done"] },
];

export interface PriorityOption {
  value: TaskPriority;
  label: string;
  dotColor: string;
}

export const PRIORITY_OPTIONS: PriorityOption[] = [
  { value: "low", label: "Low", dotColor: "#8a8f98" },
  { value: "medium", label: "Medium", dotColor: "#fbbf24" },
  { value: "high", label: "High", dotColor: "#fb923c" },
  { value: "urgent", label: "Urgent", dotColor: "#ef4444" },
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
  // Empty = "all open" — exclude completed/archived to keep the default
  // view signal-rich. Users opt into Done/Archived by selecting them.
  if (statuses.length === 0) {
    return task.status !== "done" && task.status !== "archived";
  }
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
    f.statuses.length === 0 &&
    f.project === undefined &&
    f.priorities.length === 0 &&
    f.search.length === 0
  );
}

export function summarizeFilters(
  f: TaskFilters,
  projects: { id: string; name: string }[] | undefined,
): string {
  const parts: string[] = [];
  const preset = findStatusPreset(f.statuses);
  if (preset) {
    parts.push(`Status: ${preset.label}`);
  } else {
    parts.push(`Status: ${f.statuses.join(", ")}`);
  }
  if (f.project === undefined) {
    parts.push("Project: All");
  } else if (f.project === null) {
    parts.push("Project: None");
  } else {
    const name = projects?.find((p) => p.id === f.project)?.name ?? "Project";
    parts.push(`Project: ${name}`);
  }
  if (f.priorities.length > 0) {
    const labels = f.priorities
      .map(
        (p) => PRIORITY_OPTIONS.find((o) => o.value === p)?.label ?? p,
      )
      .join(", ");
    parts.push(`Priority: ${labels}`);
  }
  if (f.search.length > 0) {
    parts.push(`Search: "${f.search}"`);
  }
  return parts.join(" · ");
}
