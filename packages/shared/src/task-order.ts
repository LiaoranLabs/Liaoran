import { getPositionBetween, POSITION_GAP } from "./constants.ts";
import type { Task } from "./schemas/index.ts";
import { FILTER_NONE_ID } from "./task-filter-predicates.ts";
import { projectIdsToCreateProject } from "./task-filters.ts";
import { pinAwaitingReview, type TaskReviewFields } from "./task-review.ts";

type TaskOrderFields = Pick<Task, "id" | "createdAt" | "dueDate"> &
  TaskReviewFields;
type ManualOrderFields = TaskOrderFields & Pick<Task, "orderNums">;

export const taskOrderScope = {
  status(status: Task["status"]): string {
    return `status:${status}`;
  },
  today(): string {
    return "today";
  },
  filter(key: string): string {
    return `filter:${key}`;
  },
  label(name: string): string {
    return `label:${name}`;
  },
  projectList(projectId: string): string {
    return `project:${projectId}:list`;
  },
  projectKanban(projectId: string, sectionId: string | null): string {
    return `project:${projectId}:kanban:${sectionId ?? "unsorted"}`;
  },
  calendarDay(iso: string): string {
    return `calendar:day:${iso}`;
  },
  calendarOverdue(): string {
    return "calendar:overdue";
  },
  filterState(): string {
    return "filters";
  },
};

function localDateIso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayBucketOrderScope(
  bucket: "overdue" | "today",
  now?: Date,
): string {
  if (bucket === "overdue") return `${taskOrderScope.today()}:overdue`;
  return taskOrderScope.calendarDay(localDateIso(now ?? new Date()));
}

export function taskOrderScopeForFilters(
  projectIds: readonly string[],
  sectionIds: readonly string[] = [],
): string {
  const projectId = projectIdsToCreateProject(projectIds);
  if (!projectId) return taskOrderScope.filterState();
  if (sectionIds.length === 1) {
    const [sectionId] = sectionIds;
    return taskOrderScope.projectKanban(
      projectId,
      sectionId === FILTER_NONE_ID ? null : sectionId,
    );
  }
  return taskOrderScope.projectList(projectId);
}

export function newTaskFirstOrderNums(
  existingTasks: readonly Pick<Task, "orderNums">[],
  fields: Pick<Task, "status" | "dueDate" | "projectId" | "sectionId">,
): Record<string, number> {
  const scopes = new Set<string>([
    taskOrderScope.status(fields.status),
    taskOrderScope.filterState(),
  ]);
  if (fields.dueDate) {
    scopes.add(
      taskOrderScope.calendarDay(localDateIso(new Date(fields.dueDate))),
    );
  }
  if (fields.projectId) {
    scopes.add(taskOrderScope.projectList(fields.projectId));
    scopes.add(
      taskOrderScope.projectKanban(fields.projectId, fields.sectionId ?? null),
    );
  }
  const orderNums: Record<string, number> = {};
  for (const scope of scopes) {
    let min = POSITION_GAP;
    for (const task of existingTasks) {
      const value = taskOrderValue(task, scope);
      if (value !== null && value < min) min = value;
    }
    orderNums[scope] = getPositionBetween(null, min);
  }
  return orderNums;
}

export function taskOrderValue(
  task: Pick<Task, "orderNums">,
  scope: string,
): number | null {
  const scoped = task.orderNums?.[scope];
  if (typeof scoped === "number" && Number.isFinite(scoped)) return scoped;
  return null;
}

function orderScopeFamily(scope: string): string | null {
  if (scope === "today:today" || scope.startsWith("calendar:day:")) {
    return "calendar-day";
  }
  if (scope.startsWith("status:")) return "status";
  if (/^project:[^:]+:kanban:/.test(scope)) return "kanban";
  if (/^project:[^:]+:list$/.test(scope)) return "project-list";
  return null;
}

export function supersededOrderScopeKeys(
  presentKeys: Iterable<string>,
  writtenKeys: Iterable<string>,
): string[] {
  const written = new Set(writtenKeys);
  const writtenFamilies = new Set<string>();
  for (const key of written) {
    const family = orderScopeFamily(key);
    if (family) writtenFamilies.add(family);
  }
  if (writtenFamilies.size === 0) return [];
  const stale: string[] = [];
  for (const key of presentKeys) {
    if (written.has(key)) continue;
    const family = orderScopeFamily(key);
    if (family && writtenFamilies.has(family)) stale.push(key);
  }
  return stale;
}

export function taskOrderPatch(
  task: Pick<Task, "orderNums">,
  scope: string,
  orderNum: number,
): Pick<Task, "orderNums"> {
  const orderNums = { ...(task.orderNums ?? {}) };
  if (scope === "filters") {
    for (const key of Object.keys(orderNums)) {
      if (key.startsWith("filters:")) delete orderNums[key];
    }
  }
  orderNums[scope] = orderNum;

  for (const key of supersededOrderScopeKeys(Object.keys(orderNums), [scope])) {
    delete orderNums[key];
  }
  return { orderNums };
}

export function sortTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
  scope: string,
): T[] {
  return pinAwaitingReview(
    keyedTasksByManualOrder(tasks, scope).map((k) => k.task),
  );
}

export interface KeyedTask<T extends ManualOrderFields> {
  task: T;

  key: number;
}

export function keyedTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
  scope: string,
): Array<KeyedTask<T>> {
  const byDate = sortTasksByDueOrCreatedDesc(tasks);
  if (scope === taskOrderScope.calendarOverdue()) byDate.reverse();
  const keyed: Array<KeyedTask<T>> = byDate.map((task, idx) => ({
    task,
    key: taskOrderValue(task, scope) ?? (idx + 1) * POSITION_GAP,
  }));
  return keyed.sort((a, b) => {
    if (a.key !== b.key) return a.key - b.key;
    return (
      (timeValue(b.task.createdAt) ?? -Infinity) -
      (timeValue(a.task.createdAt) ?? -Infinity)
    );
  });
}

export interface TaskManualReorder {
  taskId: string;

  orderNum: number;

  patch: Pick<Task, "orderNums">;
}

export function reorderTaskOrderWrite<T extends ManualOrderFields>(
  ordered: readonly T[],
  movedId: string,
  scope: string,
): TaskManualReorder | null {
  const index = ordered.findIndex((task) => task.id === movedId);
  if (index < 0) return null;
  const moved = ordered[index];
  if (!moved) return null;

  const keyById = new Map<string, number>();
  for (const keyed of keyedTasksByManualOrder(ordered, scope)) {
    keyById.set(keyed.task.id, keyed.key);
  }

  const before = ordered[index - 1];
  const after = ordered[index + 1];
  const beforeKey = before ? (keyById.get(before.id) ?? null) : null;
  const afterKey = after ? (keyById.get(after.id) ?? null) : null;

  const current = taskOrderValue(moved, scope);
  if (
    current !== null &&
    (beforeKey === null || beforeKey < current) &&
    (afterKey === null || current < afterKey)
  ) {
    return null;
  }
  const orderNum = getPositionBetween(beforeKey, afterKey);
  if (orderNum === current) return null;

  return {
    taskId: moved.id,
    orderNum,
    patch: taskOrderPatch(moved, scope, orderNum),
  };
}

function timeValue(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

export function sortTasksByDueOrCreatedDesc<T extends TaskOrderFields>(
  tasks: readonly T[],
): T[] {
  return [...tasks].sort((a, b) => {
    const aDue = timeValue(a.dueDate);
    const bDue = timeValue(b.dueDate);
    if (aDue !== null || bDue !== null) {
      if (aDue === null) return 1;
      if (bDue === null) return -1;
      const dueDiff = bDue - aDue;
      if (dueDiff !== 0) return dueDiff;
    }

    const createdDiff =
      (timeValue(b.createdAt) ?? -Infinity) -
      (timeValue(a.createdAt) ?? -Infinity);
    if (createdDiff !== 0) return createdDiff;

    return a.id.localeCompare(b.id);
  });
}
