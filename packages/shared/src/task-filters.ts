import type {
  BuiltInTaskFilterKey,
  Task,
  TaskOwnerFilter,
  TaskOwnerFilterValue,
  TaskOwnerFilterSelection,
  TaskPriority,
  TaskStatus,
} from "./schemas/index";
import {
  BuiltInTaskFilterKey as BuiltInTaskFilterKeySchema,
  TaskOwnerFilter as TaskOwnerFilterSchema,
  isOpenStatus,
  isTerminalStatus,
  OPEN_TASK_STATUSES,
} from "./schemas/index.ts";
import type { TranslationKey } from "./locales/schema";
import { isLiaoranOwned } from "./agent/display-name.ts";
import { isAwaitingReviewTask } from "./task-review.ts";
import {
  FILTER_NONE_ID,
  matchesSectionFilter,
  shouldShowSectionFilter,
} from "./task-filter-predicates.ts";
import { taskMatchesSearch, type TaskSearchOptions } from "./task-search.ts";
import { taskCalendarDate } from "./task-schedule.ts";
import type { TaskSortKey } from "./task-sort";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
  normalizeContextName,
} from "./util/label-kind.ts";

export type TaskFilterKey = BuiltInTaskFilterKey;
export type TaskFilterPriority = TaskPriority;
export type TaskFilterEnergyLevel = NonNullable<Task["energyLevel"]>;
export type ProjectFilterValue = string | null | undefined;
export type ProjectFilterSelection = string[];
export type SectionFilterSelection = string[];

export type TaskFilterAxis =
  | "search"
  | "status"
  | "priority"
  | "project"
  | "label"
  | "context"
  | "energy"
  | "owner";

export interface TaskFilterDef {
  key: TaskFilterKey;
  labelKey: TranslationKey;
  match: (task: Task) => boolean;
}

export interface LockedTaskFilterScope {
  builtInFilterKey?: TaskFilterKey;
  labelName?: string;
  contextName?: string;
  projectId?: string;

  dueDateBefore?: Date | "endOfToday";
}

export interface MobileTaskFilterState {
  statuses: TaskStatus[];
  projectIds: ProjectFilterSelection;
  sectionIds: SectionFilterSelection;
  priorities: TaskPriority[];
  owner: TaskOwnerFilterValue;
  energyLevels: TaskFilterEnergyLevel[];
  contexts: string[];
  labels: string[];
  search: string;
  sortKeys: TaskSortKey[];
}

export interface TaskFilterOwnerAgent {
  id: string;
  botConfig?: object | null;
}

export interface ApplyTaskFiltersOptions extends TaskSearchOptions {
  agents?: readonly TaskFilterOwnerAgent[];
  currentUserId?: string;
}

export const DEFAULT_OPEN_TASK_STATUSES = OPEN_TASK_STATUSES;

export type TaskFilterState = MobileTaskFilterState;

export const DEFAULT_MOBILE_TASK_FILTERS: MobileTaskFilterState = {
  statuses: DEFAULT_OPEN_TASK_STATUSES,
  projectIds: [],
  sectionIds: [],
  priorities: [],
  owner: "all",
  energyLevels: [],
  contexts: [],
  labels: [],
  search: "",
  sortKeys: [],
};

export const TASK_FILTERS: readonly TaskFilterDef[] = [
  {
    key: "high-priority",
    labelKey: "filters.highPriority",
    match: (task) =>
      isOpenStatus(task.status) &&
      (task.priority === "urgent" || task.priority === "high"),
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
    match: (task) => isOpenStatus(task.status) && !task.dueDate,
  },
  {
    key: "to-review",
    labelKey: "filters.toReview",
    match: isAwaitingReviewTask,
  },
];

export const TASK_FILTERS_BY_KEY: Record<TaskFilterKey, TaskFilterDef> =
  Object.fromEntries(
    TASK_FILTERS.map((filter) => [filter.key, filter]),
  ) as Record<TaskFilterKey, TaskFilterDef>;

export function isKnownTaskFilterKey(key: string): key is TaskFilterKey {
  return BuiltInTaskFilterKeySchema.safeParse(key).success;
}

export function sameTaskStatuses(
  a: readonly TaskStatus[],
  b: readonly TaskStatus[],
): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((status) => setB.has(status));
}

export function matchesTaskStatus(
  task: Task,
  statuses: readonly TaskStatus[],
): boolean {
  if (statuses.length === 0) return true;
  return statuses.includes(task.status);
}

export function isOverdueEligibleTask(task: Pick<Task, "status">): boolean {
  return !isTerminalStatus(task.status);
}

export function matchesTaskProjects(
  task: Task,
  projectIds: readonly string[],
): boolean {
  if (projectIds.length === 0) return true;
  if (!task.projectId) return projectIds.includes(FILTER_NONE_ID);
  return projectIds.includes(task.projectId);
}

export function taskOwnerForMember(memberId: string): `member:${string}` {
  return `member:${memberId}`;
}

export function taskOwnerMemberId(owner: TaskOwnerFilter): string | null {
  return owner.startsWith("member:") ? owner.slice(7) : null;
}

export function ownerFilterForSpace(
  value: unknown,
  organization: boolean,
): TaskOwnerFilter {
  const parsed = TaskOwnerFilterSchema.safeParse(value);
  if (!parsed.success) return "all";
  const owner = parsed.data;
  if (
    !organization &&
    (owner === "unassigned" || taskOwnerMemberId(owner) !== null)
  )
    return "all";
  return owner;
}

/** Normalize stored legacy values and discard options unavailable in this space. */
export function ownerFiltersForSpace(
  value: unknown,
  organization: boolean,
): TaskOwnerFilterSelection {
  const values = Array.isArray(value) ? value : [value];
  const owners: TaskOwnerFilterSelection = [];
  for (const item of values) {
    const parsed = TaskOwnerFilterSchema.safeParse(item);
    if (!parsed.success) continue;
    if (parsed.data === "all") return [];
    if (!organization && (parsed.data === "unassigned" || taskOwnerMemberId(parsed.data) !== null)) continue;
    if (!owners.includes(parsed.data)) owners.push(parsed.data);
  }
  return owners;
}

export function matchesTaskOwner(
  task: Task,
  owner: TaskOwnerFilterValue,
  agents?: readonly TaskFilterOwnerAgent[],
  currentUserId?: string,
): boolean {
  if (Array.isArray(owner)) {
    return owner.length === 0 || owner.some((item) => matchesTaskOwner(task, item, agents, currentUserId));
  }
  if (owner === "all") return true;
  if (owner === "unassigned") return task.assigneeId == null;
  const memberId = taskOwnerMemberId(owner);
  if (memberId !== null) return task.assigneeId === memberId;
  if (owner === "mine" && currentUserId !== undefined)
    return task.assigneeId === currentUserId;
  if (agents === undefined && currentUserId !== undefined) return false;
  const liaoranOwned =
    agents === undefined
      ? task.assigneeId != null
      : isLiaoranOwned(task.assigneeId, agents);
  return owner === "liaoran" ? liaoranOwned : !liaoranOwned;
}

export function projectIdsToCreateProject(
  projectIds: readonly string[],
): ProjectFilterValue {
  return projectIds.length === 1 && projectIds[0] !== FILTER_NONE_ID
    ? projectIds[0]
    : undefined;
}

export function matchesTaskPriority(
  task: Task,
  priorities: readonly TaskPriority[],
): boolean {
  if (priorities.length === 0) return true;
  return task.priority != null && priorities.includes(task.priority);
}

export function matchesTaskEnergy(
  task: Task,
  energyLevels: readonly TaskFilterEnergyLevel[],
): boolean {
  if (energyLevels.length === 0) return true;
  return task.energyLevel != null && energyLevels.includes(task.energyLevel);
}

export function matchesTaskContexts(
  task: Task,
  contexts: readonly string[],
): boolean {
  if (contexts.length === 0) return true;
  const taskContexts = new Set(
    contextNamesFromLabels(task.labels).map((name) => name.toLowerCase()),
  );
  return contexts.some((name) =>
    taskContexts.has(normalizeFilterContext(name)),
  );
}

export function matchesTaskLabels(
  task: Task,
  labels: readonly string[],
): boolean {
  if (labels.length === 0) return true;
  const taskLabels = new Set(
    filterLabelsByKind(task.labels, "label").map((label) =>
      label.name.toLowerCase(),
    ),
  );
  return labels.some((name) => taskLabels.has(name.toLowerCase()));
}

export function matchesTaskSearch(
  task: Task,
  query: string,
  options: TaskSearchOptions = {},
): boolean {
  return taskMatchesSearch(task, query, options);
}

export function matchesTaskBuiltInFilter(
  task: Task,
  key: TaskFilterKey,
): boolean {
  return TASK_FILTERS_BY_KEY[key]?.match(task) ?? false;
}

export function matchesAllTaskFilters(
  task: Task,
  filters: MobileTaskFilterState,
  options: ApplyTaskFiltersOptions = {},
): boolean {
  if (isAwaitingReviewTask(task)) return true;

  return (
    matchesTaskStatus(task, filters.statuses) &&
    matchesTaskProjects(task, filters.projectIds) &&
    matchesSectionFilter(task, filters.sectionIds, filters.projectIds) &&
    matchesTaskPriority(task, filters.priorities) &&
    matchesTaskOwner(task, filters.owner, options.agents, options.currentUserId) &&
    matchesTaskEnergy(task, filters.energyLevels) &&
    matchesTaskContexts(task, filters.contexts) &&
    matchesTaskLabels(task, filters.labels) &&
    matchesTaskSearch(task, filters.search, options)
  );
}

export function isDefaultMobileTaskFilters(
  filters: MobileTaskFilterState,
): boolean {
  return (
    sameTaskStatuses(filters.statuses, DEFAULT_OPEN_TASK_STATUSES) &&
    filters.projectIds.length === 0 &&
    (filters.sectionIds.length === 0 ||
      !shouldShowSectionFilter(filters.projectIds)) &&
    filters.priorities.length === 0 &&
    (filters.owner === "all" ||
      (Array.isArray(filters.owner) &&
        (filters.owner.length === 0 || filters.owner.includes("all")))) &&
    filters.energyLevels.length === 0 &&
    filters.contexts.length === 0 &&
    filters.labels.length === 0 &&
    filters.search.length === 0 &&
    filters.sortKeys.length === 0
  );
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
  before: LockedTaskFilterScope["dueDateBefore"],
  now: Date,
): Date | null {
  if (!before) return null;
  if (before === "endOfToday") return endOfDay(now);
  return before;
}

function taskHasLabelName(task: Task, name: string): boolean {
  return (task.labels ?? []).some((label) => label.name === name);
}

function taskHasContextName(task: Task, name: string): boolean {
  const normalized = normalizeFilterContext(name);
  return contextNamesFromLabels(task.labels).some(
    (context) => context.toLowerCase() === normalized,
  );
}

function matchesLockedScope(
  task: Task,
  scope: LockedTaskFilterScope,
  now: Date,
): boolean {
  if (scope.builtInFilterKey) {
    if (!matchesTaskBuiltInFilter(task, scope.builtInFilterKey)) return false;
  }
  if (scope.labelName && !taskHasLabelName(task, scope.labelName)) return false;
  if (scope.contextName && !taskHasContextName(task, scope.contextName)) {
    return false;
  }
  if (scope.projectId && task.projectId !== scope.projectId) return false;
  const cutoff = resolveDueDateBefore(scope.dueDateBefore, now);
  if (cutoff) {
    const due = taskCalendarDate(task);
    if (!due) return false;
    if (due.getTime() > cutoff.getTime()) return false;
  }
  return true;
}

export const DEFAULT_TASK_FILTER_STATE = DEFAULT_MOBILE_TASK_FILTERS;

export function applyTaskFilterState(
  tasks: Task[],
  scope: LockedTaskFilterScope,
  state: MobileTaskFilterState,
  now: Date,
  options: ApplyTaskFiltersOptions = {},
): Task[] {
  return tasks.filter(
    (task) =>
      matchesLockedScope(task, scope, now) &&
      matchesAllTaskFilters(task, state, options),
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
    const due = taskCalendarDate(task);
    if (!due) continue;
    if (due.getTime() < startToday.getTime()) {
      if (isOverdueEligibleTask(task)) overdue.push(task);
    } else if (due.getTime() < startTomorrow.getTime()) today.push(task);
  }
  return { overdue, today };
}

export type TodayBucket = "overdue" | "today";

const DAY_MS = 24 * 60 * 60 * 1000;

export function rescheduleDateForTodayBucket(
  bucket: TodayBucket,
  now: Date = new Date(),
): Date {
  const date = startOfDay(now);
  if (bucket === "overdue") date.setDate(date.getDate() - 1);
  date.setHours(12, 0, 0, 0);
  return date;
}

export function overdueDropDueDate(
  ordered: Task[],
  movedId: string,
  now: Date = new Date(),
): Date {
  const at = ordered.findIndex((item) => item.id === movedId);
  const prev = at > 0 ? taskCalendarDate(ordered[at - 1]) : null;
  const next =
    at >= 0 && at < ordered.length - 1
      ? taskCalendarDate(ordered[at + 1])
      : null;
  const prevMs = prev?.getTime() ?? null;
  const nextMs = next?.getTime() ?? null;
  const todayMs = startOfDay(now).getTime();
  let dueMs: number;
  if (prevMs != null && nextMs != null)
    dueMs = Math.floor((prevMs + nextMs) / 2);
  else if (prevMs != null) dueMs = Math.floor((prevMs + todayMs) / 2);
  else if (nextMs != null) dueMs = nextMs - DAY_MS;
  else dueMs = todayMs - DAY_MS;
  if (dueMs >= todayMs) dueMs = todayMs - 1;
  return new Date(dueMs);
}

function normalizeFilterContext(value: string): string {
  return (normalizeContextName(value) ?? "@").toLowerCase();
}
