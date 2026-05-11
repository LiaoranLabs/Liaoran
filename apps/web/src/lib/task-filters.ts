import type { Task, TaskStatus } from "@liaoran/shared";
import {
  FILTERS_BY_KEY,
  isAwaitingReviewTask,
  isKnownFilterKey,
  type FilterKey,
} from "@/lib/task-filter-defs";
import { parseContexts } from "@/lib/task-contexts";

export type Priority = NonNullable<Task["priority"]>;

export type FilterAxis =
  | "search"
  | "status"
  | "priority"
  | "project"
  | "label"
  | "context";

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
  /** Single-label scope used by FiltersPage chip rows. */
  labelName: string | null;
  /** Single-context scope used by FiltersPage chip rows. */
  contextName: string | null;
  /** Multi-select labels filter exposed via the toolbar (project page, etc.). */
  labels: string[];
  /** Multi-select contexts filter exposed via the toolbar. */
  contexts: string[];
}

export const EMPTY_USER_FILTER_STATE: UserFilterState = {
  search: "",
  statuses: [],
  priorities: [],
  projectIds: [],
  builtInFilterKey: null,
  labelName: null,
  contextName: null,
  labels: [],
  contexts: [],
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
  if (user.labels && user.labels.length > 0) {
    const taskLabels = (task.labels ?? []).map((l) => l.name);
    const hasAny = user.labels.some((name) => taskLabels.includes(name));
    if (!hasAny) return false;
  }
  if (user.contexts && user.contexts.length > 0) {
    const taskContexts = parseContexts(task.contexts);
    const hasAny = user.contexts.some((name) => taskContexts.includes(name));
    if (!hasAny) return false;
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
  return tasks.filter((task) => {
    // Scope is structural (project membership, locked label/context,
    // due-before cutoff) and must always apply. Filters are
    // user-driven and are bypassed for awaiting-review rows so an
    // unviewed agent update never gets hidden by the chip rows.
    if (!matchesLockedScope(task, scope, now)) return false;
    if (isAwaitingReviewTask(task)) return true;
    return matchesUserFilters(task, user, options);
  });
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

// ---------------------------------------------------------------------------
// URL serialization / deserialization
// ---------------------------------------------------------------------------

const STATUS_VALUES: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "blocked",
  "someday",
  "reference",
  "done",
  "archived",
];

const PRIORITY_VALUES: Priority[] = ["urgent", "high", "medium", "low"];

export interface SerializeOptions {
  knownProjectIds: Set<string>;
  hiddenAxes?: FilterAxis[];
}

function sameSet<T>(a: T[], b: T[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  for (const item of b) if (!setA.has(item)) return false;
  return true;
}

export function serializeFilters(
  state: UserFilterState,
  defaults: UserFilterState,
  options: SerializeOptions,
): URLSearchParams {
  const params = new URLSearchParams();
  const hidden = new Set(options.hiddenAxes ?? []);

  if (!hidden.has("search") && state.search !== defaults.search && state.search !== "") {
    params.set("q", state.search);
  }
  if (!hidden.has("status") && !sameSet(state.statuses, defaults.statuses)) {
    if (state.statuses.length > 0) params.set("status", state.statuses.slice().sort().join(","));
    else params.set("status", "");
  }
  if (!hidden.has("priority") && !sameSet(state.priorities, defaults.priorities)) {
    if (state.priorities.length > 0) {
      const ordered = state.priorities
        .slice()
        .sort((a, b) => PRIORITY_VALUES.indexOf(a) - PRIORITY_VALUES.indexOf(b));
      params.set("priority", ordered.join(","));
    }
  }
  if (!hidden.has("project") && !sameSet(state.projectIds, defaults.projectIds)) {
    if (state.projectIds.length > 0) params.set("project", state.projectIds.slice().sort().join(","));
  }
  if (state.builtInFilterKey && state.builtInFilterKey !== defaults.builtInFilterKey) {
    params.set("filter", state.builtInFilterKey);
  }
  if (!hidden.has("label") && !sameSet(state.labels, defaults.labels)) {
    if (state.labels.length > 0) {
      params.set("label", state.labels.slice().sort().join(","));
    }
  }
  if (!hidden.has("context") && !sameSet(state.contexts, defaults.contexts)) {
    if (state.contexts.length > 0) {
      params.set("context", state.contexts.slice().sort().join(","));
    }
  }
  // labelName / contextName are scoped via path on detail pages; FiltersPage
  // owns its own chip state and does not need to round-trip them through URL.
  return params;
}

export interface ParseOptions {
  knownProjectIds: Set<string>;
  hiddenAxes?: FilterAxis[];
  /** Allow-list for label names (drops unknown tokens). Optional. */
  knownLabelNames?: Set<string>;
  /** Allow-list for context names (drops unknown tokens). Optional. */
  knownContextNames?: Set<string>;
}

function intoSet<T extends string>(raw: string | null, allowed: ReadonlySet<T>): T[] {
  if (!raw) return [];
  const seen = new Set<T>();
  for (const tok of raw.split(",")) {
    const trimmed = tok.trim() as T;
    if (allowed.has(trimmed)) seen.add(trimmed);
  }
  return Array.from(seen);
}

export function parseFilters(
  params: URLSearchParams,
  defaults: UserFilterState,
  options: ParseOptions,
): UserFilterState {
  const hidden = new Set(options.hiddenAxes ?? []);
  const statusAllowed = new Set(STATUS_VALUES);
  const priorityAllowed = new Set(PRIORITY_VALUES);

  const search = !hidden.has("search") ? params.get("q") ?? defaults.search : defaults.search;

  const statusRaw = !hidden.has("status") ? params.get("status") : null;
  const statuses =
    statusRaw === null
      ? defaults.statuses
      : statusRaw === ""
        ? []
        : intoSet<TaskStatus>(statusRaw, statusAllowed);

  const priorityRaw = !hidden.has("priority") ? params.get("priority") : null;
  const priorities =
    priorityRaw === null
      ? defaults.priorities
      : intoSet<Priority>(priorityRaw, priorityAllowed);

  const projectRaw = !hidden.has("project") ? params.get("project") : null;
  const projectAllowed = new Set<string>(["none", ...options.knownProjectIds]);
  const projectIds =
    projectRaw === null
      ? defaults.projectIds
      : intoSet<string>(projectRaw, projectAllowed);

  const filterRaw = params.get("filter");
  const builtInFilterKey =
    filterRaw && isKnownFilterKey(filterRaw)
      ? filterRaw
      : defaults.builtInFilterKey;

  const labelRaw = !hidden.has("label") ? params.get("label") : null;
  const labels =
    labelRaw === null
      ? defaults.labels
      : options.knownLabelNames
        ? intoSet<string>(labelRaw, options.knownLabelNames)
        : labelRaw.split(",").map((s) => s.trim()).filter(Boolean);

  const contextRaw = !hidden.has("context") ? params.get("context") : null;
  const contexts =
    contextRaw === null
      ? defaults.contexts
      : options.knownContextNames
        ? intoSet<string>(contextRaw, options.knownContextNames)
        : contextRaw.split(",").map((s) => s.trim()).filter(Boolean);

  return {
    search,
    statuses,
    priorities,
    projectIds,
    builtInFilterKey,
    labelName: defaults.labelName,
    contextName: defaults.contextName,
    labels,
    contexts,
  };
}
