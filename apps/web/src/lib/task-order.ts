import { POSITION_GAP, type Task } from "@liaoran/shared";

type TaskOrderFields = Pick<Task, "id" | "createdAt" | "dueDate">;
type ManualOrderFields = TaskOrderFields & Pick<Task, "orderNum">;

/**
 * Sort task-list rows so explicit orderNums interleave correctly with
 * never-dragged (null-orderNum) tasks.
 *
 * Each task gets a numeric key on the same scale: explicit orderNum if
 * set, otherwise a SYNTHETIC key derived from its position in the
 * date-desc sort (`(date_index + 1) * POSITION_GAP`). Sorting by this
 * key gives null-orderNum tasks their natural date-derived position
 * while letting dragged tasks land at the orderNum the user chose.
 *
 * Without this, putting explicit-orderNum tasks before null-orderNum
 * tasks (the naive "nulls last" approach) means dragging a single task
 * in a filter list of un-ordered tasks always snaps it to the top.
 */
export function sortTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
): T[] {
  return keyedTasksByManualOrder(tasks).map((k) => k.task);
}

export interface KeyedTask<T extends ManualOrderFields> {
  task: T;
  /** Effective sort key — real orderNum or date-derived synthetic. */
  key: number;
}

/**
 * Same sort as `sortTasksByManualOrder` but exposes each task's
 * effective key. Drag-end uses these keys when computing the new
 * orderNum so the dragged task lands at the right absolute position.
 */
export function keyedTasksByManualOrder<T extends ManualOrderFields>(
  tasks: readonly T[],
): Array<KeyedTask<T>> {
  const byDate = sortTasksByDueOrCreatedDesc(tasks);
  const keyed: Array<KeyedTask<T>> = byDate.map((task, idx) => ({
    task,
    key: task.orderNum ?? (idx + 1) * POSITION_GAP,
  }));
  return keyed.sort((a, b) => {
    if (a.key !== b.key) return a.key - b.key;
    // Tie-breaker: date desc (matches the byDate baseline so the sort
    // is stable when an explicit orderNum collides with a synthetic one).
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
