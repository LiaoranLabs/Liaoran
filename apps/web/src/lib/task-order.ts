import type { Task } from "@liaoran/shared";

type TaskOrderFields = Pick<Task, "id" | "createdAt" | "dueDate">;
type ManualOrderFields = TaskOrderFields & Pick<Task, "orderNum">;

/**
 * Sort task-list rows by the user-controlled orderNum first (nulls last so
 * never-dragged tasks fall through), then by due/created date as a stable
 * tiebreaker. This is what makes drag-to-reorder stick across reloads: the
 * dragged task's new orderNum places it ahead of its siblings on every
 * subsequent render.
 */
export function sortTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
): T[] {
  const byDate = sortTasksByDueOrCreatedDesc(tasks);
  return byDate.sort((a, b) => {
    const ao = a.orderNum;
    const bo = b.orderNum;
    if (ao == null && bo == null) return 0;
    if (ao == null) return 1;
    if (bo == null) return -1;
    return ao - bo;
  });
}

function timeValue(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

/**
 * Sort task-list rows newest first by due date when present, then by creation
 * time. Tasks without a due date are still newest-first by creation time.
 */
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
