import { POSITION_GAP } from "./constants.ts";
import type { Task } from "./schemas/index.ts";
import { projectIdsToCreateProject } from "./task-filters.ts";
import type { UserTaskFilterState } from "./task-filters.ts";

type TaskOrderFields = Pick<Task, "id" | "createdAt" | "dueDate">;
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
  filterState(_user?: UserTaskFilterState): string {
    return "filters";
  },
};

/**
 * Manual-order scope for an ad-hoc filter list (web's filters page, mobile's
 * Tasks tab). When the filter narrows to a single concrete project, rows share
 * that project's list order (`project:<id>:list`) so reordering matches the
 * project view; otherwise they share the one `filters` scope. The status axis
 * never changes the scope.
 */
export function taskOrderScopeForFilters(
  projectIds: readonly string[],
): string {
  const projectId = projectIdsToCreateProject(projectIds);
  return projectId
    ? taskOrderScope.projectList(projectId)
    : taskOrderScope.filterState();
}

export function taskOrderValue(
  task: Pick<Task, "orderNums">,
  scope: string,
): number | null {
  const scoped = task.orderNums?.[scope];
  if (typeof scoped === "number" && Number.isFinite(scoped)) return scoped;
  return null;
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
  return {
    orderNums: {
      ...orderNums,
      [scope]: orderNum,
    },
  };
}

/**
 * Sort task-list rows so explicit scoped order values interleave correctly
 * with never-dragged tasks.
 *
 * Each task gets a numeric key on the same scale: explicit order in the
 * requested scope if set, otherwise a synthetic key derived from its position
 * in the date-desc sort (`(date_index + 1) * POSITION_GAP`).
 */
export function sortTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
  scope: string,
): T[] {
  return keyedTasksByManualOrder(tasks, scope).map((k) => k.task);
}

export interface KeyedTask<T extends ManualOrderFields> {
  task: T;
  /** Effective sort key: scoped order value or date-derived synthetic. */
  key: number;
}

/**
 * Same sort as `sortTasksByManualOrder` but exposes each task's effective key.
 * Drag-end uses these keys when computing a new scoped order value.
 */
export function keyedTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
  scope: string,
): Array<KeyedTask<T>> {
  const byDate = sortTasksByDueOrCreatedDesc(tasks);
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

    const createdDiff = (timeValue(b.createdAt) ?? -Infinity) -
      (timeValue(a.createdAt) ?? -Infinity);
    if (createdDiff !== 0) return createdDiff;

    return a.id.localeCompare(b.id);
  });
}
