import { getPositionBetween, POSITION_GAP } from "./constants.ts";
import type { Task } from "./schemas/index.ts";
import { FILTER_NONE_ID } from "./task-filter-predicates.ts";
import { projectIdsToCreateProject } from "./task-filters.ts";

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
  filterState(): string {
    return "filters";
  },
};

/**
 * Manual-order scope for an ad-hoc filter list (web's filters page, mobile's
 * Tasks tab). Rows share the tightest scope the filter narrows to:
 *   - single project + single section → that kanban column's order
 *     (`project:<id>:kanban:<section>`), so reordering matches the board;
 *   - single project → that project's list order (`project:<id>:list`);
 *   - otherwise → the one `filters` scope.
 * The status axis never changes the scope. `FILTER_NONE_ID` sections map to the
 * "unsorted" kanban column (`sectionId === null`).
 */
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

export interface TaskManualReorder {
  taskId: string;
  /** The new scoped order value that was written. */
  orderNum: number;
  /** Patch to persist (full orderNums map with `scope` set to `orderNum`). */
  patch: Pick<Task, "orderNums">;
}

/**
 * Compute the manual-order write for a task that has just moved to a new slot.
 * `ordered` is the list in its final (post-move) order and `movedId` is the
 * task that moved.
 *
 * Neighbor keys come from `keyedTasksByManualOrder` (real scoped order, or the
 * date-derived synthetic for never-dragged tasks), so the task lands between
 * its new neighbors' effective positions without rewriting anyone else's
 * order. Returns `null` when the task is absent or the new value equals its
 * existing scoped order (a no-op).
 *
 * Web drag-end and mobile drag-to-reorder both build the reordered list for
 * their optimistic preview and pass it here, so both write identically.
 */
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
  const orderNum = getPositionBetween(beforeKey, afterKey);
  if (orderNum === taskOrderValue(moved, scope)) return null;

  return { taskId: moved.id, orderNum, patch: taskOrderPatch(moved, scope, orderNum) };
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
