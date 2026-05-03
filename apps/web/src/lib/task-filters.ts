import type { Task, TaskStatus } from "@liaoran/shared";
// FILTERS_BY_KEY and parseContexts originate in components/ today — moving them
// to lib/ is deferred to a follow-up to keep this PR scoped.
import { FILTERS_BY_KEY, type FilterKey } from "@/components/filters";
import { parseContexts } from "@/components/task-detail.helpers";

export type Priority = NonNullable<Task["priority"]>;

export type FilterAxis = "search" | "status" | "priority" | "project";

export interface LockedScope {
  builtInFilterKey?: FilterKey;
  labelName?: string;
  contextName?: string;
  projectId?: string;
  /**
   * "endOfToday" is resolved at filter-apply time against the supplied `now`,
   * so a tab left open across midnight rolls forward without a manual refresh.
   */
  dueDateBefore?: Date | "endOfToday";
}

export interface UserFilterState {
  search: string;
  statuses: TaskStatus[];
  priorities: Priority[];
  projectIds: string[]; // ids, or "none" for tasks with no project
  builtInFilterKey: FilterKey | null;
  labelName: string | null;
  contextName: string | null;
}

export const EMPTY_USER_FILTER_STATE: UserFilterState = {
  search: "",
  statuses: [],
  priorities: [],
  projectIds: [],
  builtInFilterKey: null,
  labelName: null,
  contextName: null,
};

export interface ApplyFiltersOptions {
  projectsById?: Map<string, { id: string; name: string }>;
}

function startOfDay(value: Date): Date {
  const d = new Date(value);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(value: Date): Date {
  const d = new Date(value);
  d.setHours(23, 59, 59, 999);
  return d;
}

function resolveDueDateBefore(
  before: LockedScope["dueDateBefore"],
  now: Date,
): Date | null {
  if (!before) return null;
  if (before === "endOfToday") return endOfDay(now);
  return before;
}

function matchesLockedScope(task: Task, scope: LockedScope, now: Date): boolean {
  if (scope.builtInFilterKey) {
    const def = FILTERS_BY_KEY[scope.builtInFilterKey];
    if (!def?.match(task)) return false;
  }
  if (scope.labelName) {
    const has = (task.labels ?? []).some((l) => l.name === scope.labelName);
    if (!has) return false;
  }
  if (scope.contextName) {
    const has = parseContexts(task.contexts).includes(scope.contextName);
    if (!has) return false;
  }
  if (scope.projectId && task.projectId !== scope.projectId) return false;
  const cutoff = resolveDueDateBefore(scope.dueDateBefore, now);
  if (cutoff) {
    if (!task.dueDate) return false;
    const due = task.dueDate instanceof Date ? task.dueDate : new Date(task.dueDate);
    if (due.getTime() > cutoff.getTime()) return false;
  }
  return true;
}

function matchesUserFilters(
  task: Task,
  user: Partial<UserFilterState>,
  options: ApplyFiltersOptions,
): boolean {
  if (user.statuses && user.statuses.length > 0 && !user.statuses.includes(task.status)) {
    return false;
  }
  if (user.priorities && user.priorities.length > 0) {
    if (!task.priority || !user.priorities.includes(task.priority)) return false;
  }
  if (user.projectIds && user.projectIds.length > 0) {
    const hasAny =
      (!!task.projectId && user.projectIds.includes(task.projectId)) ||
      (!task.projectId && user.projectIds.includes("none"));
    if (!hasAny) return false;
  }
  if (user.builtInFilterKey) {
    const def = FILTERS_BY_KEY[user.builtInFilterKey];
    if (!def?.match(task)) return false;
  }
  if (user.labelName) {
    const has = (task.labels ?? []).some((l) => l.name === user.labelName);
    if (!has) return false;
  }
  if (user.contextName) {
    const has = parseContexts(task.contexts).includes(user.contextName);
    if (!has) return false;
  }
  if (user.search && user.search.trim() !== "") {
    const q = user.search.trim().toLowerCase();
    const titleHit = task.title.toLowerCase().includes(q);
    const projectName = task.projectId
      ? options.projectsById?.get(task.projectId)?.name.toLowerCase() ?? null
      : null;
    const projectHit = projectName ? projectName.includes(q) : false;
    const contextHit = parseContexts(task.contexts).some((c) =>
      c.toLowerCase().includes(q),
    );
    const labelHit = (task.labels ?? []).some((l) =>
      l.name.toLowerCase().includes(q),
    );
    if (!titleHit && !projectHit && !contextHit && !labelHit) return false;
  }
  return true;
}

export function applyFilters(
  tasks: Task[],
  scope: LockedScope,
  user: Partial<UserFilterState>,
  now: Date,
  options: ApplyFiltersOptions = {},
): Task[] {
  return tasks.filter(
    (task) =>
      matchesLockedScope(task, scope, now) && matchesUserFilters(task, user, options),
  );
}

export interface OverdueVsTodayBuckets {
  overdue: Task[];
  today: Task[];
}

export function groupOverdueVsToday(
  tasks: Task[],
  now: Date,
): OverdueVsTodayBuckets {
  const startToday = startOfDay(now);
  const startTomorrow = new Date(startToday);
  startTomorrow.setDate(startToday.getDate() + 1);

  const overdue: Task[] = [];
  const today: Task[] = [];
  for (const task of tasks) {
    if (task.status === "done" || task.status === "archived") continue;
    if (!task.dueDate) continue;
    const due = task.dueDate instanceof Date ? task.dueDate : new Date(task.dueDate);
    if (due.getTime() < startToday.getTime()) overdue.push(task);
    else if (due.getTime() < startTomorrow.getTime()) today.push(task);
  }
  return { overdue, today };
}
