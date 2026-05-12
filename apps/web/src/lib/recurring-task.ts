import { nextDueFromRecurrence, type Task } from "@liaoran/shared";

/**
 * Patch to apply when the user "marks done" a task. Mirrors the
 * server's bump-on-done logic in apps/cloud/src/services/task.ts so
 * the optimistic UI flips to the next occurrence immediately instead
 * of flashing through `done` while the round-trip completes:
 *
 * - Non-recurring: status="done".
 * - Recurring with a computable next due: status="next", new dueDate,
 *   completedAt cleared.
 * - Recurring with `until` already reached: falls through to a normal
 *   done so the series terminates.
 */
export function buildMarkDonePatch(task: Task): Partial<Task> {
  if (task.recurrence) {
    const previousDue = task.dueDate ? new Date(task.dueDate) : null;
    const nextDue = nextDueFromRecurrence(
      task.recurrence,
      previousDue,
      new Date(),
    );
    if (nextDue) {
      return { status: "next", dueDate: nextDue, completedAt: null };
    }
  }
  return { status: "done" };
}
